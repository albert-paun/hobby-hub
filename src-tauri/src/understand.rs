//! "Understand my code": turn a folder, file, pasted snippet or git URL into a
//! folder Claude can read, then talk about it in teaching mode.
use std::collections::HashMap;
use std::ffi::OsStr;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};

use crate::claude::{self, AiChildren, AiEvent, AiRequest, ClaudeEnv, Session};
use crate::paths::Workspace;
use crate::procs::{self, Children, Ended};
use crate::writing::slugify;

pub const TEACHING_PREFIX: &str = "You are a patient tutor in TEACHING MODE for a learner who wants to understand this code themselves. Explain, answer questions and quiz them. Never write, rewrite, fix, complete or patch code for them and never create or modify files. Quoting short snippets of the existing code to explain them is fine. If they ask you to write code, kindly decline and give a hint or a guiding question instead.";

const CLONE_NOTE: &str =
    "Private repositories clone with your own git sign-in (an ssh key or a credential helper).";

/// A clone or refresh that takes longer than this is stopped.
pub const GIT_TIMEOUT: Duration = Duration::from_secs(10 * 60);

#[derive(Debug, Clone, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum TargetInput {
    Folder {
        path: String,
    },
    File {
        path: String,
    },
    Pasted {
        text: String,
        #[serde(default)]
        language: Option<String>,
    },
    Git {
        url: String,
    },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum TargetKind {
    Folder,
    File,
    Pasted,
    Git,
}

#[derive(Debug, Clone, Serialize)]
pub struct Target {
    pub id: u32,
    pub kind: TargetKind,
    pub cwd: PathBuf,
    pub label: String,
    /// File name inside `cwd` for single files and pasted snippets.
    pub file: Option<String>,
    pub session_id: Option<String>,
    /// Shown under the label, e.g. when an earlier clone could not be
    /// refreshed.
    pub note: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Mode {
    Explain,
    Ask,
    Quiz,
    Check,
}

/// Loaded targets, by id.
#[derive(Clone, Default)]
pub struct Targets {
    next: Arc<AtomicU32>,
    map: Arc<Mutex<HashMap<u32, Target>>>,
}

impl Targets {
    pub fn add(&self, mut target: Target) -> Result<Target, String> {
        target.id = self.next.fetch_add(1, Ordering::Relaxed) + 1;
        let mut map = self.map.lock().map_err(|e| e.to_string())?;
        map.insert(target.id, target.clone());
        Ok(target)
    }

    pub fn get(&self, id: u32) -> Result<Target, String> {
        let map = self.map.lock().map_err(|e| e.to_string())?;
        map.get(&id)
            .cloned()
            .ok_or_else(|| "load something to look at first".to_string())
    }

    pub fn set_session(&self, id: u32, session_id: String) -> Result<(), String> {
        let mut map = self.map.lock().map_err(|e| e.to_string())?;
        if let Some(t) = map.get_mut(&id) {
            t.session_id = Some(session_id);
        }
        Ok(())
    }
}

/// `~` and `~/x` expand to the home folder.
fn expand_home(path: &str) -> PathBuf {
    let path = path.trim();
    match (path.strip_prefix('~'), dirs::home_dir()) {
        (Some(rest), Some(home)) if rest.is_empty() || rest.starts_with('/') => {
            home.join(rest.trim_start_matches('/'))
        }
        _ => PathBuf::from(path),
    }
}

/// `host/path` of a clone URL, lowercased, without user, `.git` or a
/// trailing slash. Two URLs for the same repository give the same key.
pub fn repo_key(url: &str) -> Option<String> {
    let url = url.trim();
    let (host, path) = if let Some(rest) = url
        .strip_prefix("https://")
        .or_else(|| url.strip_prefix("ssh://"))
    {
        rest.split_once('/')?
    } else if let Some(rest) = url.strip_prefix("git@") {
        rest.split_once(':')?
    } else {
        return None;
    };
    let host = host.rsplit('@').next().unwrap_or(host);
    let path = path.trim_end_matches('/');
    let path = path.strip_suffix(".git").unwrap_or(path);
    if host.is_empty() || path.is_empty() {
        return None;
    }
    Some(format!("{host}/{path}").to_lowercase())
}

/// Clone URL and folder slug. Accepts `https://`, `ssh://` and
/// `git@host:path`. The slug holds the host and owner, so `a/foo` and
/// `b/foo` get different folders.
pub fn normalize_git_url(url: &str) -> Result<(String, String), String> {
    let url = url.trim();
    if url.is_empty() || url.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return Err(format!("{url:?} is not a git URL"));
    }
    if !["https://", "ssh://", "git@"]
        .iter()
        .any(|p| url.starts_with(p))
    {
        return Err(format!(
            "{url} is not a git URL (use https://, ssh:// or git@host:path)"
        ));
    }
    let clone_url = url.to_string();
    let key = repo_key(&clone_url).ok_or_else(|| format!("no repository name in {url}"))?;
    let name = key.rsplit('/').next().unwrap_or_default();
    if slugify(name).is_err() {
        return Err(format!("no repository name in {url}"));
    }
    let slug = slugify(&key).map_err(|_| format!("no repository name in {url}"))?;
    Ok((clone_url, slug))
}

/// File extension for pasted text: short alphanumeric, default `txt`.
fn snippet_ext(language: Option<&str>) -> String {
    match language.map(str::trim) {
        Some(l)
            if !l.is_empty() && l.len() <= 8 && l.chars().all(|c| c.is_ascii_alphanumeric()) =>
        {
            l.to_ascii_lowercase()
        }
        _ => "txt".to_string(),
    }
}

/// Why a git command did not succeed.
enum GitError {
    Stopped,
    Failed(String),
}

/// Run git in its own process group, registered under `run_id` so Cancel
/// and app exit stop it (ssh included), with a timeout.
fn run_git(
    args: &[&OsStr],
    path: &str,
    runs: &Children,
    run_id: Option<&str>,
) -> Result<(), GitError> {
    let mut cmd = Command::new("git");
    cmd.args(args)
        .env("PATH", path)
        .env("GIT_TERMINAL_PROMPT", "0")
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::piped());
    let mut child = procs::own_group(&mut cmd)
        .spawn()
        .map_err(|e| GitError::Failed(format!("could not start git: {e}")))?;
    let stderr = child.stderr.take();
    let key = runs.insert(run_id, child).map_err(GitError::Failed)?;
    let collected = Arc::new(Mutex::new(Vec::new()));
    let sink = collected.clone();
    let reader = std::thread::spawn(move || {
        if let Some(mut stream) = stderr {
            let mut buf = [0u8; 4096];
            while let Ok(n) = stream.read(&mut buf) {
                if n == 0 {
                    break;
                }
                if let Ok(mut s) = sink.lock() {
                    s.extend_from_slice(&buf[..n]);
                }
            }
        }
    });
    let ended = runs.wait(&key, Some(GIT_TIMEOUT));
    // A helper that outlives git (an ssh control master) may hold stderr
    // open; do not wait on it for long.
    let started = Instant::now();
    while !reader.is_finished() && started.elapsed() < Duration::from_secs(2) {
        std::thread::sleep(Duration::from_millis(20));
    }
    let stderr = collected
        .lock()
        .map(|b| String::from_utf8_lossy(&b).trim_end().to_string())
        .unwrap_or_default();
    match ended.map_err(GitError::Failed)? {
        Ended::Exited(status) if status.success() => Ok(()),
        Ended::Exited(status) if stderr.is_empty() => {
            Err(GitError::Failed(format!("git exited with {status}")))
        }
        Ended::Exited(_) => Err(GitError::Failed(stderr)),
        Ended::Stopped => Err(GitError::Stopped),
        Ended::TimedOut => Err(GitError::Failed(format!(
            "git took longer than {} minutes and was stopped",
            GIT_TIMEOUT.as_secs() / 60
        ))),
    }
}

/// Clone into `dest`, which must not exist yet. A failed or stopped clone
/// leaves nothing behind, so it is never mistaken for a finished one.
fn clone(
    url: &str,
    dest: &Path,
    path: &str,
    runs: &Children,
    run_id: Option<&str>,
) -> Result<(), String> {
    if let Some(parent) = dest.parent() {
        std::fs::create_dir_all(parent).map_err(|e| format!("{}: {e}", parent.display()))?;
    }
    let args = [
        OsStr::new("clone"),
        OsStr::new("--depth"),
        OsStr::new("1"),
        OsStr::new("--"),
        OsStr::new(url),
        dest.as_os_str(),
    ];
    let result = run_git(&args, path, runs, run_id);
    if result.is_err() && dest.exists() {
        let _ = std::fs::remove_dir_all(dest);
    }
    match result {
        Ok(()) => Ok(()),
        Err(GitError::Stopped) => Err("Cloning was cancelled.".into()),
        Err(GitError::Failed(e)) => Err(format!("git clone failed:\n{e}\n\n{CLONE_NOTE}")),
    }
}

/// The `origin` URL of an existing clone.
fn origin_url(dest: &Path, path: &str) -> Option<String> {
    let out = Command::new("git")
        .arg("-C")
        .arg(dest)
        .args(["remote", "get-url", "origin"])
        .env("PATH", path)
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .output()
        .ok()?;
    out.status
        .success()
        .then(|| String::from_utf8_lossy(&out.stdout).trim().to_string())
}

/// Bring an earlier clone up to date. `reset --keep` refuses to touch local
/// edits. When the refresh fails (offline, signed out) the earlier copy is
/// still used and the returned note says so.
fn refresh(
    dest: &Path,
    path: &str,
    runs: &Children,
    run_id: Option<&str>,
) -> Result<Option<String>, String> {
    let d = dest.as_os_str();
    let steps: [&[&OsStr]; 2] = [
        &[
            OsStr::new("-C"),
            d,
            OsStr::new("fetch"),
            OsStr::new("--depth"),
            OsStr::new("1"),
            OsStr::new("origin"),
        ],
        &[
            OsStr::new("-C"),
            d,
            OsStr::new("reset"),
            OsStr::new("--keep"),
            OsStr::new("FETCH_HEAD"),
        ],
    ];
    for args in steps {
        match run_git(args, path, runs, run_id) {
            Ok(()) => {}
            Err(GitError::Stopped) => return Err("Loading was cancelled.".into()),
            Err(GitError::Failed(e)) => {
                let first = e.lines().next().unwrap_or_default();
                return Ok(Some(format!(
                    "Could not update it, so this is the copy cloned earlier ({first})."
                )));
            }
        }
    }
    Ok(None)
}

/// Clone a repository, or refresh an earlier clone of the same one. A
/// folder that holds something else (another repo whose slug collides, a
/// leftover) is skipped for `<slug>-2`, `<slug>-3`, ...
fn clone_or_refresh(
    clone_url: &str,
    slug: &str,
    ws: &Workspace,
    path: &str,
    runs: &Children,
    run_id: Option<&str>,
) -> Result<(PathBuf, Option<String>), String> {
    let wanted = repo_key(clone_url);
    for n in 1..=100 {
        let name = if n == 1 {
            slug.to_string()
        } else {
            format!("{slug}-{n}")
        };
        let dest = ws.understand_dir(&name)?;
        if !dest.exists() {
            clone(clone_url, &dest, path, runs, run_id)?;
            return Ok((dest, None));
        }
        let same = wanted.is_some()
            && dest.join(".git").is_dir()
            && origin_url(&dest, path).and_then(|o| repo_key(&o)) == wanted;
        if same {
            let note = refresh(&dest, path, runs, run_id)?;
            return Ok((dest, note));
        }
    }
    Err(format!("too many folders called {slug}-* in understand/"))
}

/// Turn the user's input into something Claude can read. Ids are set by
/// `Targets::add`. Git commands run under `run_id` in `runs`, so Cancel can
/// stop a clone.
pub fn prepare_target(
    input: &TargetInput,
    ws: &Workspace,
    path: &str,
    runs: &Children,
    run_id: Option<&str>,
) -> Result<Target, String> {
    let target = |kind, cwd: PathBuf, label: String, file: Option<String>| Target {
        id: 0,
        kind,
        cwd,
        label,
        file,
        session_id: None,
        note: None,
    };
    match input {
        TargetInput::Folder { path: p } => {
            let dir = expand_home(p);
            if !dir.is_dir() {
                return Err(format!("{} is not a folder", dir.display()));
            }
            let dir = dir.canonicalize().map_err(|e| e.to_string())?;
            let label = dir.display().to_string();
            Ok(target(TargetKind::Folder, dir, label, None))
        }
        TargetInput::File { path: p } => {
            let file = expand_home(p);
            if !file.is_file() {
                return Err(format!("{} is not a file", file.display()));
            }
            let file = file.canonicalize().map_err(|e| e.to_string())?;
            let (Some(parent), Some(name)) = (file.parent(), file.file_name()) else {
                return Err(format!("{} has no parent folder", file.display()));
            };
            let name = name.to_string_lossy().into_owned();
            Ok(target(
                TargetKind::File,
                parent.to_path_buf(),
                file.display().to_string(),
                Some(name),
            ))
        }
        TargetInput::Pasted { text, language } => {
            if text.trim().is_empty() {
                return Err("paste some code first".into());
            }
            let ext = snippet_ext(language.as_deref());
            let ts = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map(|d| d.as_secs())
                .unwrap_or_default();
            let mut dir = ws.understand_dir(&format!("pasted-{ts}"))?;
            let mut n = 2;
            while dir.exists() {
                dir = ws.understand_dir(&format!("pasted-{ts}-{n}"))?;
                n += 1;
            }
            std::fs::create_dir_all(&dir).map_err(|e| format!("{}: {e}", dir.display()))?;
            let name = format!("snippet.{ext}");
            std::fs::write(dir.join(&name), text).map_err(|e| e.to_string())?;
            Ok(target(
                TargetKind::Pasted,
                dir,
                format!("Pasted snippet ({ext})"),
                Some(name),
            ))
        }
        TargetInput::Git { url } => {
            let (clone_url, slug) = normalize_git_url(url)?;
            let (dest, note) = clone_or_refresh(&clone_url, &slug, ws, path, runs, run_id)?;
            let mut t = target(TargetKind::Git, dest, clone_url, None);
            t.note = note;
            Ok(t)
        }
    }
}

/// Teaching prefix, the learner's profile (`settings::learner_profile`),
/// what we look at, and what the learner wants.
pub fn build_prompt(
    target: &Target,
    mode: Mode,
    text: &str,
    learner: &str,
) -> Result<String, String> {
    let text = text.trim();
    let subject = match (target.kind, &target.file) {
        (TargetKind::File, Some(f)) => {
            format!("the file `{f}` in the current folder (other files here are context only)")
        }
        (TargetKind::Pasted, Some(f)) => {
            format!("the code snippet in the file `{f}` in the current folder")
        }
        (TargetKind::Git, _) => format!(
            "the repository cloned into the current folder from {}",
            target.label
        ),
        _ => "the project in the current folder".to_string(),
    };
    let need_text = |what: &str| {
        if text.is_empty() {
            Err(format!("write {what} first"))
        } else {
            Ok(())
        }
    };
    let task = match mode {
        Mode::Explain => {
            let mut t = "Give me an overview: what it is for, how it is structured, how data flows through it, and which files I should read first and in what order.".to_string();
            if !text.is_empty() {
                t.push_str(&format!(" I especially want to understand: {text}"));
            }
            t
        }
        Mode::Ask => {
            need_text("a question")?;
            format!("My message (a question, or my answer to your last quiz question): {text}")
        }
        Mode::Quiz => {
            let mut t = "Quiz me on it with 3 questions, one at a time. Ask only the first question now and wait for my answer before asking the next. After each answer, tell me what I got right and wrong.".to_string();
            if !text.is_empty() {
                t.push_str(&format!(" Focus on: {text}"));
            }
            t
        }
        Mode::Check => {
            need_text("your understanding")?;
            format!("Here is my understanding of it in my own words. Tell me what is right, correct what is wrong or missing, and do not rewrite it for me:\n{text}")
        }
    };
    Ok(format!(
        "{TEACHING_PREFIX}\n\n{learner}\n\nWe are looking at {subject}.\n\n{task}"
    ))
}

/// One turn. The first turn starts a session under a new id; later turns
/// resume it. Returns the session id to use next time (None after a failed
/// first turn, so the next one starts again). `mcp_tools` are the user's
/// read-only MCP tools; when empty, no MCP server is loaded.
#[allow(clippy::too_many_arguments)]
pub fn ask(
    target: &Target,
    mode: Mode,
    text: &str,
    learner: &str,
    mcp_tools: &[String],
    env: &ClaudeEnv,
    children: &AiChildren,
    run_id: Option<&str>,
    on_event: &(dyn Fn(AiEvent) + Sync),
) -> Result<Option<String>, String> {
    let prompt = build_prompt(target, mode, text, learner)?;
    let (session, id) = match &target.session_id {
        Some(id) => (Session::Resume(id.clone()), id.clone()),
        None => {
            let id = claude::new_session_id();
            (Session::New(id.clone()), id)
        }
    };
    let mut req = AiRequest::new(&target.cwd, prompt, claude::UNDERSTAND_TOOLS);
    if !mcp_tools.is_empty() {
        req = req.with_mcp_tools(mcp_tools);
    }
    req.session = session;
    req.run_id = run_id.map(String::from);
    let out = claude::run(&req, env, children, on_event)?;
    if !out.ok {
        return Err(out.error(&env.signed_out));
    }
    Ok(Some(out.session_id.unwrap_or(id)))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn git_urls_map_to_clone_urls_and_slugs() {
        let cases = [
            (
                "https://github.com/you/My.Repo.git",
                "https://github.com/you/My.Repo.git",
                "github-com-you-my-repo",
            ),
            (
                "git@github.com:you/homelab.git",
                "git@github.com:you/homelab.git",
                "github-com-you-homelab",
            ),
            (
                "ssh://git.example.com/pkg/Foo",
                "ssh://git.example.com/pkg/Foo",
                "git-example-com-pkg-foo",
            ),
            (
                "https://gitlab.com/group/sub/thing/",
                "https://gitlab.com/group/sub/thing/",
                "gitlab-com-group-sub-thing",
            ),
        ];
        for (input, url, slug) in cases {
            assert_eq!(
                normalize_git_url(input).unwrap(),
                (url.to_string(), slug.to_string()),
                "{input}"
            );
        }
        for bad in [
            "",
            "--upload-pack=evil",
            "file:///etc",
            "http://x/y",
            "https://x/a b",
            "https://github.com/",
        ] {
            assert!(normalize_git_url(bad).is_err(), "{bad:?} accepted");
        }
    }

    fn sh_path() -> String {
        "/usr/bin:/bin:/usr/sbin:/sbin:/opt/homebrew/bin:/usr/local/bin".to_string()
    }

    /// A git folder at `dest` whose origin is `origin`.
    fn fake_clone(dest: &Path, origin: &str) {
        std::fs::create_dir_all(dest).unwrap();
        for args in [vec!["init", "-q"], vec!["remote", "add", "origin", origin]] {
            let ok = Command::new("git")
                .arg("-C")
                .arg(dest)
                .args(args)
                .env("PATH", sh_path())
                .status()
                .unwrap()
                .success();
            assert!(ok);
        }
        std::fs::write(dest.join("mine.txt"), "keep").unwrap();
    }

    #[test]
    fn same_named_repos_get_their_own_folders() {
        // Different owners, same name: different slugs.
        let (_, a) = normalize_git_url("https://github.com/a/foo").unwrap();
        let (_, b) = normalize_git_url("https://github.com/b/foo").unwrap();
        assert_ne!(a, b);
        assert_eq!(
            repo_key("git@github.com:You/Foo.git"),
            repo_key("https://github.com/you/foo/")
        );
        // A folder with a colliding slug but another origin is not reused;
        // the failed clone into `<slug>-2` leaves nothing behind.
        let dir = tempfile::tempdir().unwrap();
        let ws = Workspace::new(dir.path());
        let (url, slug) = normalize_git_url("https://hobbyhub.invalid/a/foo-bar").unwrap();
        let taken = ws.understand_dir(&slug).unwrap();
        fake_clone(&taken, "https://hobbyhub.invalid/a-foo/bar");
        let err =
            clone_or_refresh(&url, &slug, &ws, &sh_path(), &Children::default(), None).unwrap_err();
        assert!(err.contains("git clone failed"), "{err}");
        assert!(!ws.understand_dir(&format!("{slug}-2")).unwrap().exists());
        assert_eq!(
            std::fs::read_to_string(taken.join("mine.txt")).unwrap(),
            "keep"
        );
    }

    #[test]
    fn an_earlier_clone_of_the_same_repo_is_refreshed_or_noted() {
        let dir = tempfile::tempdir().unwrap();
        let ws = Workspace::new(dir.path());
        let (url, slug) = normalize_git_url("https://hobbyhub.invalid/me/notes").unwrap();
        let dest = ws.understand_dir(&slug).unwrap();
        fake_clone(&dest, "git@hobbyhub.invalid:me/notes.git");
        let runs = Children::default();
        let (got, note) = clone_or_refresh(&url, &slug, &ws, &sh_path(), &runs, None).unwrap();
        assert_eq!(got, dest);
        let note = note.expect("an unreachable origin gives a note");
        assert!(note.contains("copy cloned earlier"), "{note}");
        assert_eq!(
            std::fs::read_to_string(dest.join("mine.txt")).unwrap(),
            "keep"
        );
        assert_eq!(runs.running(), 0);
    }

    #[test]
    fn pasted_text_lands_in_the_workspace() {
        let dir = tempfile::tempdir().unwrap();
        let ws = Workspace::new(dir.path());
        let input = TargetInput::Pasted {
            text: "fn main() {}".into(),
            language: Some("rs".into()),
        };
        let a = prepare_target(&input, &ws, "", &Children::default(), None).unwrap();
        let b = prepare_target(&input, &ws, "", &Children::default(), None).unwrap();
        assert_ne!(a.cwd, b.cwd);
        assert!(a.cwd.starts_with(dir.path().join("understand")));
        assert_eq!(a.file.as_deref(), Some("snippet.rs"));
        assert_eq!(
            std::fs::read_to_string(a.cwd.join("snippet.rs")).unwrap(),
            "fn main() {}"
        );
        let odd = TargetInput::Pasted {
            text: "x".into(),
            language: Some("../sh".into()),
        };
        assert_eq!(
            prepare_target(&odd, &ws, "", &Children::default(), None)
                .unwrap()
                .file
                .as_deref(),
            Some("snippet.txt")
        );
        let empty = TargetInput::Pasted {
            text: "  ".into(),
            language: None,
        };
        assert!(prepare_target(&empty, &ws, "", &Children::default(), None).is_err());
    }

    #[test]
    fn folders_and_files_are_checked() {
        let dir = tempfile::tempdir().unwrap();
        let ws = Workspace::new(dir.path().join("ws"));
        std::fs::write(dir.path().join("main.rs"), "fn main() {}").unwrap();
        let folder = TargetInput::Folder {
            path: dir.path().display().to_string(),
        };
        let t = prepare_target(&folder, &ws, "", &Children::default(), None).unwrap();
        assert_eq!(t.cwd, dir.path().canonicalize().unwrap());
        let file = TargetInput::File {
            path: dir.path().join("main.rs").display().to_string(),
        };
        let t = prepare_target(&file, &ws, "", &Children::default(), None).unwrap();
        assert_eq!(t.file.as_deref(), Some("main.rs"));
        assert_eq!(t.cwd, dir.path().canonicalize().unwrap());
        assert!(prepare_target(
            &TargetInput::Folder {
                path: dir.path().join("main.rs").display().to_string()
            },
            &ws,
            "",
            &Children::default(),
            None
        )
        .is_err());
        assert!(prepare_target(
            &TargetInput::File {
                path: dir.path().display().to_string()
            },
            &ws,
            "",
            &Children::default(),
            None
        )
        .is_err());
    }

    #[test]
    fn prompts_carry_teaching_mode_and_need_text_where_it_matters() {
        let t = Target {
            id: 1,
            kind: TargetKind::File,
            cwd: "/x".into(),
            label: "/x/main.rs".into(),
            file: Some("main.rs".into()),
            session_id: None,
            note: None,
        };
        for mode in [Mode::Explain, Mode::Quiz] {
            let p = build_prompt(&t, mode, "", "L").unwrap();
            assert!(p.starts_with(TEACHING_PREFIX));
            assert!(p.contains("`main.rs`"));
        }
        assert!(build_prompt(&t, Mode::Ask, " ", "L").is_err());
        assert!(build_prompt(&t, Mode::Check, "", "L").is_err());
        assert!(build_prompt(&t, Mode::Ask, "why a loop?", "L")
            .unwrap()
            .contains("why a loop?"));
        assert!(TEACHING_PREFIX.contains("never create or modify files"));
    }

    #[test]
    fn every_mode_prompt_carries_the_learner_profile() {
        let t = Target {
            id: 1,
            kind: TargetKind::Folder,
            cwd: "/x".into(),
            label: "x".into(),
            file: None,
            session_id: None,
            note: None,
        };
        let learner = crate::settings::learner_profile(&crate::settings::Profile {
            skills: vec![crate::settings::Skill {
                name: "Go".into(),
                level: crate::settings::Level::Advanced,
                note: String::new(),
            }],
            ..Default::default()
        });
        for mode in [Mode::Explain, Mode::Ask, Mode::Quiz, Mode::Check] {
            let p = build_prompt(&t, mode, "my text", &learner).unwrap();
            assert!(p.starts_with(TEACHING_PREFIX), "{mode:?}");
            assert!(p.contains(&learner), "{mode:?}");
            assert!(p.contains("advanced in Go"), "{mode:?}");
        }
    }

    #[test]
    fn targets_get_ids_and_sessions() {
        let targets = Targets::default();
        let t = targets
            .add(Target {
                id: 0,
                kind: TargetKind::Folder,
                cwd: "/x".into(),
                label: "x".into(),
                file: None,
                session_id: None,
                note: None,
            })
            .unwrap();
        assert_eq!(t.id, 1);
        targets.set_session(1, "sess_1".into()).unwrap();
        assert_eq!(
            targets.get(1).unwrap().session_id.as_deref(),
            Some("sess_1")
        );
        assert!(targets.get(9).is_err());
    }
}
