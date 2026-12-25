//! Progress store: one small JSON file in the app data dir. Points and
//! unlocks are derived from it and the catalog, never stored.

use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::path::Path;

use serde::{Deserialize, Serialize};

use crate::books::{Book, Library};
use crate::catalog::{Activity, Catalog};

pub const POINTS_PER_BOOK: u32 = 15;
pub const POINTS_PER_WRITING: u32 = 10;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Progress {
    pub version: u32,
    pub completed: BTreeSet<String>,
    /// Activity id -> folder that setup prepared.
    pub setup_done: BTreeMap<String, String>,
    pub finished_books: BTreeSet<String>,
    pub finished_writing: BTreeSet<String>,
    pub added_books: Vec<Book>,
    pub current_graded: Option<String>,
}

impl Default for Progress {
    fn default() -> Self {
        Progress {
            version: 1,
            completed: BTreeSet::new(),
            setup_done: BTreeMap::new(),
            finished_books: BTreeSet::new(),
            finished_writing: BTreeSet::new(),
            added_books: Vec::new(),
            current_graded: None,
        }
    }
}

/// Missing file means a fresh start.
pub fn load(path: &Path) -> Result<Progress, String> {
    match fs::read_to_string(path) {
        Ok(text) => serde_json::from_str(&text).map_err(|e| format!("{}: {e}", path.display())),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Progress::default()),
        Err(e) => Err(format!("{}: {e}", path.display())),
    }
}

/// Write to `<path>.tmp` then rename, so a crash never leaves a half file.
pub fn save(path: &Path, progress: &Progress) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("{}: {e}", parent.display()))?;
    }
    let mut tmp = path.as_os_str().to_owned();
    tmp.push(".tmp");
    let text = serde_json::to_string_pretty(progress).map_err(|e| e.to_string())?;
    fs::write(&tmp, text).map_err(|e| format!("{}: {e}", Path::new(&tmp).display()))?;
    fs::rename(&tmp, path).map_err(|e| format!("{}: {e}", path.display()))
}

/// Books read before Hobby Hub (`already_read`) are worth nothing.
pub fn points(progress: &Progress, catalog: &Catalog, library: &Library) -> u32 {
    let activities: u32 = progress
        .completed
        .iter()
        .filter_map(|id| catalog.get(id))
        .map(|a| a.points)
        .sum();
    let books = progress
        .finished_books
        .iter()
        .filter(|id| !library.is_already_read(id))
        .count() as u32;
    activities
        + POINTS_PER_BOOK * books
        + POINTS_PER_WRITING * progress.finished_writing.len() as u32
}

/// Why an activity is still locked, or None once it is unlocked: the
/// activity it comes `after` must be finished, and the points reached.
pub fn lock_reason(
    activity: &Activity,
    catalog: &Catalog,
    points: u32,
    completed: &BTreeSet<String>,
) -> Option<String> {
    if let Some(after) = activity.after.as_deref() {
        if !completed.contains(after) {
            let title = catalog.get(after).map_or(after, |a| a.title.as_str());
            return Some(format!(
                "{} unlocks when you finish {title}",
                activity.title
            ));
        }
    }
    if points < activity.unlock_points {
        return Some(format!(
            "{} unlocks at {} pts (you have {points})",
            activity.title, activity.unlock_points
        ));
    }
    None
}
pub fn is_unlocked(activity: &Activity, points: u32, completed: &BTreeSet<String>) -> bool {
    points >= activity.unlock_points
        && activity
            .after
            .as_deref()
            .is_none_or(|after| completed.contains(after))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{books, catalog};

    #[test]
    fn missing_file_is_default() {
        let dir = tempfile::tempdir().unwrap();
        let p = load(&dir.path().join("progress.json")).unwrap();
        assert_eq!(p, Progress::default());
        assert_eq!(p.version, 1);
    }

    #[test]
    fn save_load_round_trip() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("nested/progress.json");
        let mut p = Progress::default();
        p.completed.insert("rust-book".into());
        p.finished_books.insert("say-nothing".into());
        p.current_graded = Some("fr-olly-richards-beginners".into());
        save(&path, &p).unwrap();
        assert_eq!(load(&path).unwrap(), p);
        assert!(!dir.path().join("nested/progress.json.tmp").exists());
    }

    #[test]
    fn partial_file_fills_defaults() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("progress.json");
        fs::write(&path, r#"{"completed":["bandit"]}"#).unwrap();
        let p = load(&path).unwrap();
        assert_eq!(p.version, 1);
        assert!(p.completed.contains("bandit"));
    }

    #[test]
    fn points_are_derived() {
        let catalog = catalog::load().unwrap();
        let library = books::load_seed().unwrap();
        let mut p = Progress::default();
        assert_eq!(points(&p, &catalog, &library), 0);
        p.completed.insert("rust-book".into());
        p.completed.insert("no-such-activity".into());
        p.finished_books.insert("say-nothing".into());
        p.finished_writing.insert("my-essay".into());
        let rust_book = catalog.get("rust-book").unwrap().points;
        assert_eq!(
            points(&p, &catalog, &library),
            rust_book + POINTS_PER_BOOK + POINTS_PER_WRITING
        );
    }

    #[test]
    fn already_read_books_give_no_points() {
        let catalog = catalog::load().unwrap();
        let mut library = books::load_seed().unwrap();
        library.books[1].already_read = true;
        let read = library.books[1].id.clone();
        assert_ne!(read, "say-nothing");
        let mut p = Progress::default();
        p.finished_books.insert(read);
        assert_eq!(points(&p, &catalog, &library), 0);
        p.finished_books.insert("say-nothing".into());
        assert_eq!(points(&p, &catalog, &library), POINTS_PER_BOOK);
    }

    #[test]
    fn old_added_books_without_new_fields_load() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("progress.json");
        fs::write(
            &path,
            r#"{"added_books":[{"id":"x","title":"X","author":"A","goodreads_avg":4.2,
            "goodreads_url":"https://www.goodreads.com/book/show/1","verified_on":"2026-12-18","why":""}]}"#,
        )
        .unwrap();
        let p = load(&path).unwrap();
        assert_eq!(p.added_books.len(), 1);
        assert!(!p.added_books[0].already_read);
        assert_eq!(p.added_books[0].score_source, "");
    }

    #[test]
    fn unlock_threshold() {
        let catalog = catalog::load().unwrap();
        let rustlings = catalog.get("rustlings").unwrap();
        let none = BTreeSet::new();
        assert!(!is_unlocked(rustlings, rustlings.unlock_points - 1, &none));
        assert!(is_unlocked(rustlings, rustlings.unlock_points, &none));
        assert!(lock_reason(rustlings, &catalog, 0, &none)
            .unwrap()
            .contains("unlocks at"));
    }
    #[test]
    fn after_unlocks_when_the_previous_activity_is_done() {
        let catalog = catalog::load().unwrap();
        let p2 = catalog.get("n2t-02-arithmetic").unwrap();
        assert_eq!(p2.after.as_deref(), Some("n2t-01-logic"));
        let mut completed = BTreeSet::new();
        assert!(!is_unlocked(p2, 10_000, &completed));
        let reason = lock_reason(p2, &catalog, 10_000, &completed).unwrap();
        assert!(
            reason.contains("when you finish Nand2Tetris, project 1"),
            "{reason}"
        );
        completed.insert("n2t-01-logic".to_string());
        assert!(is_unlocked(p2, 0, &completed));
        assert_eq!(lock_reason(p2, &catalog, 0, &completed), None);
    }
    /// For a few progress states, what is unlocked and what finishing each
    /// unfinished activity would open, by `is_unlocked`. The frontend's
    /// `opensOnFinish` is held to src/__tests__/fixtures/unlocks.json, so
    /// the two rules cannot drift. With HH_WRITE_UNLOCKS=1 the file is
    /// written instead, to be read by hand.
    #[test]
    fn unlocks_match_the_fixture() {
        let catalog = catalog::load().unwrap();
        let library = books::load_seed().unwrap();
        let states: [&[&str]; 4] = [
            &[],
            &["rust-book"],
            &["rust-book", "rust-guessing-game"],
            &["n2t-01-logic"],
        ];
        let open = |p: &Progress| -> BTreeSet<&str> {
            let pts = points(p, &catalog, &library);
            catalog
                .activities
                .iter()
                .filter(|a| is_unlocked(a, pts, &p.completed))
                .map(|a| a.id.as_str())
                .collect()
        };
        let mut got = Vec::new();
        for done in states {
            let p = Progress {
                completed: done.iter().map(|s| s.to_string()).collect(),
                ..Progress::default()
            };
            let before = open(&p);
            let mut opens = serde_json::Map::new();
            for a in catalog
                .activities
                .iter()
                .filter(|a| !p.completed.contains(&a.id))
            {
                let mut q = p.clone();
                q.completed.insert(a.id.clone());
                let after = open(&q);
                let new: Vec<&str> = catalog
                    .activities
                    .iter()
                    .map(|b| b.id.as_str())
                    .filter(|id| after.contains(id) && !before.contains(id))
                    .collect();
                opens.insert(a.id.clone(), serde_json::json!(new));
            }
            let unlocked: Vec<&str> = catalog
                .activities
                .iter()
                .map(|a| a.id.as_str())
                .filter(|id| before.contains(id))
                .collect();
            got.push(serde_json::json!({
                "completed": done,
                "points": points(&p, &catalog, &library),
                "unlocked": unlocked,
                "opens": opens,
            }));
        }
        let got = serde_json::Value::Array(got);
        let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../src/__tests__/fixtures/unlocks.json");
        if std::env::var("HH_WRITE_UNLOCKS").as_deref() == Ok("1") {
            fs::write(&path, serde_json::to_string_pretty(&got).unwrap() + "\n").unwrap();
        }
        let text = fs::read_to_string(&path)
            .expect("unlocks.json is missing: run with HH_WRITE_UNLOCKS=1");
        let stored: serde_json::Value = serde_json::from_str(&text).unwrap();
        assert_eq!(
            got, stored,
            "unlocks.json is stale: run with HH_WRITE_UNLOCKS=1 and review it"
        );
    }
}
