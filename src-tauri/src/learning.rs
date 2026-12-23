//! Learning data: where the learner is in each bundled page and which steps
//! of each activity are done, in learning.json next to progress.json. It
//! never feeds points. Nothing is pruned: entries for activities or pages
//! this build does not know, fields it does not know and step numbers past
//! an activity's current length are all kept and written back, so an older
//! or smaller build cannot delete data. The set functions merge into the
//! stored state and validate only the incoming values.
use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;

use serde::{Deserialize, Serialize};

use crate::catalog::Catalog;
use crate::content::Manifest;

/// Returned by every write after learning.json could not be read.
pub const NOT_WRITABLE: &str = "learning data could not be read, so it is not saved this session";
const MAX_ANCHOR_CHARS: usize = 200;
const MAX_URL_CHARS: usize = 2048;
const MAX_EDITOR_PATH_CHARS: usize = 512;
const MAX_EDITOR_POS: u32 = 10_000_000;

type Extra = BTreeMap<String, serde_json::Value>;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Learning {
    pub version: u32,
    /// "<source>/<page>" -> where the learner is in that page.
    pub pages: BTreeMap<String, PageState>,
    /// Activity id -> its steps.
    pub activities: BTreeMap<String, ActivityState>,
    #[serde(flatten)]
    pub extra: Extra,
}

impl Default for Learning {
    fn default() -> Self {
        Learning {
            version: 1,
            pages: BTreeMap::new(),
            activities: BTreeMap::new(),
            extra: Extra::new(),
        }
    }
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct PageState {
    /// Scroll fraction, 0..=1.
    pub pos: f32,
    /// Id of the last heading above the top of the view.
    pub anchor: Option<String>,
    /// How far through that heading's section the view top is, 0..=1.
    pub anchor_offset: f32,
    /// Highest scroll fraction reached; never goes down.
    pub max: f32,
    /// Never goes back to false.
    pub read: bool,
    /// Milliseconds since 1970.
    pub updated: u64,
    #[serde(flatten)]
    pub extra: Extra,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct ActivityState {
    pub current_step: u32,
    pub done_steps: BTreeSet<u32>,
    pub visited_steps: BTreeSet<u32>,
    pub last_url: Option<String>,
    /// Where the editor was: the file and the cursor, so Tonight reopens it.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub editor: Option<EditorAt>,
    /// Milliseconds since 1970.
    pub updated: u64,
    #[serde(flatten)]
    pub extra: Extra,
}

/// A file relative to the activity folder and a 1-based line and column.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct EditorAt {
    pub path: String,
    pub line: u32,
    pub col: u32,
}

/// A new reading position for one page.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct PagePatch {
    pub pos: f32,
    #[serde(default)]
    pub anchor: Option<String>,
    pub anchor_offset: f32,
    pub max: f32,
    pub read: bool,
}

/// Changes to one activity's state; absent fields leave it unchanged.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct ActivityPatch {
    pub current_step: Option<u32>,
    pub done_add: Vec<u32>,
    pub done_remove: Vec<u32>,
    pub visited_add: Vec<u32>,
    /// None or absent = unchanged; it is never cleared.
    pub last_url: Option<String>,
    /// None or absent = unchanged; it is never cleared.
    pub editor: Option<EditorAt>,
}

/// What the frontend kept in localStorage before learning.json existed:
/// `hh.checks.<id>` (passed steps) and `hh.course.<id>` (last page).
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Legacy {
    pub checks: BTreeMap<String, Vec<u32>>,
    pub course: BTreeMap<String, String>,
}

/// NaN becomes 0; everything else is held to 0..=1.
fn unit(x: f32) -> f32 {
    if x.is_nan() {
        0.0
    } else {
        x.clamp(0.0, 1.0)
    }
}

impl Learning {
    fn clamp(&mut self) {
        for p in self.pages.values_mut() {
            p.pos = unit(p.pos);
            p.max = unit(p.max);
            p.anchor_offset = unit(p.anchor_offset);
        }
    }
}

/// The loaded data, and whether it may be written back.
pub struct Loaded {
    pub learning: Learning,
    pub writable: bool,
}

/// Missing: a fresh start. Corrupt: moved aside to `<file>.corrupt`, then a
/// fresh start. Any other read error: a fresh start that is never saved,
/// so a file that could not be read is never overwritten.
pub fn load(path: &Path) -> Loaded {
    let fresh = |writable| Loaded {
        learning: Learning::default(),
        writable,
    };
    let bytes = match fs::read(path) {
        Ok(b) => b,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return fresh(true),
        Err(e) => {
            eprintln!(
                "hobby-hub: could not read {} ({e}); learning data is not saved this session",
                path.display()
            );
            return fresh(false);
        }
    };
    match serde_json::from_slice::<Learning>(&bytes) {
        Ok(mut learning) => {
            learning.clamp();
            Loaded {
                learning,
                writable: true,
            }
        }
        Err(e) => {
            let mut backup = path.as_os_str().to_owned();
            backup.push(".corrupt");
            let backup = PathBuf::from(backup);
            eprintln!(
                "hobby-hub: could not read learning data ({e}); moved it to {}",
                backup.display()
            );
            // If it cannot be moved aside, it must not be overwritten either.
            let moved = fs::rename(path, &backup).is_ok();
            fresh(moved)
        }
    }
}

/// Write to `<path>.tmp` then rename, so a crash never leaves a half file.
pub fn save(path: &Path, learning: &Learning) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("{}: {e}", parent.display()))?;
    }
    let mut tmp = path.as_os_str().to_owned();
    tmp.push(".tmp");
    let text = serde_json::to_string_pretty(learning).map_err(|e| e.to_string())?;
    fs::write(&tmp, text).map_err(|e| format!("{}: {e}", Path::new(&tmp).display()))?;
    fs::rename(&tmp, path).map_err(|e| format!("{}: {e}", path.display()))
}

/// Milliseconds since 1970, for `updated`, from the one backend clock.
pub fn now_ms() -> u64 {
    crate::clock::now_ms()
}

fn anchor_ok(anchor: &str) -> bool {
    static RE: OnceLock<regex::Regex> = OnceLock::new();
    let re = RE.get_or_init(|| regex::Regex::new(r"^[\p{L}\p{N}_-]+$").unwrap());
    anchor.chars().count() <= MAX_ANCHOR_CHARS && re.is_match(anchor)
}

/// Why an editor position is refused, if it is: the path must be relative
/// (no leading `/`, no `..` part, 1 to 512 characters) and the line and
/// column 1 to 10 000 000.
fn editor_problem(e: &EditorAt) -> Option<String> {
    let chars = e.path.chars().count();
    if chars == 0
        || chars > MAX_EDITOR_PATH_CHARS
        || e.path.starts_with('/')
        || e.path.split(['/', '\\']).any(|part| part == "..")
        || e.path.chars().any(char::is_control)
    {
        return Some(format!(
            "editor path must be a relative path of up to {MAX_EDITOR_PATH_CHARS} characters"
        ));
    }
    if !(1..=MAX_EDITOR_POS).contains(&e.line) || !(1..=MAX_EDITOR_POS).contains(&e.col) {
        return Some(format!(
            "editor line and column must be 1 to {MAX_EDITOR_POS}"
        ));
    }
    None
}

fn page_key_ok(key: &str, index: &[Manifest]) -> bool {
    let Some((source, page)) = key.split_once('/') else {
        return false;
    };
    index
        .iter()
        .find(|m| m.id == source)
        .is_some_and(|m| m.toc.iter().any(|t| t.page == page))
}

/// Merge a reading position: pos, anchor and anchor_offset replace the
/// stored ones; max and read only ever go up.
pub fn set_page(
    l: &mut Learning,
    key: &str,
    patch: PagePatch,
    now: u64,
    index: &[Manifest],
) -> Result<PageState, String> {
    if !page_key_ok(key, index) {
        return Err(format!("{key} is not a bundled page"));
    }
    for (name, v) in [
        ("pos", patch.pos),
        ("anchor_offset", patch.anchor_offset),
        ("max", patch.max),
    ] {
        if !v.is_finite() || !(0.0..=1.0).contains(&v) {
            return Err(format!("{name} must be between 0 and 1"));
        }
    }
    if let Some(a) = &patch.anchor {
        if !anchor_ok(a) {
            return Err(format!(
                "anchor must be up to {MAX_ANCHOR_CHARS} letters, digits, _ or -"
            ));
        }
    }
    let p = l.pages.entry(key.to_string()).or_default();
    p.pos = patch.pos;
    p.anchor = patch.anchor;
    p.anchor_offset = patch.anchor_offset;
    p.max = p.max.max(patch.max);
    p.read = p.read || patch.read;
    p.updated = now;
    Ok(p.clone())
}

/// Merge step changes: done = (stored + add) - remove, visited = stored +
/// add, the rest replace when present. A step with a check keeps its done
/// mark.
pub fn set_activity(
    l: &mut Learning,
    catalog: &Catalog,
    id: &str,
    patch: ActivityPatch,
    now: u64,
) -> Result<ActivityState, String> {
    let activity = catalog
        .get(id)
        .ok_or_else(|| format!("unknown activity {id:?}"))?;
    let steps = activity.steps.len() as u32;
    let all = patch
        .current_step
        .iter()
        .chain(&patch.done_add)
        .chain(&patch.done_remove)
        .chain(&patch.visited_add);
    for &n in all {
        if !(1..=steps).contains(&n) {
            return Err(format!("{id} has no step {n}"));
        }
    }
    for &n in &patch.done_remove {
        if activity.steps[n as usize - 1].check.is_some() {
            return Err(format!("step {n} has a check, so its done mark stays"));
        }
    }
    if let Some(url) = &patch.last_url {
        if !url.starts_with("https://") || url.chars().count() > MAX_URL_CHARS {
            return Err(format!(
                "last_url must be an https address of up to {MAX_URL_CHARS} characters"
            ));
        }
    }
    if let Some(problem) = patch.editor.as_ref().and_then(editor_problem) {
        return Err(problem);
    }
    let a = l.activities.entry(id.to_string()).or_default();
    if let Some(n) = patch.current_step {
        a.current_step = n;
    }
    a.done_steps.extend(&patch.done_add);
    for n in &patch.done_remove {
        a.done_steps.remove(n);
    }
    a.visited_steps.extend(&patch.visited_add);
    if let Some(url) = patch.last_url {
        a.last_url = Some(url);
    }
    if let Some(editor) = patch.editor {
        a.editor = Some(editor);
    }
    a.updated = now;
    Ok(a.clone())
}

/// Fills in activities that have no state yet from the old localStorage
/// keys. Returns whether anything changed; a second run changes nothing.
pub fn import(l: &mut Learning, catalog: &Catalog, legacy: &Legacy, now: u64) -> bool {
    let ids: BTreeSet<&String> = legacy.checks.keys().chain(legacy.course.keys()).collect();
    let mut changed = false;
    for id in ids {
        if l.activities.contains_key(id.as_str()) {
            continue;
        }
        let Some(activity) = catalog.get(id) else {
            continue;
        };
        let steps = activity.steps.len() as u32;
        let done: BTreeSet<u32> = legacy
            .checks
            .get(id)
            .into_iter()
            .flatten()
            .copied()
            .filter(|n| (1..=steps).contains(n))
            .collect();
        let last_url = legacy
            .course
            .get(id)
            .filter(|u| u.starts_with("https://") && u.chars().count() <= MAX_URL_CHARS)
            .cloned();
        if done.is_empty() && last_url.is_none() {
            continue;
        }
        let current_step = (1..=steps).find(|n| !done.contains(n)).unwrap_or(steps);
        l.activities.insert(
            id.clone(),
            ActivityState {
                current_step,
                done_steps: done,
                last_url,
                updated: now,
                ..ActivityState::default()
            },
        );
        changed = true;
    }
    changed
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{catalog, content};

    fn page(pos: f32, max: f32, read: bool) -> PagePatch {
        PagePatch {
            pos,
            anchor: Some("shadowing".into()),
            anchor_offset: 0.5,
            max,
            read,
        }
    }
    const VARS: &str = "rust-book/ch03-01-variables-and-mutability";

    #[test]
    fn a_missing_file_is_a_fresh_writable_start() {
        let dir = tempfile::tempdir().unwrap();
        let loaded = load(&dir.path().join("learning.json"));
        assert!(loaded.writable);
        assert_eq!(loaded.learning, Learning::default());
        assert_eq!(loaded.learning.version, 1);
    }

    #[test]
    fn a_partial_file_fills_in_defaults_and_clamps() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("learning.json");
        fs::write(
            &path,
            r#"{"pages":{"rust-book/x":{"pos":1.5,"max":-2,"anchor_offset":0.25}},
               "activities":{"rust-book":{"done_steps":[2]}}}"#,
        )
        .unwrap();
        let loaded = load(&path);
        assert!(loaded.writable);
        let l = loaded.learning;
        assert_eq!(l.version, 1);
        let p = &l.pages["rust-book/x"];
        assert_eq!((p.pos, p.max, p.anchor_offset), (1.0, 0.0, 0.25));
        assert!(!p.read && p.anchor.is_none());
        let a = &l.activities["rust-book"];
        assert_eq!(a.done_steps, BTreeSet::from([2]));
        assert_eq!(a.current_step, 0);
        assert!(a.last_url.is_none());
    }

    #[test]
    fn nan_becomes_zero() {
        assert_eq!(unit(f32::NAN), 0.0);
        assert_eq!(unit(f32::INFINITY), 1.0);
        assert_eq!(unit(0.3), 0.3);
    }

    #[test]
    fn a_corrupt_file_is_moved_aside() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("learning.json");
        fs::write(&path, "{ not json").unwrap();
        let loaded = load(&path);
        assert!(loaded.writable);
        assert_eq!(loaded.learning, Learning::default());
        assert!(!path.exists());
        assert_eq!(
            fs::read_to_string(dir.path().join("learning.json.corrupt")).unwrap(),
            "{ not json"
        );
    }

    #[test]
    fn an_unreadable_file_is_never_written() {
        let dir = tempfile::tempdir().unwrap();
        // A folder in its place: reading fails with something other than
        // "not found".
        let path = dir.path().join("learning.json");
        fs::create_dir(&path).unwrap();
        let loaded = load(&path);
        assert!(!loaded.writable);
        assert_eq!(loaded.learning, Learning::default());
        assert!(path.is_dir());
    }

    #[test]
    fn unknown_fields_and_entries_survive_a_round_trip() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("learning.json");
        fs::write(
            &path,
            r#"{"version":1,"future":{"a":1},
               "pages":{"gone-source/old":{"pos":0.5,"max":0.5,"read":false,"colour":"blue"}},
               "activities":{"gone-activity":{"done_steps":[1],"mood":3},
                             "rust-book":{"done_steps":[8],"current_step":9,"note":"x"}}}"#,
        )
        .unwrap();
        let mut l = load(&path).learning;
        let catalog = catalog::load().unwrap();
        set_activity(
            &mut l,
            &catalog,
            "rust-book",
            ActivityPatch {
                done_add: vec![2],
                ..ActivityPatch::default()
            },
            5,
        )
        .unwrap();
        save(&path, &l).unwrap();
        let back = load(&path).learning;
        assert_eq!(back, l);
        assert_eq!(back.extra["future"], serde_json::json!({"a": 1}));
        assert_eq!(back.pages["gone-source/old"].extra["colour"], "blue");
        assert_eq!(back.activities["gone-activity"].extra["mood"], 3);
        let rb = &back.activities["rust-book"];
        // rust-book has 7 steps; the stored 8 and 9 are kept.
        assert_eq!(rb.done_steps, BTreeSet::from([2, 8]));
        assert_eq!(rb.current_step, 9);
        assert_eq!(rb.extra["note"], "x");
        assert!(!dir.path().join("learning.json.tmp").exists());
    }

    #[test]
    fn pages_merge_and_never_go_back() {
        let index = content::index();
        let mut l = Learning::default();
        let p = set_page(&mut l, VARS, page(0.6, 0.6, false), 1, index).unwrap();
        assert_eq!((p.pos, p.max, p.read, p.updated), (0.6, 0.6, false, 1));
        let p = set_page(&mut l, VARS, page(0.2, 0.96, true), 2, index).unwrap();
        assert_eq!((p.pos, p.max, p.read), (0.2, 0.96, true));
        // Scrolling back up moves pos, never max or read.
        let mut up = page(0.1, 0.1, false);
        up.anchor = None;
        let p = set_page(&mut l, VARS, up, 3, index).unwrap();
        assert_eq!((p.pos, p.max, p.read), (0.1, 0.96, true));
        assert!(p.anchor.is_none());
        set_page(
            &mut l,
            "rust-by-example/variable_bindings/mut",
            page(0.0, 0.0, false),
            4,
            index,
        )
        .unwrap();
    }

    #[test]
    fn page_patches_are_validated() {
        let index = content::index();
        let mut l = Learning::default();
        for key in [
            "rust-book",
            "rust-book/",
            "rust-book/nope",
            "nope/ch03-01-variables-and-mutability",
            "/etc/passwd",
        ] {
            assert!(set_page(&mut l, key, page(0.0, 0.0, false), 1, index).is_err());
        }
        for bad in [f32::NAN, f32::INFINITY, -0.1, 1.1] {
            assert!(set_page(&mut l, VARS, page(bad, 0.0, false), 1, index).is_err());
            assert!(set_page(&mut l, VARS, page(0.0, bad, false), 1, index).is_err());
            let mut p = page(0.0, 0.0, false);
            p.anchor_offset = bad;
            assert!(set_page(&mut l, VARS, p, 1, index).is_err());
        }
        for bad in ["", "a b", "a#b", "<x>", &"a".repeat(201)] {
            let mut p = page(0.0, 0.0, false);
            p.anchor = Some(bad.to_string());
            let err = set_page(&mut l, VARS, p, 1, index).unwrap_err();
            assert!(err.contains("anchor"), "{err}");
        }
        let mut p = page(0.0, 0.0, false);
        p.anchor = Some(format!("{}-é_1", "a".repeat(196)));
        set_page(&mut l, VARS, p, 1, index).unwrap();
        // Nothing invalid was stored.
        assert_eq!(l.pages.len(), 1);
    }

    #[test]
    fn activity_patches_merge() {
        let catalog = catalog::load().unwrap();
        let mut l = Learning::default();
        let a = set_activity(
            &mut l,
            &catalog,
            "rust-guessing-game",
            ActivityPatch {
                current_step: Some(3),
                done_add: vec![2, 3],
                visited_add: vec![1, 2, 3],
                last_url: Some("https://doc.rust-lang.org/book/".into()),
                ..ActivityPatch::default()
            },
            7,
        )
        .unwrap();
        assert_eq!(a.current_step, 3);
        assert_eq!(a.done_steps, BTreeSet::from([2, 3]));
        assert_eq!(a.updated, 7);
        // Step 2 has no check, so its mark can be removed.
        let a = set_activity(
            &mut l,
            &catalog,
            "rust-guessing-game",
            ActivityPatch {
                done_remove: vec![2],
                visited_add: vec![5],
                ..ActivityPatch::default()
            },
            8,
        )
        .unwrap();
        assert_eq!(a.done_steps, BTreeSet::from([3]));
        assert_eq!(a.visited_steps, BTreeSet::from([1, 2, 3, 5]));
        assert_eq!(a.current_step, 3);
        assert_eq!(
            a.last_url.as_deref(),
            Some("https://doc.rust-lang.org/book/")
        );
    }

    #[test]
    fn a_checked_steps_mark_stays() {
        let catalog = catalog::load().unwrap();
        let mut l = Learning::default();
        let patch = |done_add: Vec<u32>, done_remove: Vec<u32>| ActivityPatch {
            done_add,
            done_remove,
            ..ActivityPatch::default()
        };
        set_activity(
            &mut l,
            &catalog,
            "rust-guessing-game",
            patch(vec![5], vec![]),
            1,
        )
        .unwrap();
        // Step 5 has a check.
        let err = set_activity(
            &mut l,
            &catalog,
            "rust-guessing-game",
            patch(vec![], vec![5]),
            2,
        )
        .unwrap_err();
        assert_eq!(err, "step 5 has a check, so its done mark stays");
        assert_eq!(
            l.activities["rust-guessing-game"].done_steps,
            BTreeSet::from([5])
        );
    }

    #[test]
    fn activity_patches_are_validated_but_stored_values_are_not() {
        let catalog = catalog::load().unwrap();
        let mut l = Learning::default();
        l.activities.insert(
            "rust-guessing-game".into(),
            ActivityState {
                done_steps: BTreeSet::from([8]),
                ..ActivityState::default()
            },
        );
        let bad = [
            ActivityPatch {
                current_step: Some(0),
                ..ActivityPatch::default()
            },
            ActivityPatch {
                current_step: Some(8),
                ..ActivityPatch::default()
            },
            ActivityPatch {
                done_add: vec![8],
                ..ActivityPatch::default()
            },
            ActivityPatch {
                done_remove: vec![9],
                ..ActivityPatch::default()
            },
            ActivityPatch {
                visited_add: vec![0],
                ..ActivityPatch::default()
            },
            ActivityPatch {
                last_url: Some("http://doc.rust-lang.org/book/".into()),
                ..ActivityPatch::default()
            },
            ActivityPatch {
                last_url: Some(format!("https://example.com/{}", "a".repeat(2048))),
                ..ActivityPatch::default()
            },
        ];
        for p in bad {
            assert!(
                set_activity(&mut l, &catalog, "rust-guessing-game", p.clone(), 1).is_err(),
                "{p:?}"
            );
        }
        assert!(set_activity(&mut l, &catalog, "nope", ActivityPatch::default(), 1).is_err());
        // A valid set on a 7-step activity keeps the stored step 8.
        let a = set_activity(
            &mut l,
            &catalog,
            "rust-guessing-game",
            ActivityPatch {
                done_add: vec![7],
                ..ActivityPatch::default()
            },
            2,
        )
        .unwrap();
        assert_eq!(a.done_steps, BTreeSet::from([7, 8]));
    }

    #[test]
    fn the_editor_position_is_validated_and_kept() {
        let catalog = catalog::load().unwrap();
        let mut l = Learning::default();
        let at = |path: &str, line: u32, col: u32| ActivityPatch {
            editor: Some(EditorAt {
                path: path.into(),
                line,
                col,
            }),
            ..ActivityPatch::default()
        };
        for bad in [
            at("../secret.txt", 1, 1),
            at("src/../../x", 1, 1),
            at("/etc/passwd", 1, 1),
            at("", 1, 1),
            at(&"a".repeat(513), 1, 1),
            at("src/main.rs", 0, 1),
            at("src/main.rs", 1, 0),
            at("src/main.rs", 10_000_001, 1),
        ] {
            let err = set_activity(&mut l, &catalog, "rust-book", bad.clone(), 1).unwrap_err();
            assert!(err.contains("editor"), "{bad:?}: {err}");
        }
        assert!(l.activities.is_empty());
        let a = set_activity(&mut l, &catalog, "rust-book", at("src/main.rs", 12, 5), 2).unwrap();
        assert_eq!(
            a.editor,
            Some(EditorAt {
                path: "src/main.rs".into(),
                line: 12,
                col: 5
            })
        );
        // Absent means unchanged.
        let a = set_activity(
            &mut l,
            &catalog,
            "rust-book",
            ActivityPatch {
                current_step: Some(2),
                ..ActivityPatch::default()
            },
            3,
        )
        .unwrap();
        assert_eq!(a.editor.unwrap().line, 12);
        // A state without one does not write the field.
        let json = serde_json::to_string(&ActivityState::default()).unwrap();
        assert!(!json.contains("editor"), "{json}");
    }

    #[test]
    fn now_comes_from_the_clock() {
        let a = crate::clock::now_ms();
        let b = now_ms();
        assert!(b >= a && b - a < 5_000);
    }

    #[test]
    fn import_fills_only_empty_activities_once() {
        let catalog = catalog::load().unwrap();
        let mut l = Learning::default();
        l.activities.insert(
            "bandit".into(),
            ActivityState {
                current_step: 4,
                ..ActivityState::default()
            },
        );
        let legacy = Legacy {
            checks: BTreeMap::from([
                ("rust-guessing-game".into(), vec![1, 99]),
                ("rust-book".into(), vec![1, 2, 3, 4, 5, 6, 7]),
                ("bandit".into(), vec![1]),
                ("nope".into(), vec![1]),
            ]),
            course: BTreeMap::from([
                (
                    "rust-guessing-game".into(),
                    "https://doc.rust-lang.org/book/ch02-00-guessing-game-tutorial.html".into(),
                ),
                ("rust-book".into(), String::new()),
                (
                    "oss-start".into(),
                    "https://opensource.guide/how-to-contribute/".into(),
                ),
                ("rustlings".into(), String::new()),
            ]),
        };
        assert!(import(&mut l, &catalog, &legacy, 9));
        let g = &l.activities["rust-guessing-game"];
        assert_eq!(g.done_steps, BTreeSet::from([1]));
        assert_eq!(g.current_step, 2);
        assert_eq!(
            g.last_url.as_deref(),
            Some("https://doc.rust-lang.org/book/ch02-00-guessing-game-tutorial.html")
        );
        let rb = &l.activities["rust-book"];
        assert_eq!(rb.current_step, 4);
        assert!(rb.last_url.is_none());
        assert_eq!(l.activities["oss-start"].current_step, 1);
        // Existing state, unknown ids and empty entries are left alone.
        assert_eq!(l.activities["bandit"].current_step, 4);
        assert!(l.activities["bandit"].done_steps.is_empty());
        assert!(!l.activities.contains_key("nope"));
        assert!(!l.activities.contains_key("rustlings"));
        let before = l.clone();
        assert!(!import(&mut l, &catalog, &legacy, 10));
        assert_eq!(l, before);
    }
}
