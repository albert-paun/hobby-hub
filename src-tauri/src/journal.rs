//! The session journal (journal.json next to learning.json): evenings of
//! work, the Built shelf, revealed extras, weekly goals, skill floors and
//! the last passing check output per activity. It never feeds points.
//! Sessions are append-only and past sessions are never changed; Built
//! entries are never removed, only hidden; nothing is pruned, and fields
//! this build does not know are kept.
use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::LazyLock;

use regex::Regex;
use serde::{Deserialize, Serialize};

use crate::catalog::{BuiltKind, BuiltSpec, Capture, Catalog};
use crate::paths::Workspace;
use crate::progress::Progress;
use crate::{clock, skills, writing};

/// Returned by every write after journal.json could not be read.
pub const NOT_WRITABLE: &str = "session history could not be read, so it is not saved this session";
/// Events further apart than this start a new session.
pub const SESSION_GAP_MS: u64 = 30 * 60 * 1000;
const MAX_FILE_BYTES: usize = 20 * 1024;
const MAX_OUTPUT_LINES: usize = 40;
const MAX_OUTPUT_BYTES: usize = 4 * 1024;
const MAX_EXCERPT_CHARS: usize = 600;
const MAX_FILES_FOUND: usize = 50;
const MAX_SEARCH_DEPTH: usize = 3;
const MAX_FIRST_SENTENCE: usize = 160;
const MAX_NOTE_CHARS: usize = 300;
const MAX_LINK_CHARS: usize = 2048;
const MAX_FLOORS: usize = 50;
/// Folders a chip search never enters: the downloaded course software
/// ships skeleton files, and the rest are tool output.
const SKIP_DIRS: &[&str] = &["nand2tetris", "node_modules", "target", ".git", ".venv"];

type Extra = BTreeMap<String, serde_json::Value>;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Journal {
    pub version: u32,
    /// Milliseconds since 1970 (UTC) when the journal was first made.
    pub created: u64,
    /// "Before {Month yyyy}", computed once at creation.
    pub backfill_label: String,
    /// Oldest first; only the last one is ever changed.
    pub sessions: Vec<Session>,
    pub built: Vec<BuiltEntry>,
    /// "<activity>/<extra id>" -> its state.
    pub extras: BTreeMap<String, ExtraState>,
    /// "2026-W52" -> 1..=7 evenings; 0 = no goal from that week.
    pub goals: BTreeMap<String, u8>,
    /// Skill id -> highest level reached; it never falls.
    pub skill_floor: BTreeMap<String, u32>,
    /// Activity -> its last passing check output.
    pub outputs: BTreeMap<String, CapturedOutput>,
    pub surprise: SurpriseState,
    pub seen: Seen,
    #[serde(flatten)]
    pub extra: Extra,
}

impl Default for Journal {
    fn default() -> Self {
        Journal {
            version: 1,
            created: 0,
            backfill_label: String::new(),
            sessions: Vec::new(),
            built: Vec::new(),
            extras: BTreeMap::new(),
            goals: BTreeMap::new(),
            skill_floor: BTreeMap::new(),
            outputs: BTreeMap::new(),
            surprise: SurpriseState::default(),
            seen: Seen::default(),
            extra: Extra::new(),
        }
    }
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Session {
    /// Milliseconds since 1970 (UTC).
    pub start: u64,
    pub end: u64,
    /// Every active minute, Writing included.
    pub active_min: u32,
    /// Activity -> active minutes (ticks that named an activity).
    pub active_by: BTreeMap<String, u32>,
    /// Activity -> steps completed in this session.
    pub steps: BTreeMap<String, u32>,
    pub checks: u32,
    /// Page keys that became read.
    pub pages: Vec<String>,
    /// Activity ids finished.
    pub finished: Vec<String>,
    /// Writing pieces finished.
    pub writing: Vec<String>,
    /// Built keys made or refreshed.
    pub built: Vec<String>,
    /// Extra keys revealed.
    pub extras: Vec<String>,
    /// Bonus extra keys marked done.
    pub extras_done: Vec<String>,
    #[serde(flatten)]
    pub extra: Extra,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct CodeSnapshot {
    /// Relative to the activity folder.
    pub path: String,
    pub text: String,
    pub truncated: bool,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct BuiltEntry {
    /// "<activity>", "<activity>#<step>" or "writing:<name>".
    pub key: String,
    pub kind: String,
    pub title: String,
    pub activity: Option<String>,
    pub created: u64,
    pub updated: u64,
    /// Made from work done before the journal existed.
    pub backfilled: bool,
    /// Removed from Built by the learner; kept in the file.
    pub hidden: bool,
    pub output: Option<String>,
    pub code: Option<CodeSnapshot>,
    pub files: Vec<String>,
    pub excerpt: Option<String>,
    /// Words of an essay.
    pub words: Option<u32>,
    /// A file name under `<app data>/built/`.
    pub photo: Option<String>,
    pub link: Option<String>,
    pub note: Option<String>,
    #[serde(flatten)]
    pub extra: Extra,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct ExtraState {
    /// Milliseconds since 1970 when it was revealed.
    pub revealed: u64,
    pub done: bool,
    #[serde(flatten)]
    pub extra: Extra,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct CapturedOutput {
    pub step: u32,
    pub text: String,
    pub at: u64,
    #[serde(flatten)]
    pub extra: Extra,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct SurpriseState {
    /// Steps completed since the last reveal.
    pub since: u32,
    #[serde(flatten)]
    pub extra: Extra,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Seen {
    /// Start of the last session whose recap was closed.
    pub recap_session: Option<u64>,
    /// "yyyy-mm" month summaries opened.
    pub months: BTreeSet<String>,
    /// "<session start>:<steps at the answer>" of the last pause answer.
    pub pause_answered: Option<String>,
    /// The one-time "Remind me at a set time" link was shown.
    pub evening_offer: bool,
    #[serde(flatten)]
    pub extra: Extra,
}

/// A work event, recorded into the current session.
#[derive(Debug, Clone, PartialEq)]
pub enum Event {
    Active { activity: Option<String> },
    Step { activity: String, added: i32 },
    Check,
    Page { key: String },
    Finished { activity: String },
    Writing { name: String },
    Built { key: String },
    Extra { key: String },
    ExtraDone { key: String },
}

/// The loaded journal, whether it may be written back, and whether it was
/// started fresh (missing or corrupt), so the caller backfills it.
pub struct Loaded {
    pub journal: Journal,
    pub writable: bool,
    pub fresh: bool,
}

/// Missing: a fresh start. Corrupt: moved aside to `<file>.corrupt`, then a
/// fresh start. Any other read error: a fresh start that is never saved,
/// so a file that could not be read is never overwritten.
pub fn load(path: &Path) -> Loaded {
    let fresh = |writable| Loaded {
        journal: Journal::default(),
        writable,
        fresh: writable,
    };
    let bytes = match fs::read(path) {
        Ok(b) => b,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return fresh(true),
        Err(e) => {
            eprintln!(
                "hobby-hub: could not read {} ({e}); session history is not saved this session",
                path.display()
            );
            return fresh(false);
        }
    };
    match serde_json::from_slice::<Journal>(&bytes) {
        Ok(journal) => Loaded {
            journal,
            writable: true,
            fresh: false,
        },
        Err(e) => {
            let mut backup = path.as_os_str().to_owned();
            backup.push(".corrupt");
            let backup = PathBuf::from(backup);
            eprintln!(
                "hobby-hub: could not read session history ({e}); moved it to {}",
                backup.display()
            );
            let moved = fs::rename(path, &backup).is_ok();
            fresh(moved)
        }
    }
}

/// Write to `<path>.tmp` then rename, so a crash never leaves a half file.
pub fn save(path: &Path, journal: &Journal) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("{}: {e}", parent.display()))?;
    }
    let mut tmp = path.as_os_str().to_owned();
    tmp.push(".tmp");
    let text = serde_json::to_string_pretty(journal).map_err(|e| e.to_string())?;
    fs::write(&tmp, text).map_err(|e| format!("{}: {e}", Path::new(&tmp).display()))?;
    fs::rename(&tmp, path).map_err(|e| format!("{}: {e}", path.display()))
}

fn push_once(list: &mut Vec<String>, value: &str) {
    if !list.iter().any(|v| v == value) {
        list.push(value.to_string());
    }
}

/// The last session when it ended at most 30 minutes before `now`.
fn current(j: &mut Journal, now: u64) -> Option<&mut Session> {
    j.sessions
        .last_mut()
        .filter(|s| now >= s.start && now.saturating_sub(s.end) <= SESSION_GAP_MS)
}

/// The current session, or a new one starting at `now`.
fn session_for(j: &mut Journal, now: u64) -> &mut Session {
    if current(j, now).is_none() {
        j.sessions.push(Session {
            start: now,
            end: now,
            ..Session::default()
        });
    }
    let s = j.sessions.last_mut().expect("a session was just made");
    s.end = s.end.max(now);
    s
}

/// Puts `event` into the session it belongs to. A removal (a negative step
/// count) only lowers the current session's count, never below 0, never a
/// past session's, and never starts a session.
pub fn record(j: &mut Journal, event: Event, now: u64) {
    if let Event::Step { activity, added } = &event {
        if *added < 0 {
            if let Some(s) = current(j, now) {
                if let Some(n) = s.steps.get_mut(activity) {
                    *n = n.saturating_sub(added.unsigned_abs());
                }
            }
            return;
        }
        if *added == 0 {
            return;
        }
    }
    let s = session_for(j, now);
    match event {
        Event::Active { activity } => {
            s.active_min += 1;
            if let Some(a) = activity {
                *s.active_by.entry(a).or_default() += 1;
            }
        }
        Event::Step { activity, added } => {
            *s.steps.entry(activity).or_default() += added as u32;
            j.surprise.since = j.surprise.since.saturating_add(added as u32);
        }
        Event::Check => s.checks += 1,
        Event::Page { key } => push_once(&mut s.pages, &key),
        Event::Finished { activity } => push_once(&mut s.finished, &activity),
        Event::Writing { name } => push_once(&mut s.writing, &name),
        Event::Built { key } => push_once(&mut s.built, &key),
        Event::Extra { key } => push_once(&mut s.extras, &key),
        Event::ExtraDone { key } => push_once(&mut s.extras_done, &key),
    }
}

/// A bonus extra marked not done again: out of the current session only.
pub fn unrecord_extra_done(j: &mut Journal, key: &str, now: u64) {
    if let Some(s) = current(j, now) {
        s.extras_done.retain(|k| k != key);
    }
}

// ---- Built capture ----

/// What was read from the learner's folder for one entry.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Captured {
    pub output: Option<String>,
    pub code: Option<CodeSnapshot>,
    pub files: Vec<String>,
    pub excerpt: Option<String>,
}

/// `rel` inside `folder`, read as UTF-8, when it really is inside it.
fn read_inside(folder: &Path, rel: &str) -> Option<String> {
    let path = folder.join(rel);
    let real = path.canonicalize().ok()?;
    let root = folder.canonicalize().ok()?;
    if !real.starts_with(&root) || !real.is_file() {
        return None;
    }
    let bytes = fs::read(&real).ok()?;
    String::from_utf8(bytes).ok()
}

/// The longest prefix of `text` of at most `max` bytes on a char boundary.
fn cut_bytes(text: &str, max: usize) -> &str {
    if text.len() <= max {
        return text;
    }
    let mut end = max;
    while !text.is_char_boundary(end) {
        end -= 1;
    }
    &text[..end]
}

/// The main file, cut at 20 KB on a line boundary with a "…" line.
pub fn snapshot(folder: &Path, rel: &str) -> Option<CodeSnapshot> {
    let text = read_inside(folder, rel)?;
    if text.len() <= MAX_FILE_BYTES {
        return Some(CodeSnapshot {
            path: rel.to_string(),
            text,
            truncated: false,
        });
    }
    let head = cut_bytes(&text, MAX_FILE_BYTES);
    let head = head.rfind('\n').map_or(head, |i| &head[..i]);
    Some(CodeSnapshot {
        path: rel.to_string(),
        text: format!("{head}\n…"),
        truncated: true,
    })
}

/// The first 40 lines and 4 KB of a check's output, or None when empty.
pub fn clip_output(output: &str) -> Option<String> {
    let lines: Vec<&str> = output.trim_end().lines().take(MAX_OUTPUT_LINES).collect();
    let text = cut_bytes(&lines.join("\n"), MAX_OUTPUT_BYTES).to_string();
    (!text.trim().is_empty()).then_some(text)
}

/// Markdown heading level of `line` (1 for "# x"), or None.
fn heading_level(line: &str) -> Option<usize> {
    let hashes = line.chars().take_while(|c| *c == '#').count();
    (hashes > 0 && line[hashes..].starts_with(' ')).then_some(hashes)
}

/// A list line whose text ends with ":" is a template line not filled in.
fn unfilled(line: &str) -> bool {
    let t = line.trim();
    (t.starts_with("- ") || t.starts_with("* ")) && t.ends_with(':')
}

/// The excerpt of `text`: from the heading whose text starts with
/// `heading` (when given) to before the next heading of the same or a
/// higher level, with unfilled list lines dropped, cut to 600 characters.
/// None when nothing but headings and blank lines is left.
pub fn excerpt_of(text: &str, heading: Option<&str>) -> Option<String> {
    let lines: Vec<&str> = text.lines().collect();
    let (start, end) = match heading {
        None => (0, lines.len()),
        Some(h) => {
            let (i, level) = lines.iter().enumerate().find_map(|(i, l)| {
                let level = heading_level(l)?;
                l[level..].trim_start().starts_with(h).then_some((i, level))
            })?;
            let end = lines[i + 1..]
                .iter()
                .position(|l| heading_level(l).is_some_and(|n| n <= level))
                .map_or(lines.len(), |p| i + 1 + p);
            (i, end)
        }
    };
    let kept: Vec<&str> = lines[start..end]
        .iter()
        .copied()
        .filter(|l| !unfilled(l))
        .collect();
    let has_body = kept
        .iter()
        .any(|l| !l.trim().is_empty() && heading_level(l).is_none());
    if !has_body {
        return None;
    }
    let text = kept.join("\n").trim().to_string();
    if text.chars().count() <= MAX_EXCERPT_CHARS {
        return Some(text);
    }
    let cut: String = text.chars().take(MAX_EXCERPT_CHARS - 1).collect();
    let cut = cut.trim_end();
    // No ellipsis after a sentence stop: "roofs." not "roofs.…".
    if cut.ends_with(['.', '!', '?']) {
        return Some(cut.to_string());
    }
    Some(format!("{cut}…"))
}

fn pattern_matches(pattern: &str, name: &str) -> bool {
    match pattern.strip_prefix('*') {
        Some(ext) => name.ends_with(ext) && name.len() > ext.len(),
        None => pattern == name,
    }
}

/// File names in `folder` (to depth 3, skipping SKIP_DIRS) that match a
/// pattern, in pattern order, then name order; at most 50.
pub fn find_files(folder: &Path, patterns: &[String]) -> Vec<String> {
    let mut names = BTreeSet::new();
    let mut dirs = vec![(folder.to_path_buf(), 1usize)];
    while let Some((dir, depth)) = dirs.pop() {
        let Ok(entries) = fs::read_dir(&dir) else {
            continue;
        };
        for e in entries.flatten() {
            let Ok(kind) = e.file_type() else { continue };
            let name = e.file_name().to_string_lossy().into_owned();
            if kind.is_dir() {
                if depth < MAX_SEARCH_DEPTH && !SKIP_DIRS.contains(&name.as_str()) {
                    dirs.push((e.path(), depth + 1));
                }
            } else if kind.is_file() {
                names.insert(name);
            }
        }
    }
    let mut out = Vec::new();
    for p in patterns {
        for n in &names {
            if out.len() < MAX_FILES_FOUND && pattern_matches(p, n) && !out.contains(n) {
                out.push(n.clone());
            }
        }
    }
    out
}

/// Reads what `capture` names from `folder`; every part that cannot be
/// read is left out. `output` is the last passing check output.
pub fn capture_built(capture: &Capture, folder: Option<&Path>, output: Option<&str>) -> Captured {
    let mut c = Captured {
        output: if capture.output {
            output.and_then(clip_output)
        } else {
            None
        },
        ..Captured::default()
    };
    let Some(folder) = folder else {
        return c;
    };
    c.code = capture.file.as_deref().and_then(|f| snapshot(folder, f));
    c.excerpt = capture
        .excerpt
        .as_deref()
        .and_then(|f| read_inside(folder, f))
        .and_then(|t| excerpt_of(&t, capture.heading.as_deref()));
    if !capture.files.is_empty() {
        c.files = find_files(folder, &capture.files);
    }
    c
}

fn kind_name(kind: Option<BuiltKind>) -> String {
    serde_json::to_value(kind.unwrap_or(BuiltKind::Other))
        .ok()
        .and_then(|v| v.as_str().map(String::from))
        .unwrap_or_else(|| "other".into())
}

/// A fresh entry for `spec` with what was captured.
pub fn entry_for(
    key: &str,
    spec: &BuiltSpec,
    activity: Option<&str>,
    captured: Captured,
    now: u64,
) -> BuiltEntry {
    BuiltEntry {
        key: key.to_string(),
        kind: kind_name(spec.kind),
        title: spec.title.clone().unwrap_or_default(),
        activity: activity.map(String::from),
        created: now,
        updated: now,
        output: captured.output,
        code: captured.code,
        files: captured.files,
        excerpt: captured.excerpt,
        ..BuiltEntry::default()
    }
}

/// Adds `next`, or refreshes the entry with its key: the snapshot is
/// replaced and the creation time, photo, link, note and hidden mark are
/// kept. An entry made by real work is no longer backfilled.
pub fn upsert_built(j: &mut Journal, next: BuiltEntry) {
    match j.built.iter_mut().find(|e| e.key == next.key) {
        Some(e) => {
            let kept = BuiltEntry {
                created: e.created,
                backfilled: e.backfilled && next.backfilled,
                hidden: e.hidden,
                photo: e.photo.take(),
                link: e.link.take(),
                note: e.note.take(),
                extra: std::mem::take(&mut e.extra),
                ..next
            };
            *e = kept;
        }
        None => j.built.push(next),
    }
}

/// The first sentence of an essay body, at most 160 characters.
pub fn first_sentence(body: &str) -> Option<String> {
    let para = body
        .split("\n\n")
        .map(|p| p.split_whitespace().collect::<Vec<_>>().join(" "))
        .find(|p| !p.is_empty() && !p.starts_with('#'))?;
    let end = para
        .char_indices()
        .find(|(i, c)| {
            matches!(c, '.' | '?' | '!')
                && para[i + c.len_utf8()..]
                    .chars()
                    .next()
                    .is_none_or(char::is_whitespace)
        })
        .map_or(para.len(), |(i, c)| i + c.len_utf8());
    let sentence = &para[..end];
    if sentence.chars().count() <= MAX_FIRST_SENTENCE {
        return Some(sentence.to_string());
    }
    let cut: String = sentence.chars().take(MAX_FIRST_SENTENCE - 1).collect();
    Some(format!("{}…", cut.trim_end()))
}

/// The essay entry for a finished writing piece.
pub fn essay_entry(writing_dir: &Path, name: &str, now: u64) -> BuiltEntry {
    let text = writing::load(writing_dir, name).unwrap_or_default();
    let (title, body) = match text.strip_prefix("# ") {
        Some(rest) => match rest.split_once('\n') {
            Some((t, b)) => (t.trim().to_string(), b),
            None => (rest.trim().to_string(), ""),
        },
        None => (String::new(), text.as_str()),
    };
    BuiltEntry {
        key: format!("writing:{name}"),
        kind: "essay".into(),
        title: if title.is_empty() {
            name.to_string()
        } else {
            title
        },
        created: now,
        updated: now,
        excerpt: first_sentence(body),
        words: Some(writing::count_words(body) as u32),
        ..BuiltEntry::default()
    }
}

/// The folder of a set-up activity, when it is there.
pub fn activity_folder(
    p: &Progress,
    ws: &Workspace,
    activity: &crate::catalog::Activity,
) -> Option<PathBuf> {
    if !p.setup_done.contains_key(&activity.id) {
        return None;
    }
    ws.activity_dir(activity.folder_name())
        .ok()
        .filter(|d| d.is_dir())
}

/// Sets the creation time and label once, then adds an entry for every
/// activity already finished and every finished writing piece, captured
/// from what is in their folders now. A second run changes nothing.
pub fn backfill(j: &mut Journal, p: &Progress, catalog: &Catalog, ws: &Workspace, now: u64) {
    if j.created != 0 {
        return;
    }
    j.created = now;
    let d = clock::local_date(now);
    j.backfill_label = format!("Before {} {}", clock::month_name(d.month), d.year);
    for a in &catalog.activities {
        if !p.completed.contains(&a.id) {
            continue;
        }
        let Some(spec) = a.built.as_ref().filter(|b| b.on_shelf()) else {
            continue;
        };
        let folder = activity_folder(p, ws, a);
        let captured = capture_built(
            &spec.capture.clone().unwrap_or_default(),
            folder.as_deref(),
            None,
        );
        let mut e = entry_for(&a.id, spec, Some(&a.id), captured, now);
        e.backfilled = true;
        upsert_built(j, e);
    }
    for name in &p.finished_writing {
        let mut e = essay_entry(&ws.writing_dir(), name, now);
        e.backfilled = true;
        upsert_built(j, e);
    }
}

// ---- learner edits and validation ----

static LINK: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"^https://[A-Za-z0-9.-]+(:\d{1,5})?(/[^\s\x00-\x1f]*)?$").unwrap()
});
static WEEK: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^\d{4}-W(0[1-9]|[1-4]\d|5[0-3])$").unwrap());
static DECIMAL: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^\d{1,16}$").unwrap());
static MONTH: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^\d{4}-\d{2}$").unwrap());
static PAUSE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^\d{1,16}:\d{1,6}$").unwrap());
static PHOTO_NAME: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^[0-9a-f]{16}\.jpg$").unwrap());

pub const BAD_LINK: &str = "The link must start with https:// and contain no spaces.";
pub const BAD_NOTE: &str = "A note can be up to 300 characters.";
pub const NO_ENTRY: &str = "no such entry";

fn entry_mut<'a>(j: &'a mut Journal, key: &str) -> Result<&'a mut BuiltEntry, String> {
    j.built
        .iter_mut()
        .find(|e| e.key == key)
        .ok_or_else(|| NO_ENTRY.to_string())
}

/// `None` clears the link.
pub fn set_link(
    j: &mut Journal,
    key: &str,
    url: Option<String>,
    now: u64,
) -> Result<BuiltEntry, String> {
    if let Some(u) = &url {
        if u.chars().count() > MAX_LINK_CHARS || !LINK.is_match(u) {
            return Err(BAD_LINK.into());
        }
    }
    let e = entry_mut(j, key)?;
    e.link = url;
    e.updated = now;
    Ok(e.clone())
}

/// An empty note clears it.
pub fn set_note(j: &mut Journal, key: &str, note: &str, now: u64) -> Result<BuiltEntry, String> {
    if note.chars().count() > MAX_NOTE_CHARS || note.chars().any(|c| c.is_control() && c != '\n') {
        return Err(BAD_NOTE.into());
    }
    let e = entry_mut(j, key)?;
    e.note = (!note.trim().is_empty()).then(|| note.to_string());
    e.updated = now;
    Ok(e.clone())
}

/// Hidden entries stay in the file and are never shown.
pub fn hide(j: &mut Journal, key: &str, now: u64) -> Result<BuiltEntry, String> {
    let e = entry_mut(j, key)?;
    e.hidden = true;
    e.updated = now;
    Ok(e.clone())
}

pub fn set_photo_file(
    j: &mut Journal,
    key: &str,
    file: &str,
    now: u64,
) -> Result<BuiltEntry, String> {
    if !PHOTO_NAME.is_match(file) {
        return Err(format!("{file:?} is not a photo file name"));
    }
    let e = entry_mut(j, key)?;
    e.photo = Some(file.to_string());
    e.updated = now;
    Ok(e.clone())
}

/// A stored photo name is used as a path only when it has the shape this
/// module gives it.
pub fn photo_name_ok(name: &str) -> bool {
    PHOTO_NAME.is_match(name)
}

pub fn set_goal(j: &mut Journal, week: &str, evenings: u8) -> Result<(), String> {
    if !WEEK.is_match(week) {
        return Err("bad week".into());
    }
    if evenings > 7 {
        return Err("goal must be 0 to 7 evenings".into());
    }
    j.goals.insert(week.to_string(), evenings);
    Ok(())
}

/// `recap` (a session start), `month` ("yyyy-mm"), `evening_offer` (no
/// key) and `pause` ("<session start>:<steps>").
pub fn mark_seen(j: &mut Journal, kind: &str, key: &str) -> Result<(), String> {
    let bad = || "bad seen key".to_string();
    match kind {
        "recap" if DECIMAL.is_match(key) => {
            j.seen.recap_session = Some(key.parse().map_err(|_| bad())?);
        }
        "month" if MONTH.is_match(key) => {
            j.seen.months.insert(key.to_string());
        }
        "evening_offer" if key.is_empty() => j.seen.evening_offer = true,
        "pause" if PAUSE.is_match(key) => j.seen.pause_answered = Some(key.to_string()),
        _ => return Err(bad()),
    }
    Ok(())
}

/// Merges new highs with `max`: a level never falls.
pub fn merge_skill_floor(
    j: &mut Journal,
    levels: &BTreeMap<String, u32>,
    defs: &[skills::SkillDef],
) -> Result<(), String> {
    let unknown = || "unknown skill".to_string();
    if levels.len() > MAX_FLOORS {
        return Err(unknown());
    }
    for (id, &level) in levels {
        let def = defs.iter().find(|s| &s.id == id).ok_or_else(unknown)?;
        if level as usize > def.levels.len() {
            return Err(unknown());
        }
    }
    for (id, &level) in levels {
        let floor = j.skill_floor.entry(id.clone()).or_default();
        *floor = (*floor).max(level);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::catalog;

    const MIN: u64 = 60_000;
    const T0: u64 = 1_800_000_000_000;

    fn act(a: &str) -> Event {
        Event::Active {
            activity: Some(a.into()),
        }
    }
    fn step(a: &str, added: i32) -> Event {
        Event::Step {
            activity: a.into(),
            added,
        }
    }

    #[test]
    fn a_missing_file_is_a_fresh_writable_start() {
        let dir = tempfile::tempdir().unwrap();
        let l = load(&dir.path().join("journal.json"));
        assert!(l.writable && l.fresh);
        assert_eq!(l.journal, Journal::default());
        assert_eq!(l.journal.version, 1);
    }

    #[test]
    fn a_corrupt_file_is_moved_aside_and_an_unreadable_one_never_written() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("journal.json");
        fs::write(&path, "{ nope").unwrap();
        let l = load(&path);
        assert!(l.writable && l.fresh);
        assert!(!path.exists());
        assert_eq!(
            fs::read_to_string(dir.path().join("journal.json.corrupt")).unwrap(),
            "{ nope"
        );
        let other = dir.path().join("dir.json");
        fs::create_dir(&other).unwrap();
        let l = load(&other);
        assert!(!l.writable && !l.fresh);
        assert!(other.is_dir());
    }

    #[test]
    fn unknown_fields_survive_a_round_trip() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("journal.json");
        fs::write(
            &path,
            r#"{"version":1,"created":5,"future":[1],
               "sessions":[{"start":1,"end":2,"mood":"good"}],
               "built":[{"key":"rust-book","kind":"program","stars":3}],
               "extras":{"a/b":{"revealed":4,"colour":"red"}},
               "seen":{"months":["2026-11"],"later":true},
               "surprise":{"since":2,"x":1},
               "outputs":{"rust-book":{"step":1,"text":"hi","at":3,"y":2}}}"#,
        )
        .unwrap();
        let j = load(&path).journal;
        save(&path, &j).unwrap();
        let back = load(&path).journal;
        assert_eq!(back, j);
        assert_eq!(back.extra["future"], serde_json::json!([1]));
        assert_eq!(back.sessions[0].extra["mood"], "good");
        assert_eq!(back.built[0].extra["stars"], 3);
        assert_eq!(back.extras["a/b"].extra["colour"], "red");
        assert_eq!(back.seen.extra["later"], true);
        assert_eq!(back.surprise.extra["x"], 1);
        assert_eq!(back.outputs["rust-book"].extra["y"], 2);
        assert!(!dir.path().join("journal.json.tmp").exists());
    }

    #[test]
    fn events_within_30_minutes_share_a_session() {
        let mut j = Journal::default();
        record(&mut j, act("rust-book"), T0);
        record(&mut j, Event::Check, T0 + 10 * MIN);
        record(&mut j, step("rust-book", 2), T0 + 40 * MIN);
        assert_eq!(j.sessions.len(), 1);
        let s = &j.sessions[0];
        assert_eq!((s.start, s.end), (T0, T0 + 40 * MIN));
        assert_eq!((s.active_min, s.checks, s.steps["rust-book"]), (1, 1, 2));
        // 31 minutes later is a new session.
        record(&mut j, Event::Check, T0 + 71 * MIN);
        assert_eq!(j.sessions.len(), 2);
        assert_eq!(j.sessions[1].start, T0 + 71 * MIN);
        assert_eq!(j.sessions[0].end, T0 + 40 * MIN);
        // Exactly 30 minutes still joins.
        record(&mut j, Event::Check, T0 + 101 * MIN);
        assert_eq!(j.sessions.len(), 2);
    }

    #[test]
    fn each_event_lands_in_its_field_once() {
        let mut j = Journal::default();
        for _ in 0..2 {
            record(
                &mut j,
                Event::Page {
                    key: "rust-book/ch01".into(),
                },
                T0,
            );
            record(
                &mut j,
                Event::Finished {
                    activity: "rust-book".into(),
                },
                T0,
            );
            record(
                &mut j,
                Event::Writing {
                    name: "on-cities".into(),
                },
                T0,
            );
            record(
                &mut j,
                Event::Built {
                    key: "rust-book".into(),
                },
                T0,
            );
            record(
                &mut j,
                Event::Extra {
                    key: "rust-book/x".into(),
                },
                T0,
            );
            record(
                &mut j,
                Event::ExtraDone {
                    key: "rust-book/x".into(),
                },
                T0,
            );
        }
        let s = &j.sessions[0];
        assert_eq!(s.pages, ["rust-book/ch01"]);
        assert_eq!(s.finished, ["rust-book"]);
        assert_eq!(s.writing, ["on-cities"]);
        assert_eq!(s.built, ["rust-book"]);
        assert_eq!(s.extras, ["rust-book/x"]);
        assert_eq!(s.extras_done, ["rust-book/x"]);
        unrecord_extra_done(&mut j, "rust-book/x", T0 + MIN);
        assert!(j.sessions[0].extras_done.is_empty());
    }

    #[test]
    fn active_by_counts_only_ticks_with_an_activity() {
        let mut j = Journal::default();
        record(&mut j, act("rust-book"), T0);
        record(&mut j, Event::Active { activity: None }, T0 + MIN);
        record(&mut j, act("rust-book"), T0 + 2 * MIN);
        let s = &j.sessions[0];
        assert_eq!(s.active_min, 3);
        assert_eq!(s.active_by, BTreeMap::from([("rust-book".to_string(), 2)]));
    }

    #[test]
    fn a_step_removal_lowers_only_the_current_session() {
        let mut j = Journal::default();
        record(&mut j, step("rust-book", 2), T0);
        record(&mut j, step("rust-book", -1), T0 + MIN);
        assert_eq!(j.sessions[0].steps["rust-book"], 1);
        record(&mut j, step("rust-book", -5), T0 + 2 * MIN);
        assert_eq!(j.sessions[0].steps["rust-book"], 0);
        // An hour later: no new session, and the past one is untouched.
        record(&mut j, step("rust-book", 3), T0 + 3 * MIN);
        record(&mut j, step("rust-book", -1), T0 + 90 * MIN);
        assert_eq!(j.sessions.len(), 1);
        assert_eq!(j.sessions[0].steps["rust-book"], 3);
        assert_eq!(j.surprise.since, 5);
        record(&mut j, step("rust-book", 0), T0 + 200 * MIN);
        assert_eq!(j.sessions.len(), 1);
    }

    fn folder_with(files: &[(&str, &str)]) -> tempfile::TempDir {
        let dir = tempfile::tempdir().unwrap();
        for (rel, text) in files {
            let p = dir.path().join(rel);
            fs::create_dir_all(p.parent().unwrap()).unwrap();
            fs::write(p, text).unwrap();
        }
        dir
    }

    #[test]
    fn capture_reads_the_file_and_the_output_within_their_limits() {
        let big = "fn main() {}\n".repeat(2000);
        let dir = folder_with(&[("src/main.rs", "fn main() {}\n"), ("src/big.rs", &big)]);
        let cap = Capture {
            file: Some("src/main.rs".into()),
            output: true,
            ..Capture::default()
        };
        let out: String = (1..=60).map(|n| format!("{n}\n")).collect();
        let c = capture_built(&cap, Some(dir.path()), Some(&out));
        assert_eq!(c.code.as_ref().unwrap().text, "fn main() {}\n");
        assert!(!c.code.unwrap().truncated);
        let o = c.output.unwrap();
        assert_eq!(o.lines().count(), 40);
        assert!(o.starts_with("1\n2\n") && o.ends_with("40"));
        let wide = "x".repeat(10_000);
        assert_eq!(clip_output(&wide).unwrap().len(), 4096);
        assert_eq!(clip_output("  \n"), None);
        let s = snapshot(dir.path(), "src/big.rs").unwrap();
        assert!(s.truncated && s.text.ends_with("\n…"));
        assert!(s.text.len() <= MAX_FILE_BYTES + 4);
        // Output only when the capture asks for it; missing parts are left out.
        let c = capture_built(
            &Capture {
                file: Some("src/gone.rs".into()),
                ..Capture::default()
            },
            Some(dir.path()),
            Some("out"),
        );
        assert_eq!(c, Captured::default());
        assert_eq!(capture_built(&cap, None, None), Captured::default());
    }

    #[test]
    fn capture_never_reads_outside_the_folder() {
        let outside = folder_with(&[("secret.txt", "secret")]);
        let dir = folder_with(&[("a.txt", "a")]);
        assert!(snapshot(dir.path(), "../secret.txt").is_none());
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(
                outside.path().join("secret.txt"),
                dir.path().join("link.txt"),
            )
            .unwrap();
            assert!(snapshot(dir.path(), "link.txt").is_none());
        }
        let bin = folder_with(&[]);
        fs::write(bin.path().join("x.bin"), [0xff, 0xfe, 0x00]).unwrap();
        assert!(snapshot(bin.path(), "x.bin").is_none());
    }

    const HARDWARE: &str = "# Part I: hardware\n\nNotes per chip.\n\n## Project 1: Boolean logic\n\n- Not: one Nand with both inputs tied\n- And:\n- Or: Not on both inputs, then Nand\n\n### Tips\n\nDraw it first.\n\n## Project 2: Boolean arithmetic\n\n- HalfAdder: Xor and And\n\n## Project 4: Machine language\n\n- Mult.asm:\n- Fill.asm:\n";

    #[test]
    fn excerpts_start_at_the_heading_and_drop_unfilled_lines() {
        let e = excerpt_of(HARDWARE, Some("Project 1")).unwrap();
        assert!(e.starts_with("## Project 1: Boolean logic"), "{e}");
        assert!(e.contains("- Not: one Nand") && e.contains("- Or: Not on both"));
        assert!(!e.contains("- And:"));
        // A lower heading stays in; the next same-level heading ends it.
        assert!(e.contains("### Tips") && e.contains("Draw it first."));
        assert!(!e.contains("Project 2"));
        // Nothing filled in: no excerpt.
        assert_eq!(excerpt_of(HARDWARE, Some("Project 4")), None);
        assert_eq!(excerpt_of(HARDWARE, Some("Project 9")), None);
        let long = format!("# Log\n\n{}", "word ".repeat(400));
        let e = excerpt_of(&long, None).unwrap();
        assert_eq!(e.chars().count(), 600);
        assert!(e.ends_with('…'));
    }

    #[test]
    fn a_project_4_capture_lists_its_programs() {
        let dir = folder_with(&[
            ("notes/hardware.md", HARDWARE),
            ("projects/4/Mult.asm", "@R0"),
            ("Fill.asm", "@KBD"),
            ("nand2tetris/projects/4/Mult.asm", "skeleton"),
            ("nand2tetris/projects/1/Not.hdl", "skeleton"),
            ("a/b/c/d/Deep.asm", "too deep"),
        ]);
        let cap = Capture {
            excerpt: Some("notes/hardware.md".into()),
            heading: Some("Project 4".into()),
            files: vec!["Mult.asm".into(), "Fill.asm".into()],
            ..Capture::default()
        };
        let c = capture_built(&cap, Some(dir.path()), None);
        assert_eq!(c.files, ["Mult.asm", "Fill.asm"]);
        assert_eq!(c.excerpt, None);
        // Chip names from the skipped course folder are not found.
        assert!(find_files(dir.path(), &["Not.hdl".into()]).is_empty());
        assert_eq!(
            find_files(dir.path(), &["*.asm".into()]),
            ["Fill.asm", "Mult.asm"]
        );
        let many: Vec<(String, String)> = (0..60)
            .map(|i| (format!("c{i:02}.hdl"), String::new()))
            .collect();
        let refs: Vec<(&str, &str)> = many.iter().map(|(a, b)| (a.as_str(), b.as_str())).collect();
        let lots = folder_with(&refs);
        assert_eq!(find_files(lots.path(), &["*.hdl".into()]).len(), 50);
    }

    fn entry(key: &str, now: u64) -> BuiltEntry {
        entry_for(
            key,
            &BuiltSpec {
                title: Some("Guessing game".into()),
                kind: Some(BuiltKind::Program),
                ..BuiltSpec::default()
            },
            Some(key),
            Captured {
                output: Some(format!("out {now}")),
                ..Captured::default()
            },
            now,
        )
    }

    #[test]
    fn refreshing_an_entry_keeps_the_learners_additions() {
        let mut j = Journal::default();
        upsert_built(&mut j, entry("g", 1));
        set_link(&mut j, "g", Some("https://example.com/pr/1".into()), 2).unwrap();
        set_note(&mut j, "g", "Took two evenings.", 3).unwrap();
        set_photo_file(&mut j, "g", "0123456789abcdef.jpg", 4).unwrap();
        hide(&mut j, "g", 5).unwrap();
        upsert_built(&mut j, entry("g", 9));
        assert_eq!(j.built.len(), 1);
        let e = &j.built[0];
        assert_eq!((e.created, e.updated), (1, 9));
        assert_eq!(e.output.as_deref(), Some("out 9"));
        assert_eq!(e.kind, "program");
        assert_eq!(e.link.as_deref(), Some("https://example.com/pr/1"));
        assert_eq!(e.note.as_deref(), Some("Took two evenings."));
        assert_eq!(e.photo.as_deref(), Some("0123456789abcdef.jpg"));
        assert!(e.hidden);
        // Clearing works; unknown keys are refused.
        set_link(&mut j, "g", None, 10).unwrap();
        set_note(&mut j, "g", "  ", 10).unwrap();
        assert!(j.built[0].link.is_none() && j.built[0].note.is_none());
        assert_eq!(hide(&mut j, "nope", 1).unwrap_err(), NO_ENTRY);
    }

    #[test]
    fn links_notes_and_photo_names_are_validated() {
        let mut j = Journal::default();
        upsert_built(&mut j, entry("g", 1));
        for bad in [
            "http://example.com/",
            "https://",
            "https://exa mple.com/",
            "https://example.com/a b",
            "https://example.com/\u{7}",
            "javascript:alert(1)",
            "https://user@example.com/",
        ] {
            assert_eq!(
                set_link(&mut j, "g", Some(bad.into()), 1).unwrap_err(),
                BAD_LINK,
                "{bad}"
            );
        }
        let long = format!("https://example.com/{}", "a".repeat(2048));
        assert_eq!(set_link(&mut j, "g", Some(long), 1).unwrap_err(), BAD_LINK);
        for good in [
            "https://github.com/example/project/pull/12",
            "https://example.com:8443/x?y=1#z",
            "https://example.com",
        ] {
            set_link(&mut j, "g", Some(good.into()), 1).unwrap();
        }
        assert_eq!(
            set_note(&mut j, "g", &"x".repeat(301), 1).unwrap_err(),
            BAD_NOTE
        );
        assert_eq!(set_note(&mut j, "g", "tab\there", 1).unwrap_err(), BAD_NOTE);
        set_note(&mut j, "g", "two\nlines", 1).unwrap();
        for bad in [
            "../x.jpg",
            "abc.jpg",
            "0123456789ABCDEF.jpg",
            "0123456789abcdef.png",
        ] {
            assert!(set_photo_file(&mut j, "g", bad, 1).is_err(), "{bad}");
        }
    }

    #[test]
    fn goals_seen_keys_and_skill_floors_are_validated() {
        let mut j = Journal::default();
        set_goal(&mut j, "2026-W52", 3).unwrap();
        set_goal(&mut j, "2027-W01", 0).unwrap();
        for bad in ["2026-W00", "2026-W54", "2026-52", "26-W10", ""] {
            assert_eq!(set_goal(&mut j, bad, 3).unwrap_err(), "bad week", "{bad}");
        }
        assert_eq!(
            set_goal(&mut j, "2026-W10", 8).unwrap_err(),
            "goal must be 0 to 7 evenings"
        );
        assert_eq!(j.goals.len(), 2);

        mark_seen(&mut j, "recap", "1800000000000").unwrap();
        mark_seen(&mut j, "month", "2026-11").unwrap();
        mark_seen(&mut j, "evening_offer", "").unwrap();
        mark_seen(&mut j, "pause", "1800000000000:3").unwrap();
        assert_eq!(j.seen.recap_session, Some(1_800_000_000_000));
        assert!(j.seen.months.contains("2026-11") && j.seen.evening_offer);
        assert_eq!(j.seen.pause_answered.as_deref(), Some("1800000000000:3"));
        for (kind, key) in [
            ("recap", "abc"),
            ("recap", "-1"),
            ("month", "2026-1"),
            ("month", "2026/11"),
            ("evening_offer", "x"),
            ("pause", "1800000000000"),
            ("pause", "1800000000000:"),
            ("pause", "x:3"),
            ("pause", "12345678901234567:1"),
            ("pause", "1:1234567"),
            ("nope", ""),
        ] {
            assert_eq!(
                mark_seen(&mut j, kind, key).unwrap_err(),
                "bad seen key",
                "{kind} {key}"
            );
        }

        let defs = catalog::load().unwrap().skills;
        let levels = |pairs: &[(&str, u32)]| -> BTreeMap<String, u32> {
            pairs.iter().map(|(k, v)| (k.to_string(), *v)).collect()
        };
        merge_skill_floor(&mut j, &levels(&[("rust", 2), ("git", 1)]), &defs).unwrap();
        merge_skill_floor(&mut j, &levels(&[("rust", 1)]), &defs).unwrap();
        assert_eq!(j.skill_floor["rust"], 2);
        assert_eq!(j.skill_floor["git"], 1);
        for bad in [levels(&[("nope", 1)]), levels(&[("rust", 99)])] {
            assert_eq!(
                merge_skill_floor(&mut j, &bad, &defs).unwrap_err(),
                "unknown skill"
            );
        }
        let many: BTreeMap<String, u32> = (0..51).map(|i| (format!("s{i}"), 1)).collect();
        assert!(merge_skill_floor(&mut j, &many, &defs).is_err());
        assert_eq!(j.skill_floor.len(), 2);
    }

    #[test]
    fn backfill_runs_once_with_a_fixed_label() {
        let catalog = catalog::load().unwrap();
        let dir = tempfile::tempdir().unwrap();
        let ws = Workspace::new(dir.path().join("HobbyHub"));
        let folder = ws.activity_dir("rust-guessing-game").unwrap();
        fs::create_dir_all(folder.join("src")).unwrap();
        fs::write(folder.join("src/main.rs"), "fn main() {}\n").unwrap();
        writing::save(
            &ws.writing_dir(),
            "on-cities",
            "# On Cities\n\nCities are loud. They are also kind.\n",
        )
        .unwrap();
        let mut p = Progress::default();
        p.completed.insert("rust-guessing-game".into());
        p.completed.insert("rust-book".into());
        p.setup_done
            .insert("rust-guessing-game".into(), folder.display().to_string());
        p.finished_writing.insert("on-cities".into());
        let mut j = Journal::default();
        backfill(&mut j, &p, &catalog, &ws, T0);
        let d = clock::local_date(T0);
        assert_eq!(j.created, T0);
        assert_eq!(
            j.backfill_label,
            format!("Before {} {}", clock::month_name(d.month), d.year)
        );
        let keys: Vec<&str> = j.built.iter().map(|e| e.key.as_str()).collect();
        assert_eq!(
            keys,
            ["rust-book", "rust-guessing-game", "writing:on-cities"]
        );
        assert!(j.built.iter().all(|e| e.backfilled));
        let game = &j.built[1];
        assert_eq!(game.code.as_ref().unwrap().text, "fn main() {}\n");
        let essay = &j.built[2];
        assert_eq!(essay.title, "On Cities");
        assert_eq!(essay.kind, "essay");
        assert_eq!(essay.words, Some(7));
        assert_eq!(essay.excerpt.as_deref(), Some("Cities are loud."));
        // Saved and loaded a year later: nothing changes.
        let path = dir.path().join("journal.json");
        save(&path, &j).unwrap();
        let mut again = load(&path).journal;
        backfill(&mut again, &p, &catalog, &ws, T0 + 365 * 24 * 60 * MIN);
        assert_eq!(again, j);
        // Real work later refreshes it and it is no longer backfilled.
        upsert_built(&mut again, entry("rust-book", T0 + 5));
        assert!(!again.built[0].backfilled);
    }

    #[test]
    fn first_sentences() {
        assert_eq!(first_sentence("One. Two.").as_deref(), Some("One."));
        assert_eq!(
            first_sentence("\n\nWhy now? Because.").as_deref(),
            Some("Why now?")
        );
        assert_eq!(
            first_sentence("v1.2 is out").as_deref(),
            Some("v1.2 is out")
        );
        assert_eq!(
            first_sentence("## Part\n\nText here.").as_deref(),
            Some("Text here.")
        );
        assert_eq!(first_sentence("").as_deref(), None);
        let long = first_sentence(&"word ".repeat(100)).unwrap();
        assert_eq!(long.chars().count(), 160);
    }
}
