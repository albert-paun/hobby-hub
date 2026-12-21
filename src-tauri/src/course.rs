//! The contribution course's pretend GitHub, all on this Mac. Inside the
//! course folder, `.hobbyhub/` holds the original project (`upstream.git`,
//! a bare repository), the learner's fork (`fork.git`), the issues and pull request
//! (`project.json`) and a scratch checkout the checks run in (`ci/`). The learner's own
//! clone is `tinyquery/`, made and changed only by the git commands the learner types.
//! Commits made here are Maya's, with fixed dates, and never run hooks.
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Output, Stdio};
use std::time::Duration;

use include_dir::{include_dir, Dir, DirEntry};
use serde::{Deserialize, Serialize};

use crate::maintainer::{Review, ReviewInput, ReviewOutcome, Verdict};
use crate::procs::{self, Children, Ended};

static PROJECT: Dir<'_> = include_dir!("$CARGO_MANIFEST_DIR/course");

/// The folder every course activity is set up in.
pub const FOLDER: &str = "contribution-course";
pub const PR_NUMBER: u32 = 5;
/// The issue the learner can claim; #1 and #2 are not open to them.
pub const CLAIM_ISSUE: u32 = 3;
pub const YOU: &str = "you";
const STATE_VERSION: u32 = 1;
const PR_REF: &str = "refs/pull/5/head";
const MAYA_NAME: &str = "Maya Chen";
const MAYA_EMAIL: &str = "maya@tinyquery.invalid";
const DATE: &str = "2026-11-02T10:00:00+00:00";
/// The upstream history: message, date, and the files first added in it
/// (the first commit adds everything not listed later).
const HISTORY: [(&str, &str, &[&str]); 3] = [
    ("Initial version", "2026-11-02T10:00:00+00:00", &[]),
    (
        "Add top customers report",
        "2026-11-09T18:30:00+00:00",
        &["queries/top_customers.sql", "tests/test_report.py"],
    ),
    (
        "Add CONTRIBUTING and lint",
        "2026-11-16T19:15:00+00:00",
        &["CONTRIBUTING.md", "CHANGELOG.md", "tools/lint.py"],
    ),
];
const CHANGE_FILE: &str = "queries/top_customers.sql";
const CHANGE_TITLE: &str = "Round totals and sort ties by customer";
const CHANGE_DATE: &str = "2026-12-01T09:00:00+00:00";
const MERGE_DATE: &str = "2026-12-02T09:00:00+00:00";
pub const UPDATE_NOTE: &str = "While you were working I merged #4, which changes the same query. Please update your branch with upstream main and fix any conflicts, then ask me again.";
/// The note when Maya approved the first round: #4 still blocks the merge.
pub const APPROVED_UPDATE_NOTE: &str = "Your change looks good to me. While you were working I merged #4, which changes the same query, so I can't merge yours yet. Please update your branch with upstream main and fix the conflict, then ask me again.";
pub const CLONE_CHANGED: &str = "Your tinyquery folder changed while Maya was reviewing, so her review was not used. Leave tinyquery as it is while she reviews, then press Ask for review again.";
const CHECK_TIMEOUT: Duration = Duration::from_secs(120);
const OUTPUT_LINES: usize = 40;
const DIFF_LIMIT: usize = 20_000;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Comment {
    pub author: String,
    pub body: String,
}

/// An issue as shipped in course/issues.json.
#[derive(Debug, Clone, Deserialize)]
struct IssueSeed {
    number: u32,
    title: String,
    labels: Vec<String>,
    author: String,
    body: String,
    assigned: Option<String>,
    claimable: bool,
    comments: Vec<Comment>,
    reply: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct IssueState {
    pub number: u32,
    pub assigned_to_you: bool,
    pub comments: Vec<Comment>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PrState {
    Open,
    ChangesRequested,
    Merged,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum BranchStatus {
    UpToDate,
    Behind,
    Conflicts,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Check {
    pub name: String,
    pub ok: bool,
    /// The last lines of what it printed.
    pub output: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Round {
    /// The branch commit that was checked and reviewed.
    pub head: String,
    pub checks: Vec<Check>,
    pub status: BranchStatus,
    /// None when Maya did not review (failing checks or an old branch).
    pub review: Option<Review>,
    /// Maya's fixed messages.
    pub notes: Vec<String>,
    pub code_removed: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PullRequest {
    pub number: u32,
    pub branch: String,
    pub title: String,
    pub body: String,
    pub state: PrState,
    pub rounds: Vec<Round>,
    pub merged_commit: Option<String>,
}

/// `.hobbyhub/project.json`.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct State {
    pub version: u32,
    pub forked: bool,
    pub issues: Vec<IssueState>,
    pub upstream_change_landed: bool,
    pub pr: Option<PullRequest>,
}

#[derive(Debug, Clone, Serialize)]
pub struct IssueView {
    pub number: u32,
    pub title: String,
    pub labels: Vec<String>,
    pub author: String,
    pub body: String,
    /// "open" or "closed".
    pub state: String,
    pub assigned: Option<String>,
    pub comments: Vec<Comment>,
    pub can_claim: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct PrView {
    pub number: u32,
    pub branch: String,
    pub title: String,
    pub body: String,
    pub state: PrState,
    pub status: BranchStatus,
    pub rounds: Vec<Round>,
}

/// What the Project view shows.
#[derive(Debug, Clone, Serialize)]
pub struct CourseView {
    pub upstream_url: String,
    pub fork_url: Option<String>,
    pub readme: String,
    pub contributing: String,
    pub issues: Vec<IssueView>,
    pub fork_branches: Vec<String>,
    pub pr: Option<PrView>,
    pub events: Vec<String>,
}

fn hub(dir: &Path) -> PathBuf {
    dir.join(".hobbyhub")
}
fn upstream(dir: &Path) -> PathBuf {
    hub(dir).join("upstream.git")
}
fn fork_dir(dir: &Path) -> PathBuf {
    hub(dir).join("fork.git")
}
fn state_file(dir: &Path) -> PathBuf {
    hub(dir).join("project.json")
}
/// The checkout the checks run in and Claude reads.
pub fn ci_dir(dir: &Path) -> PathBuf {
    hub(dir).join("ci")
}

fn embedded(path: &str) -> Result<&'static str, String> {
    PROJECT
        .get_file(path)
        .and_then(|f| f.contents_utf8())
        .ok_or_else(|| format!("course file {path} is missing"))
}

fn seeds() -> Result<Vec<IssueSeed>, String> {
    serde_json::from_str(embedded("issues.json")?).map_err(|e| format!("issues.json: {e}"))
}

/// The project's files as (path in the repository, contents).
fn project_files() -> Result<Vec<(String, &'static [u8])>, String> {
    fn walk(dir: &'static Dir<'static>, out: &mut Vec<(String, &'static [u8])>) {
        for entry in dir.entries() {
            match entry {
                DirEntry::Dir(d) => walk(d, out),
                DirEntry::File(f) => {
                    let rel = f.path().strip_prefix("tinyquery").unwrap_or(f.path());
                    out.push((rel.to_string_lossy().into_owned(), f.contents()));
                }
            }
        }
    }
    let root = PROJECT
        .get_dir("tinyquery")
        .ok_or("course project is missing")?;
    let mut out = Vec::new();
    walk(root, &mut out);
    out.sort();
    Ok(out)
}

fn git_command(cwd: &Path, path: &str, date: &str) -> Command {
    let mut cmd = Command::new("git");
    cmd.current_dir(cwd)
        .args([
            "-c",
            "core.hooksPath=/dev/null",
            "-c",
            "commit.gpgsign=false",
        ])
        .env("PATH", path)
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GIT_AUTHOR_NAME", MAYA_NAME)
        .env("GIT_AUTHOR_EMAIL", MAYA_EMAIL)
        .env("GIT_AUTHOR_DATE", date)
        .env("GIT_COMMITTER_NAME", MAYA_NAME)
        .env("GIT_COMMITTER_EMAIL", MAYA_EMAIL)
        .env("GIT_COMMITTER_DATE", date)
        .stdin(Stdio::null());
    for key in ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE"] {
        cmd.env_remove(key);
    }
    cmd
}

fn git_output_at(cwd: &Path, path: &str, date: &str, args: &[&str]) -> Result<Output, String> {
    git_command(cwd, path, date)
        .args(args)
        .output()
        .map_err(|e| format!("could not start git: {e}"))
}

fn git_at(cwd: &Path, path: &str, date: &str, args: &[&str]) -> Result<String, String> {
    let out = git_output_at(cwd, path, date, args)?;
    if !out.status.success() {
        return Err(format!(
            "git {} failed: {}",
            args.join(" "),
            String::from_utf8_lossy(&out.stderr).trim()
        ));
    }
    Ok(String::from_utf8_lossy(&out.stdout).trim_end().to_string())
}

fn git(cwd: &Path, path: &str, args: &[&str]) -> Result<String, String> {
    git_at(cwd, path, DATE, args)
}

fn remove(dir: &Path) -> Result<(), String> {
    if fs::symlink_metadata(dir).is_ok() {
        fs::remove_dir_all(dir).map_err(|e| format!("{}: {e}", dir.display()))?;
    }
    Ok(())
}

fn write_file(root: &Path, rel: &str, contents: &[u8]) -> Result<(), String> {
    let dest = root.join(rel);
    if let Some(parent) = dest.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("{}: {e}", parent.display()))?;
    }
    fs::write(&dest, contents).map_err(|e| format!("{}: {e}", dest.display()))
}

pub fn load_state(dir: &Path) -> Result<State, String> {
    let file = state_file(dir);
    let text = fs::read_to_string(&file).map_err(|e| format!("{}: {e}", file.display()))?;
    serde_json::from_str(&text).map_err(|e| format!("{}: {e}", file.display()))
}

fn save_state(dir: &Path, state: &State) -> Result<(), String> {
    let file = state_file(dir);
    let tmp = file.with_extension("json.tmp");
    let text = serde_json::to_string_pretty(state).map_err(|e| e.to_string())?;
    fs::write(&tmp, text).map_err(|e| format!("{}: {e}", tmp.display()))?;
    fs::rename(&tmp, &file).map_err(|e| format!("{}: {e}", file.display()))
}

/// Build the upstream repository with its three commits and write
/// project.json, unless that was done before. A half-built upstream (no
/// project.json yet) is built again.
pub fn ensure_upstream(dir: &Path, path: &str) -> Result<(), String> {
    if state_file(dir).is_file() && upstream(dir).is_dir() {
        return Ok(());
    }
    let hub = hub(dir);
    fs::create_dir_all(&hub).map_err(|e| format!("{}: {e}", hub.display()))?;
    let build = hub.join("build");
    remove(&build)?;
    remove(&upstream(dir))?;
    fs::create_dir_all(&build).map_err(|e| format!("{}: {e}", build.display()))?;
    git(&build, path, &["init", "-q", "-b", "main"])?;
    let files = project_files()?;
    let later: Vec<&str> = HISTORY
        .iter()
        .flat_map(|(_, _, f)| f.iter().copied())
        .collect();
    for (i, (message, date, added)) in HISTORY.iter().enumerate() {
        for (rel, contents) in &files {
            let first = i == 0 && !later.contains(&rel.as_str());
            if first || added.contains(&rel.as_str()) {
                write_file(&build, rel, contents)?;
            }
        }
        git(&build, path, &["add", "-A"])?;
        git_at(&build, path, date, &["commit", "-q", "-m", message])?;
    }
    git(
        &hub,
        path,
        &["init", "-q", "--bare", "-b", "main", "upstream.git"],
    )?;
    git(&build, path, &["push", "-q", "../upstream.git", "main"])?;
    remove(&build)?;
    let issues = seeds()?
        .into_iter()
        .map(|s| IssueState {
            number: s.number,
            assigned_to_you: false,
            comments: s.comments,
        })
        .collect();
    save_state(
        dir,
        &State {
            version: STATE_VERSION,
            forked: false,
            issues,
            upstream_change_landed: false,
            pr: None,
        },
    )
}

/// Press Fork: a bare copy of upstream becomes the learner's fork.
pub fn fork(dir: &Path, path: &str) -> Result<(), String> {
    ensure_upstream(dir, path)?;
    let mut state = load_state(dir)?;
    if !fork_dir(dir).is_dir() {
        git(
            &hub(dir),
            path,
            &["clone", "-q", "--bare", "upstream.git", "fork.git"],
        )?;
    }
    if !state.forked {
        state.forked = true;
        save_state(dir, &state)?;
    }
    Ok(())
}

/// The learner's comment on an issue, and the scripted answer. Commenting on #3 gets
/// it assigned to them; the answer comes only the first time.
pub fn comment(dir: &Path, issue: u32, text: &str) -> Result<(), String> {
    let text = text.trim();
    if text.is_empty() {
        return Err("Write a comment first.".into());
    }
    let seed = seeds()?
        .into_iter()
        .find(|s| s.number == issue)
        .ok_or_else(|| format!("There is no issue #{issue}."))?;
    let mut state = load_state(dir)?;
    let entry = state
        .issues
        .iter_mut()
        .find(|i| i.number == issue)
        .ok_or_else(|| format!("There is no issue #{issue}."))?;
    entry.comments.push(Comment {
        author: YOU.into(),
        body: text.to_string(),
    });
    if !(seed.claimable && entry.assigned_to_you) {
        entry.comments.push(Comment {
            author: "maya-chen".into(),
            body: seed.reply.clone(),
        });
    }
    if seed.claimable {
        entry.assigned_to_you = true;
    }
    save_state(dir, &state)
}

fn check_branch_name(dir: &Path, path: &str, branch: &str) -> Result<(), String> {
    let ok = !branch.is_empty()
        && !branch.starts_with('-')
        && git(dir, path, &["check-ref-format", "--branch", branch]).is_ok();
    if ok {
        Ok(())
    } else {
        Err(format!("{branch:?} is not a branch name"))
    }
}

fn template_body() -> &'static str {
    crate::setup::TEMPLATES
        .get_file("contribution-course/PULL_REQUEST.md")
        .and_then(|f| f.contents_utf8())
        .unwrap_or_default()
}

fn words(s: &str) -> Vec<&str> {
    s.split_whitespace().collect()
}

fn check_body(body: &str) -> Result<(), String> {
    if body.trim().is_empty() {
        return Err("Write the description in PULL_REQUEST.md first.".into());
    }
    if words(body) == words(template_body()) {
        return Err("PULL_REQUEST.md is still the empty template. Write the description under each heading first.".into());
    }
    Ok(())
}

/// Copy the fork branch into upstream as refs/pull/5/head, as GitHub does.
fn sync_ref(dir: &Path, path: &str, branch: &str) -> Result<(), String> {
    let spec = format!("+refs/heads/{branch}:{PR_REF}");
    git(&upstream(dir), path, &["fetch", "-q", "../fork.git", &spec])
        .map(|_| ())
        .map_err(|_| format!("Your fork has no branch {branch}. Push it with git push first."))
}

fn status_now(dir: &Path, path: &str) -> Result<BranchStatus, String> {
    let up = upstream(dir);
    let ancestor = git_output_at(
        &up,
        path,
        DATE,
        &["merge-base", "--is-ancestor", "main", PR_REF],
    )?;
    if ancestor.status.success() {
        return Ok(BranchStatus::UpToDate);
    }
    let merge = git_output_at(
        &up,
        path,
        DATE,
        &["merge-tree", "--write-tree", "main", PR_REF],
    )?;
    match merge.status.code() {
        Some(0) => Ok(BranchStatus::Behind),
        Some(1) => Ok(BranchStatus::Conflicts),
        _ => Err(format!(
            "git merge-tree failed: {}",
            String::from_utf8_lossy(&merge.stderr).trim()
        )),
    }
}

/// Fetch the pull request's branch and compare it with upstream main.
pub fn branch_status(dir: &Path, path: &str) -> Result<BranchStatus, String> {
    let state = load_state(dir)?;
    let pr = state.pr.ok_or("Open a pull request first.")?;
    sync_ref(dir, path, &pr.branch)?;
    status_now(dir, path)
}

/// Open the pull request from `branch` of the learner's fork into upstream main.
pub fn open_pr(
    dir: &Path,
    path: &str,
    branch: &str,
    title: &str,
    body: &str,
) -> Result<(), String> {
    let mut state = load_state(dir)?;
    if state.pr.is_some() {
        return Err("Your pull request is already open.".into());
    }
    if !state.forked {
        return Err("Fork tinyquery first.".into());
    }
    let branch = branch.trim();
    let title = title.trim();
    check_branch_name(dir, path, branch)?;
    if title.is_empty() {
        return Err("Give the pull request a title.".into());
    }
    check_body(body)?;
    let fork = fork_dir(dir);
    let local = format!("refs/heads/{branch}");
    git(&fork, path, &["rev-parse", "--verify", "-q", &local])
        .map_err(|_| format!("Your fork has no branch {branch}. Push it with git push first."))?;
    sync_ref(dir, path, branch)?;
    let range = format!("main..{PR_REF}");
    let ahead: u32 = git(&upstream(dir), path, &["rev-list", "--count", &range])?
        .trim()
        .parse()
        .unwrap_or(0);
    if ahead == 0 {
        return Err(format!(
            "{branch} has no commits that are not on main. Commit your change and push it first."
        ));
    }
    state.pr = Some(PullRequest {
        number: PR_NUMBER,
        branch: branch.to_string(),
        title: title.to_string(),
        body: body.trim().to_string(),
        state: PrState::Open,
        rounds: Vec::new(),
        merged_commit: None,
    });
    save_state(dir, &state)
}

/// Replace the description, as editing it on GitHub would.
pub fn update_body(dir: &Path, body: &str) -> Result<(), String> {
    let mut state = load_state(dir)?;
    let Some(pr) = state.pr.as_mut() else {
        return Err("Open a pull request first.".into());
    };
    if pr.state == PrState::Merged || pr.body == body.trim() {
        return Ok(());
    }
    check_body(body)?;
    pr.body = body.trim().to_string();
    save_state(dir, &state)
}

/// Run one check in `cwd`, killed after two minutes. Stdout and stderr go
/// to one pipe, so the output keeps its order.
fn run_check(
    name: &str,
    argv: &[&str],
    cwd: &Path,
    path: &str,
    children: &Children,
) -> Result<Check, String> {
    let (mut reader, writer) = std::io::pipe().map_err(|e| e.to_string())?;
    let child = {
        let mut cmd = Command::new(argv[0]);
        cmd.args(&argv[1..])
            .current_dir(cwd)
            .env("PATH", path)
            .env("PYTHONDONTWRITEBYTECODE", "1")
            .stdin(Stdio::null())
            .stdout(writer.try_clone().map_err(|e| e.to_string())?)
            .stderr(writer);
        procs::own_group(&mut cmd)
            .spawn()
            .map_err(|e| format!("could not start {}: {e}", argv[0]))?
    };
    let key = children.insert(None, child)?;
    let collector = std::thread::spawn(move || {
        let mut buf = Vec::new();
        let _ = reader.read_to_end(&mut buf);
        buf
    });
    let ended = children.wait(&key, Some(CHECK_TIMEOUT))?;
    let bytes = collector.join().unwrap_or_default();
    let text = String::from_utf8_lossy(&bytes);
    let lines: Vec<&str> = text.trim_end().lines().collect();
    let mut output = lines[lines.len().saturating_sub(OUTPUT_LINES)..].join("\n");
    let ok = match ended {
        Ended::Exited(status) => status.success(),
        Ended::TimedOut => {
            output.push_str(&format!(
                "\nStopped after {} seconds.",
                CHECK_TIMEOUT.as_secs()
            ));
            false
        }
        Ended::Stopped => return Err("stopped".into()),
    };
    Ok(Check {
        name: name.to_string(),
        ok,
        output,
    })
}

/// A fresh clone of the branch from the learner's fork, then the tests and the lint.
pub fn run_checks(
    dir: &Path,
    path: &str,
    children: &Children,
    branch: &str,
) -> Result<Vec<Check>, String> {
    let ci = ci_dir(dir);
    remove(&ci)?;
    git(
        &hub(dir),
        path,
        &["clone", "-q", "--branch", branch, "fork.git", "ci"],
    )?;
    Ok(vec![
        run_check("Tests", &["python3", "-m", "unittest"], &ci, path, children)?,
        run_check("Lint", &["python3", "tools/lint.py"], &ci, path, children)?,
    ])
}

/// Maya merges #4, which changes the same query as the learner's fix.
fn land_upstream_change(dir: &Path, path: &str) -> Result<(), String> {
    let hub = hub(dir);
    let build = hub.join("build-4");
    remove(&build)?;
    git(&hub, path, &["clone", "-q", "upstream.git", "build-4"])?;
    write_file(
        &build,
        CHANGE_FILE,
        embedded("upstream-change/top_customers.sql")?.as_bytes(),
    )?;
    git(&build, path, &["add", CHANGE_FILE])?;
    let message = format!("{CHANGE_TITLE} (#4)");
    git_at(&build, path, CHANGE_DATE, &["commit", "-q", "-m", &message])?;
    git(&build, path, &["push", "-q", "origin", "main"])?;
    remove(&build)
}

/// The merge button: a merge commit of main and the branch, made without a
/// checkout. Returns the new main.
fn merge_pr(dir: &Path, path: &str, branch: &str) -> Result<String, String> {
    let up = upstream(dir);
    let tree = git(&up, path, &["merge-tree", "--write-tree", "main", PR_REF])?;
    let tree = tree.lines().next().unwrap_or_default().to_string();
    let old = git(&up, path, &["rev-parse", "main"])?;
    let message = format!("Merge pull request #{PR_NUMBER} from {YOU}/{branch}");
    let new = git_at(
        &up,
        path,
        MERGE_DATE,
        &[
            "commit-tree",
            &tree,
            "-p",
            "main",
            "-p",
            PR_REF,
            "-m",
            &message,
        ],
    )?;
    git(&up, path, &["update-ref", "refs/heads/main", &new, &old])?;
    Ok(new)
}

fn cut(text: &str, limit: usize) -> String {
    match text.char_indices().nth(limit) {
        Some((i, _)) => format!("{}\n[diff cut at {limit} characters]", &text[..i]),
        None => text.to_string(),
    }
}

fn checks_summary(checks: &[Check]) -> String {
    checks
        .iter()
        .map(|c| {
            if c.ok {
                format!("{}: passed", c.name)
            } else {
                format!("{}: failed\n{}", c.name, c.output)
            }
        })
        .collect::<Vec<_>>()
        .join("\n")
}

fn earlier_comments(pr: &PullRequest) -> Vec<String> {
    let mut out = Vec::new();
    for round in &pr.rounds {
        if let Some(review) = &round.review {
            if !review.summary.is_empty() {
                out.push(review.summary.clone());
            }
            for c in &review.comments {
                let place = match c.line {
                    Some(line) => format!("{}:{line}", c.file),
                    None => c.file.clone(),
                };
                out.push(if place.is_empty() {
                    c.body.clone()
                } else {
                    format!("{place}: {}", c.body)
                });
            }
        }
        out.extend(round.notes.iter().cloned());
    }
    out
}

/// Why Maya will not review yet, and what to do.
fn blocked_note(checks: &[Check], status: BranchStatus) -> String {
    let mut parts = Vec::new();
    let failed: Vec<&str> = checks
        .iter()
        .filter(|c| !c.ok)
        .map(|c| c.name.as_str())
        .collect();
    if !failed.is_empty() {
        parts.push(format!(
            "The {} check failed. Run it on your computer, fix what it reports and push again.",
            failed.join(" and ")
        ));
    }
    match status {
        BranchStatus::Conflicts => parts.push(
            "Your branch has conflicts with main. Merge upstream main into it, fix the conflicts and push."
                .to_string(),
        ),
        BranchStatus::Behind => parts.push(
            "Your branch is behind main. Merge upstream main into it and push.".to_string(),
        ),
        BranchStatus::UpToDate => {}
    }
    parts.push("Ask me again when that's done.".to_string());
    parts.join(" ")
}

/// HEAD and `git status --porcelain` of the learner's clone, or None before they clone.
fn clone_snapshot(dir: &Path, path: &str) -> Option<(String, String)> {
    let clone = dir.join("tinyquery");
    if !clone.join(".git").exists() {
        return None;
    }
    let head = git(&clone, path, &["rev-parse", "HEAD"]).unwrap_or_default();
    let status = git(&clone, path, &["status", "--porcelain"]).unwrap_or_default();
    Some((head, status))
}

/// One review round: fetch the branch, run the checks, then let Maya
/// review. The first round always gets a review and then lands #4, so the
/// branch must be updated. Later rounds reach Maya only with passing checks
/// and a branch that contains main, and her approval merges. A reviewer
/// error changes nothing, and neither does a round during which the learner's clone
/// changed: Maya reads only the CI checkout, so a change there is not hers
/// to make.
pub fn review_round(
    dir: &Path,
    path: &str,
    children: &Children,
    reviewer: &dyn Fn(&ReviewInput, &Path) -> Result<ReviewOutcome, String>,
) -> Result<CourseView, String> {
    let mut state = load_state(dir)?;
    let mut pr = state.pr.clone().ok_or("Open a pull request first.")?;
    if pr.state == PrState::Merged {
        return Err("Your pull request is already merged.".into());
    }
    sync_ref(dir, path, &pr.branch)?;
    let status = status_now(dir, path)?;
    let up = upstream(dir);
    let head = git(&up, path, &["rev-parse", PR_REF])?;
    let checks = run_checks(dir, path, children, &pr.branch)?;
    let number = pr.rounds.len() + 1;
    let mut round = Round {
        head,
        checks,
        status,
        review: None,
        notes: Vec::new(),
        code_removed: false,
    };
    let checks_ok = round.checks.iter().all(|c| c.ok);
    if number == 1 || (checks_ok && status == BranchStatus::UpToDate) {
        let seed = seeds()?
            .into_iter()
            .find(|s| s.number == CLAIM_ISSUE)
            .ok_or("issue #3 is missing")?;
        let range = format!("main...{PR_REF}");
        let input = ReviewInput {
            round: number,
            issue_title: seed.title,
            issue_body: seed.body,
            contributing: git(&up, path, &["show", "main:CONTRIBUTING.md"])?,
            pr_title: pr.title.clone(),
            pr_body: pr.body.clone(),
            diff: cut(&git(&up, path, &["diff", &range])?, DIFF_LIMIT),
            checks_summary: checks_summary(&round.checks),
            earlier_comments: earlier_comments(&pr),
        };
        let before = clone_snapshot(dir, path);
        let outcome = reviewer(&input, &ci_dir(dir))?;
        if clone_snapshot(dir, path) != before {
            return Err(CLONE_CHANGED.into());
        }
        let verdict = outcome.review.verdict;
        round.code_removed = outcome.code_removed;
        round.review = Some(outcome.review);
        if number == 1 {
            if !state.upstream_change_landed {
                land_upstream_change(dir, path)?;
                state.upstream_change_landed = true;
                round.notes.push(
                    if verdict == Verdict::Approve {
                        APPROVED_UPDATE_NOTE
                    } else {
                        UPDATE_NOTE
                    }
                    .to_string(),
                );
            }
            pr.state = PrState::ChangesRequested;
        } else if verdict == Verdict::Approve {
            pr.merged_commit = Some(merge_pr(dir, path, &pr.branch)?);
            pr.state = PrState::Merged;
        } else {
            pr.state = PrState::ChangesRequested;
        }
    } else {
        round.notes.push(blocked_note(&round.checks, status));
        pr.state = PrState::ChangesRequested;
    }
    pr.rounds.push(round);
    state.pr = Some(pr);
    save_state(dir, &state)?;
    view(dir, path)
}

/// Everything the Project view shows. Upstream must exist.
pub fn view(dir: &Path, path: &str) -> Result<CourseView, String> {
    let state = load_state(dir)?;
    let up = upstream(dir);
    let fork = fork_dir(dir);
    let merged = state
        .pr
        .as_ref()
        .is_some_and(|p| p.state == PrState::Merged);
    let issues = seeds()?
        .into_iter()
        .map(|seed| {
            let saved = state.issues.iter().find(|i| i.number == seed.number);
            let mine = saved.is_some_and(|i| i.assigned_to_you);
            let closed = merged && seed.number == CLAIM_ISSUE;
            IssueView {
                number: seed.number,
                title: seed.title,
                labels: seed.labels,
                author: seed.author,
                body: seed.body,
                state: if closed { "closed" } else { "open" }.into(),
                assigned: if mine {
                    Some(YOU.into())
                } else {
                    seed.assigned
                },
                comments: saved.map(|i| i.comments.clone()).unwrap_or(seed.comments),
                can_claim: seed.claimable && !mine && !closed,
            }
        })
        .collect();
    let fork_branches = if state.forked {
        git(
            &fork,
            path,
            &["for-each-ref", "--format=%(refname:short)", "refs/heads"],
        )?
        .lines()
        .map(str::to_string)
        .collect()
    } else {
        Vec::new()
    };
    let pr = match &state.pr {
        None => None,
        Some(pr) => {
            let status = if pr.state == PrState::Merged {
                BranchStatus::UpToDate
            } else {
                // A deleted fork branch keeps the last known status.
                sync_ref(dir, path, &pr.branch)
                    .and_then(|_| status_now(dir, path))
                    .unwrap_or_else(|_| {
                        pr.rounds
                            .last()
                            .map(|r| r.status)
                            .unwrap_or(BranchStatus::Behind)
                    })
            };
            Some(PrView {
                number: pr.number,
                branch: pr.branch.clone(),
                title: pr.title.clone(),
                body: pr.body.clone(),
                state: pr.state,
                status,
                rounds: pr.rounds.clone(),
            })
        }
    };
    let mut events = Vec::new();
    if state.upstream_change_landed {
        events.push(format!("Maya merged #4: {CHANGE_TITLE}"));
    }
    if let Some(p) = state.pr.as_ref().filter(|p| p.state == PrState::Merged) {
        events.push(format!("Maya merged #{}: {}", p.number, p.title));
    }
    Ok(CourseView {
        upstream_url: up.display().to_string(),
        fork_url: state.forked.then(|| fork.display().to_string()),
        readme: git(&up, path, &["show", "main:README.md"])?,
        contributing: git(&up, path, &["show", "main:CONTRIBUTING.md"])?,
        issues,
        fork_branches,
        pr,
        events,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::ffi::OsStr;

    fn run_in(cwd: &Path, path: &str, program: &str, args: &[impl AsRef<OsStr>]) -> Output {
        Command::new(program)
            .args(args)
            .current_dir(cwd)
            .env("PATH", path)
            .env("PYTHONDONTWRITEBYTECODE", "1")
            .stdin(Stdio::null())
            .output()
            .unwrap_or_else(|e| panic!("could not start {program}: {e}"))
    }

    fn test_path() -> String {
        std::env::var("PATH").unwrap_or_default()
    }

    /// A clone of upstream main in `<tmp>/<name>`, committing as Maya.
    fn clone_upstream(dir: &Path, name: &str) -> PathBuf {
        git(
            dir,
            &test_path(),
            &["clone", "-q", ".hobbyhub/upstream.git", name],
        )
        .unwrap();
        dir.join(name)
    }

    fn passes(cwd: &Path) -> (bool, String) {
        let path = test_path();
        let mut log = String::new();
        let mut ok = true;
        for args in [&["-m", "unittest"][..], &["tools/lint.py"][..]] {
            let out = run_in(cwd, &path, "python3", args);
            ok &= out.status.success();
            log.push_str(&String::from_utf8_lossy(&out.stdout));
            log.push_str(&String::from_utf8_lossy(&out.stderr));
        }
        (ok, log)
    }

    const FIXED: &str = "SELECT customer, SUM(amount) AS total\nFROM sales\nGROUP BY customer\nORDER BY total DESC\nLIMIT :n;\n";
    const RESOLVED: &str = "SELECT customer, ROUND(SUM(amount), 2) AS total\nFROM sales\nGROUP BY customer\nORDER BY total DESC, customer ASC\nLIMIT :n;\n";
    const COUNT_TEST: &str = "\n\nclass TopCountTest(unittest.TestCase):\n    def test_returns_n_rows(self):\n        rows = queries.top_customers(load_csv(DATA), 3)\n        self.assertEqual(len(rows), 3)\n";

    fn add_count_test(repo: &Path) {
        let file = repo.join("tests/test_report.py");
        let text = fs::read_to_string(&file).unwrap();
        let (body, tail) = text.split_once("\n\nif __name__").unwrap();
        fs::write(&file, format!("{body}{COUNT_TEST}\n\nif __name__{tail}")).unwrap();
    }

    #[test]
    fn ensure_upstream_is_idempotent_with_three_commits() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path();
        let path = test_path();
        ensure_upstream(dir, &path).unwrap();
        let up = upstream(dir);
        let head = git(&up, &path, &["rev-parse", "main"]).unwrap();
        ensure_upstream(dir, &path).unwrap();
        assert_eq!(git(&up, &path, &["rev-parse", "main"]).unwrap(), head);
        let log = git(&up, &path, &["log", "--format=%s|%an", "main"]).unwrap();
        assert_eq!(
            log,
            "Add CONTRIBUTING and lint|Maya Chen\nAdd top customers report|Maya Chen\nInitial version|Maya Chen"
        );
        assert!(!hub(dir).join("build").exists());
        let state = load_state(dir).unwrap();
        assert!(!state.forked && state.pr.is_none() && !state.upstream_change_landed);
        assert_eq!(state.issues.len(), 3);
    }

    #[test]
    fn the_project_passes_and_the_reference_fix_conflicts_with_4() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path();
        let path = test_path();
        ensure_upstream(dir, &path).unwrap();
        let repo = clone_upstream(dir, "head");
        let (ok, log) = passes(&repo);
        assert!(ok, "{log}");
        assert!(log.contains("lint: OK"), "{log}");
        // The bug: top 3 prints 4 rows.
        let out = run_in(
            &repo,
            &path,
            "python3",
            &["-m", "tinyquery", "top", "data/sales.csv", "3"],
        );
        assert_eq!(String::from_utf8_lossy(&out.stdout).lines().count(), 4);
        // The new count test fails before the fix and passes after it.
        add_count_test(&repo);
        assert!(!passes(&repo).0);
        fs::write(repo.join(CHANGE_FILE), FIXED).unwrap();
        let (ok, log) = passes(&repo);
        assert!(ok, "{log}");
        git(&repo, &path, &["commit", "-qam", "Fix the top limit"]).unwrap();
        // #4 touches the line next to the fix, so the two conflict.
        land_upstream_change(dir, &path).unwrap();
        git(&repo, &path, &["fetch", "-q", "origin"]).unwrap();
        let merge = git_output_at(
            &repo,
            &path,
            DATE,
            &["merge-tree", "--write-tree", "HEAD", "origin/main"],
        )
        .unwrap();
        assert_eq!(merge.status.code(), Some(1));
        let main = clone_upstream(dir, "main-after-4");
        assert_eq!(
            fs::read_to_string(main.join(CHANGE_FILE)).unwrap(),
            embedded("upstream-change/top_customers.sql").unwrap()
        );
        assert!(passes(&main).0);
        // The resolution keeps both changes and passes.
        fs::write(repo.join(CHANGE_FILE), RESOLVED).unwrap();
        let (ok, log) = passes(&repo);
        assert!(ok, "{log}");
    }

    #[test]
    fn claiming_3_assigns_it_and_other_issues_do_not() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path();
        let path = test_path();
        ensure_upstream(dir, &path).unwrap();
        assert!(comment(dir, 3, "  ").is_err());
        assert!(comment(dir, 9, "hi").is_err());
        comment(dir, 1, "Can I do this?").unwrap();
        let v = view(dir, &path).unwrap();
        let one = &v.issues[0];
        assert_eq!(one.assigned, None);
        assert!(!one.can_claim);
        assert_eq!(one.comments.len(), 3);
        assert_eq!(one.comments[1].author, YOU);
        assert_eq!(v.issues[1].assigned.as_deref(), Some("sam-k"));
        assert!(v.issues[2].can_claim);
        comment(dir, 3, "Can I work on this?").unwrap();
        let v = view(dir, &path).unwrap();
        let three = &v.issues[2];
        assert_eq!(three.assigned.as_deref(), Some(YOU));
        assert!(!three.can_claim);
        assert_eq!(three.comments.len(), 2);
        assert!(three.comments[1].body.contains("it's yours"));
        comment(dir, 3, "Thanks!").unwrap();
        assert_eq!(view(dir, &path).unwrap().issues[2].comments.len(), 3);
    }

    #[test]
    fn notes_and_limits() {
        let failing = [Check {
            name: "Lint".into(),
            ok: false,
            output: "x".into(),
        }];
        let note = blocked_note(&failing, BranchStatus::Conflicts);
        assert!(note.contains("The Lint check failed"), "{note}");
        assert!(note.contains("conflicts with main"), "{note}");
        assert!(blocked_note(&[], BranchStatus::Behind).contains("behind main"));
        assert_eq!(cut("abc", 5), "abc");
        assert!(cut(&"é".repeat(30), 20).starts_with(&"é".repeat(20)));
        assert!(check_body(template_body()).is_err());
        assert!(check_body("  ").is_err());
        assert!(check_body("Fixes #3").is_ok());
    }
}
