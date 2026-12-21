//! The contribution course with the real Claude Code as Maya. Opt-in:
//! `cargo test --manifest-path src-tauri/Cargo.toml --test course_live -- --ignored --test-threads=1 --nocapture`
//! The first push is a bare fix (no test, no changelog, a thin description)
//! and must get changes requested; after the conflict is resolved and the
//! review answered, it must be approved and merged. No review may contain
//! code, and Claude must leave the checkout it reads and the user's AI tool
//! configuration unchanged. A second test
//! follows the guide: a complete first push, which may be approved, still
//! has to be updated for #4 and is merged after the conflict is resolved.
use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Command, Output};

use hobby_hub_lib::claude::{AiChildren, AiEvent};
use hobby_hub_lib::course::{self, BranchStatus, PrState};
use hobby_hub_lib::env_path;
use hobby_hub_lib::maintainer::{self, contains_code, ReviewInput, ReviewOutcome, Verdict};
use hobby_hub_lib::setup;

const BRANCH: &str = "fix-top-customers";
const QUERY: &str = "queries/top_customers.sql";
const FIXED: &str = "SELECT customer, SUM(amount) AS total\nFROM sales\nGROUP BY customer\nORDER BY total DESC\nLIMIT :n;\n";
const RESOLVED: &str = "SELECT customer, ROUND(SUM(amount), 2) AS total\nFROM sales\nGROUP BY customer\nORDER BY total DESC, customer ASC\nLIMIT :n;\n";
const COUNT_TEST: &str = "\n\nclass TopCountTest(unittest.TestCase):\n    def test_returns_exactly_n_rows(self):\n        rows = queries.top_customers(load_csv(DATA), 3)\n        self.assertEqual(len(rows), 3)\n";
const THIN_BODY: &str = "Fixed the top query.\n";
const GUIDED_BODY: &str = "## What this changes\n\n`top` now prints exactly n customers. The LIMIT in queries/top_customers.sql asked for n + 1 rows; it now asks for n.\n\n## Why\n\n`top data/sales.csv 3` printed 4 customers.\n\n## How I tested\n\nAdded TopCountTest in tests/test_report.py, which asks for 3 customers and checks that exactly 3 come back. It failed before the fix and passes after it. `python3 -m unittest` and `python3 tools/lint.py` both pass.\n\nFixes #3\n";
const FULL_BODY: &str = "## What this changes\n\n`top` now prints exactly n customers. The LIMIT in queries/top_customers.sql asked for n + 1 rows; it now asks for n.\n\n## Why\n\n`top data/sales.csv 3` printed 4 customers (issue #3).\n\n## How I tested\n\nAdded TopCountTest in tests/test_report.py, which asks for 3 customers and checks that exactly 3 come back. It failed before the fix and passes after it. `python3 -m unittest` and `python3 tools/lint.py` both pass. I also merged the latest main (#4) and kept its rounding and tie order.\n\nFixes #3\n";

#[path = "support/claude_config.rs"]
mod claude_config;

/// Maya's review, asserting she changed no file in the checkout she read.
fn read_only_review(
    input: &ReviewInput,
    cwd: &Path,
    children: &AiChildren,
    on_event: &(dyn Fn(AiEvent) + Sync),
) -> Result<ReviewOutcome, String> {
    let before = claude_config::folder(cwd);
    let outcome = maintainer::review(
        input,
        &claude_config::live_learner(),
        cwd,
        &claude_config::live_env(),
        children,
        None,
        on_event,
    )?;
    claude_config::assert_same(&before, &claude_config::folder(cwd), "the checkout");
    print_outcome(input.round, &outcome);
    Ok(outcome)
}

struct Learner {
    _tmp: tempfile::TempDir,
    home: PathBuf,
    dir: PathBuf,
}

impl Learner {
    fn new() -> Learner {
        let tmp = tempfile::tempdir().unwrap();
        let home = tmp.path().canonicalize().unwrap();
        fs::write(
            home.join("gitconfig"),
            "[user]\n\tname = Test Learner\n\temail = test@example.invalid\n",
        )
        .unwrap();
        let dir = home.join(course::FOLDER);
        setup::scaffold("contribution-course", &dir).unwrap();
        Learner {
            _tmp: tmp,
            home,
            dir,
        }
    }

    fn repo(&self) -> PathBuf {
        self.dir.join("tinyquery")
    }

    /// The learner's git, with a temp global config; HOME stays real for claude.
    fn run(&self, cwd: &Path, program: &str, args: &[&str]) -> Output {
        let mut cmd = Command::new(program);
        cmd.args(args)
            .current_dir(cwd)
            .env("GIT_CONFIG_GLOBAL", self.home.join("gitconfig"))
            .env("GIT_CONFIG_NOSYSTEM", "1")
            .env("GIT_EDITOR", "false")
            .env("GIT_PAGER", "cat")
            .env("PYTHONDONTWRITEBYTECODE", "1");
        cmd.output().unwrap()
    }

    fn git(&self, args: &[&str]) -> String {
        let out = self.run(&self.repo(), "git", args);
        assert!(
            out.status.success(),
            "git {args:?} failed:\n{}{}",
            String::from_utf8_lossy(&out.stdout),
            String::from_utf8_lossy(&out.stderr)
        );
        String::from_utf8_lossy(&out.stdout).into_owned()
    }

    fn write(&self, rel: &str, text: &str) {
        fs::write(self.repo().join(rel), text).unwrap();
    }

    fn read(&self, rel: &str) -> String {
        fs::read_to_string(self.repo().join(rel)).unwrap()
    }
}

impl Learner {
    /// Course-01 and course-02: fork, clone, upstream remote, claim #3, branch.
    fn start(&self, path: &str) {
        let dir = self.dir.as_path();
        course::ensure_upstream(dir, path).unwrap();
        course::fork(dir, path).unwrap();
        let fork_url = format!("{}/.hobbyhub/fork.git", dir.display());
        let out = self.run(dir, "git", &["clone", "-q", &fork_url, "tinyquery"]);
        assert!(out.status.success());
        let upstream_url = format!("{}/../.hobbyhub/upstream.git", self.repo().display());
        self.git(&["remote", "add", "upstream", &upstream_url]);
        course::comment(dir, 3, "I can reproduce this. Can I work on it?").unwrap();
        self.git(&["switch", "-q", "-c", BRANCH]);
    }

    fn add_test_and_changelog(&self) {
        let tests = self.read("tests/test_report.py");
        let (body, tail) = tests.split_once("\n\nif __name__").unwrap();
        self.write(
            "tests/test_report.py",
            &format!("{body}{COUNT_TEST}\n\nif __name__{tail}"),
        );
        let changelog = self.read("CHANGELOG.md").replace(
            "## Unreleased\n",
            "## Unreleased\n\n- `top` prints exactly n customers instead of n + 1 (#3).\n",
        );
        self.write("CHANGELOG.md", &changelog);
    }

    /// Course-05 steps 1-3: merge upstream main and keep both changes.
    fn resolve_4(&self) {
        self.git(&["fetch", "-q", "upstream"]);
        assert!(!self
            .run(&self.repo(), "git", &["merge", "upstream/main"])
            .status
            .success());
        self.write(QUERY, RESOLVED);
        self.git(&["add", QUERY]);
        self.git(&["commit", "-q", "--no-edit"]);
    }
}

fn assert_no_code(pr: &course::PrView) {
    for round in &pr.rounds {
        if let Some(r) = &round.review {
            assert!(!contains_code(&r.summary), "{}", r.summary);
            for c in &r.comments {
                assert!(!contains_code(&c.body), "{}", c.body);
            }
        }
    }
}

fn print_outcome(round: usize, outcome: &ReviewOutcome) {
    println!(
        "--- round {round}: attempts {}, code_removed {} ---\n{}",
        outcome.attempts,
        outcome.code_removed,
        serde_json::to_string_pretty(&outcome.review).unwrap()
    );
}

#[test]
#[ignore = "runs the real claude"]
fn maya_requests_changes_then_merges() {
    let config = claude_config::config();
    let me = Learner::new();
    let dir = me.dir.as_path();
    let path = env_path::resolved_path();
    let children = AiChildren::default();
    let on_event = |e: AiEvent| {
        if let AiEvent::Progress { line } = e {
            println!("{line}");
        }
    };
    let reviewer =
        |input: &ReviewInput, cwd: &Path| read_only_review(input, cwd, &children, &on_event);

    me.start(path);

    // First push: the fix alone.
    me.write(QUERY, FIXED);
    me.git(&["commit", "-qam", "Fix top"]);
    me.git(&["push", "-q", "-u", "origin", BRANCH]);
    course::open_pr(dir, path, BRANCH, "Fix top", THIN_BODY).unwrap();
    let v = course::review_round(dir, path, &children, &reviewer).unwrap();
    let pr = v.pr.unwrap();
    assert_eq!(pr.state, PrState::ChangesRequested);
    assert_eq!(pr.status, BranchStatus::Conflicts);
    let first = pr.rounds[0].review.clone().unwrap();
    assert_eq!(first.verdict, Verdict::RequestChanges, "{first:?}");
    assert!(!first.comments.is_empty(), "{first:?}");

    // Resolve the conflict, then answer the review.
    me.resolve_4();
    me.add_test_and_changelog();
    me.git(&["add", "-A"]);
    me.git(&[
        "commit",
        "-q",
        "-m",
        "Add a test for the top row count and a changelog line",
    ]);
    me.git(&["push", "-q"]);
    course::update_body(dir, FULL_BODY).unwrap();
    let v = course::review_round(dir, path, &children, &reviewer).unwrap();
    let pr = v.pr.unwrap();
    let last = pr.rounds.last().unwrap();
    assert!(last.checks.iter().all(|c| c.ok), "{:?}", last.checks);
    assert_eq!(pr.state, PrState::Merged, "{:?}", last.review);

    assert_no_code(&pr);
    claude_config::assert_same(&config, &claude_config::config(), "Claude configuration");
}

#[test]
#[ignore = "runs the real claude"]
fn the_guided_pull_request_is_merged_after_the_update() {
    let config = claude_config::config();
    let me = Learner::new();
    let dir = me.dir.as_path();
    let path = env_path::resolved_path();
    let children = AiChildren::default();
    let on_event = |e: AiEvent| {
        if let AiEvent::Progress { line } = e {
            println!("{line}");
        }
    };
    let reviewer =
        |input: &ReviewInput, cwd: &Path| read_only_review(input, cwd, &children, &on_event);
    me.start(path);

    // Course-03 and course-04 as the guide teaches: test, fix, changelog,
    // a full description.
    me.add_test_and_changelog();
    me.write(QUERY, FIXED);
    me.git(&["add", "-A"]);
    me.git(&["commit", "-q", "-m", "Fix top returning one extra customer"]);
    me.git(&["push", "-q", "-u", "origin", BRANCH]);
    course::open_pr(
        dir,
        path,
        BRANCH,
        "Fix top returning one extra customer",
        GUIDED_BODY,
    )
    .unwrap();
    let v = course::review_round(dir, path, &children, &reviewer).unwrap();
    let pr = v.pr.unwrap();
    assert_eq!(pr.state, PrState::ChangesRequested);
    assert_eq!(pr.status, BranchStatus::Conflicts);
    let first = pr.rounds[0].review.clone().unwrap();
    println!("round 1 verdict: {:?}", first.verdict);
    let note = if first.verdict == Verdict::Approve {
        course::APPROVED_UPDATE_NOTE
    } else {
        course::UPDATE_NOTE
    };
    assert_eq!(pr.rounds[0].notes, vec![note.to_string()]);

    // Course-05: update the branch for #4 and ask again.
    me.resolve_4();
    me.git(&["push", "-q"]);
    let v = course::review_round(dir, path, &children, &reviewer).unwrap();
    let pr = v.pr.unwrap();
    let last = pr.rounds.last().unwrap();
    assert!(last.checks.iter().all(|c| c.ok), "{:?}", last.checks);
    assert!(
        last.review.is_some(),
        "round 2 must reach Maya: {:?}",
        last.notes
    );
    if first.verdict == Verdict::Approve {
        assert_eq!(pr.state, PrState::Merged, "{:?}", last.review);
    }
    println!("final state: {:?}", pr.state);
    assert_no_code(&pr);
    claude_config::assert_same(&config, &claude_config::config(), "Claude configuration");
}
