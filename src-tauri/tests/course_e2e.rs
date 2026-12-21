//! The whole contribution course as the learner takes it, with a stub in
//! place of Maya's Claude review. The learner's git commands run as they would type them,
//! with a temp global config and HOME, so the user's real git config cannot change
//! the results.
use std::cell::{Cell, RefCell};
use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Command, Output};

use hobby_hub_lib::course::{self, BranchStatus, PrState};
use hobby_hub_lib::maintainer::{Review, ReviewComment, ReviewInput, ReviewOutcome, Verdict};
use hobby_hub_lib::procs::Children;
use hobby_hub_lib::setup;

const BRANCH: &str = "fix-top-customers";
const QUERY: &str = "queries/top_customers.sql";
const FIXED: &str = "SELECT customer, SUM(amount) AS total\nFROM sales\nGROUP BY customer\nORDER BY total DESC\nLIMIT :n;\n";
const RESOLVED: &str = "SELECT customer, ROUND(SUM(amount), 2) AS total\nFROM sales\nGROUP BY customer\nORDER BY total DESC, customer ASC\nLIMIT :n;\n";
const COUNT_TEST: &str = "\n\nclass TopCountTest(unittest.TestCase):\n    def test_returns_n_rows(self):\n        rows = queries.top_customers(load_csv(DATA), 3)\n        self.assertEqual(len(rows), 3)\n";
const BODY: &str = "## What this changes\n\ntop prints exactly n customers.\n\n## Why\n\nThe query asked for one row more than n.\n\n## How I tested\n\nAdded a test that counts the rows; ran the tests and the lint.\n\nFixes #3\n";

struct Learner {
    _tmp: tempfile::TempDir,
    home: PathBuf,
    /// The course folder, as setup makes it.
    dir: PathBuf,
    path: String,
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
            path: std::env::var("PATH").unwrap(),
        }
    }

    fn repo(&self) -> PathBuf {
        self.dir.join("tinyquery")
    }

    fn run(&self, cwd: &Path, program: &str, args: &[&str]) -> Output {
        let mut cmd = Command::new(program);
        cmd.args(args)
            .current_dir(cwd)
            .env("HOME", &self.home)
            .env("GIT_CONFIG_GLOBAL", self.home.join("gitconfig"))
            .env("GIT_CONFIG_NOSYSTEM", "1")
            .env("GIT_EDITOR", "false")
            .env("GIT_PAGER", "cat")
            .env("PYTHONDONTWRITEBYTECODE", "1");
        for key in [
            "GIT_DIR",
            "GIT_WORK_TREE",
            "GIT_INDEX_FILE",
            "GIT_AUTHOR_NAME",
            "GIT_AUTHOR_EMAIL",
            "GIT_AUTHOR_DATE",
            "GIT_COMMITTER_NAME",
            "GIT_COMMITTER_EMAIL",
            "GIT_COMMITTER_DATE",
        ] {
            cmd.env_remove(key);
        }
        cmd.output().unwrap()
    }

    fn ok(&self, cwd: &Path, program: &str, args: &[&str]) -> String {
        let out = self.run(cwd, program, args);
        assert!(
            out.status.success(),
            "{program} {args:?} failed:\n{}{}",
            String::from_utf8_lossy(&out.stdout),
            String::from_utf8_lossy(&out.stderr)
        );
        String::from_utf8_lossy(&out.stdout).into_owned()
    }

    /// git in the learner's clone.
    fn git(&self, args: &[&str]) -> String {
        self.ok(&self.repo(), "git", args)
    }

    fn write(&self, rel: &str, text: &str) {
        fs::write(self.repo().join(rel), text).unwrap();
    }

    fn read(&self, rel: &str) -> String {
        fs::read_to_string(self.repo().join(rel)).unwrap()
    }

    fn checks_pass(&self) {
        self.ok(&self.repo(), "python3", &["-m", "unittest"]);
        let lint = self.ok(&self.repo(), "python3", &["tools/lint.py"]);
        assert_eq!(lint.trim(), "lint: OK");
    }

    fn commit_and_push(&self, message: &str) {
        self.git(&["add", "-A"]);
        self.git(&["commit", "-q", "-m", message]);
        self.git(&["push", "-q"]);
    }
}

fn review(verdict: Verdict, body: &str) -> ReviewOutcome {
    ReviewOutcome {
        review: Review {
            verdict,
            summary: "Thanks for this.".into(),
            comments: vec![ReviewComment {
                file: "tests/test_report.py".into(),
                line: Some(30),
                body: body.into(),
            }],
        },
        attempts: 1,
        code_removed: false,
    }
}

#[test]
fn the_whole_contribution_from_fork_to_merge() {
    let me = Learner::new();
    let (dir, path) = (me.dir.as_path(), me.path.as_str());
    let children = Children::default();
    let calls = Cell::new(0);
    let inputs = RefCell::new(Vec::<ReviewInput>::new());
    let stub = |input: &ReviewInput, cwd: &Path| {
        calls.set(calls.get() + 1);
        assert!(cwd.join(QUERY).is_file(), "Maya reads the branch checkout");
        inputs.borrow_mut().push(input.clone());
        Ok::<_, String>(if calls.get() == 1 {
            review(Verdict::RequestChanges, "Please say how you tested it.")
        } else {
            review(Verdict::Approve, "Looks good.")
        })
    };

    // The repository page and Fork.
    course::ensure_upstream(dir, path).unwrap();
    let v = course::view(dir, path).unwrap();
    assert!(v.readme.starts_with("# tinyquery"));
    assert!(v.contributing.contains("Fixes #<issue>"));
    assert_eq!(v.fork_url, None);
    course::fork(dir, path).unwrap();
    let v = course::view(dir, path).unwrap();
    assert!(v
        .fork_url
        .as_deref()
        .unwrap()
        .ends_with(".hobbyhub/fork.git"));
    assert_eq!(v.fork_branches, vec!["main"]);

    // Clone the fork and add upstream, as in course-01.
    me.ok(
        dir,
        "git",
        &[
            "clone",
            "-q",
            &format!("{}/.hobbyhub/fork.git", dir.display()),
            "tinyquery",
        ],
    );
    let upstream_url = format!("{}/../.hobbyhub/upstream.git", me.repo().display());
    me.git(&["remote", "add", "upstream", &upstream_url]);
    me.checks_pass();

    // Claim #3 and branch.
    course::comment(
        dir,
        3,
        "I can reproduce this: 4 rows for top 3. Can I work on it?",
    )
    .unwrap();
    let v = course::view(dir, path).unwrap();
    assert_eq!(v.issues[2].assigned.as_deref(), Some(course::YOU));
    me.git(&["switch", "-q", "-c", BRANCH]);

    // Test first, then the fix.
    let tests = me.read("tests/test_report.py");
    let (body, tail) = tests.split_once("\n\nif __name__").unwrap();
    me.write(
        "tests/test_report.py",
        &format!("{body}{COUNT_TEST}\n\nif __name__{tail}"),
    );
    assert!(!me
        .run(&me.repo(), "python3", &["-m", "unittest"])
        .status
        .success());
    me.write(QUERY, FIXED);
    let changelog = me.read("CHANGELOG.md").replace(
        "## Unreleased\n",
        "## Unreleased\n\n- top now prints n customers, not n + 1.\n",
    );
    me.write("CHANGELOG.md", &changelog);
    me.checks_pass();
    me.git(&["add", "-A"]);
    me.git(&["commit", "-q", "-m", "Fix top returning one extra customer"]);
    let my_commit = me.git(&["rev-parse", "HEAD"]).trim().to_string();
    me.git(&["push", "-q", "-u", "origin", BRANCH]);

    // Open the pull request: an empty description, a missing branch and
    // main are refused.
    let title = "Fix top returning one extra customer";
    let template = fs::read_to_string(dir.join("PULL_REQUEST.md")).unwrap();
    assert!(course::open_pr(dir, path, BRANCH, title, &template)
        .unwrap_err()
        .contains("template"));
    assert!(course::open_pr(dir, path, "nope", title, BODY).is_err());
    assert!(course::open_pr(dir, path, "main", title, BODY)
        .unwrap_err()
        .contains("no commits"));
    course::open_pr(dir, path, BRANCH, title, BODY).unwrap();
    assert!(course::open_pr(dir, path, BRANCH, title, BODY).is_err());

    // A round during which the learner's clone changes is not used.
    let stray = me.repo().join("stray.txt");
    let meddler = |_: &ReviewInput, _: &Path| {
        fs::write(&stray, "not Maya's to write\n").unwrap();
        Ok::<_, String>(review(Verdict::Approve, "Looks good."))
    };
    let err = course::review_round(dir, path, &children, &meddler).unwrap_err();
    assert_eq!(err, course::CLONE_CHANGED);
    fs::remove_file(&stray).unwrap();
    assert!(course::view(dir, path)
        .unwrap()
        .pr
        .unwrap()
        .rounds
        .is_empty());
    // Round 1: reviewed, then #4 lands and conflicts with the fix.
    let v = course::review_round(dir, path, &children, &stub).unwrap();
    assert_eq!(calls.get(), 1);
    let pr = v.pr.as_ref().unwrap();
    assert_eq!(pr.state, PrState::ChangesRequested);
    assert_eq!(pr.status, BranchStatus::Conflicts);
    assert!(
        pr.rounds[0].checks.iter().all(|c| c.ok),
        "{:?}",
        pr.rounds[0].checks
    );
    assert_eq!(pr.rounds[0].notes, vec![course::UPDATE_NOTE.to_string()]);
    assert_eq!(
        v.events,
        vec!["Maya merged #4: Round totals and sort ties by customer".to_string()]
    );
    assert_eq!(inputs.borrow()[0].round, 1);
    assert!(inputs.borrow()[0].diff.contains("+LIMIT :n;"));

    // Round 2 with the conflict still there: Maya is not asked.
    let v = course::review_round(dir, path, &children, &stub).unwrap();
    assert_eq!(calls.get(), 1);
    let pr = v.pr.as_ref().unwrap();
    assert_eq!(pr.state, PrState::ChangesRequested);
    assert!(pr.rounds[1].review.is_none());
    assert!(pr.rounds[1].notes[0].contains("conflicts with main"));

    // Update the branch by hand: git reports the conflict.
    me.git(&["fetch", "-q", "upstream"]);
    let merge = me.run(&me.repo(), "git", &["merge", "upstream/main"]);
    assert!(!merge.status.success());
    let said = String::from_utf8_lossy(&merge.stdout);
    assert!(
        said.contains(&format!("CONFLICT (content): Merge conflict in {QUERY}")),
        "{said}"
    );
    assert_eq!(
        me.git(&["diff", "--name-only", "--diff-filter=U"]).trim(),
        QUERY
    );
    assert!(me.read(QUERY).contains("<<<<<<<"));
    me.write(QUERY, RESOLVED);
    me.git(&["add", QUERY]);
    me.git(&["commit", "-q", "--no-edit"]);
    me.checks_pass();
    me.git(&["push", "-q"]);
    assert_eq!(
        course::branch_status(dir, path).unwrap(),
        BranchStatus::UpToDate
    );

    // A pushed lint failure blocks the review.
    me.write(QUERY, &RESOLVED.replace("LIMIT", "limit"));
    me.commit_and_push("Tidy the query");
    let v = course::review_round(dir, path, &children, &stub).unwrap();
    assert_eq!(calls.get(), 1);
    let round = v.pr.as_ref().unwrap().rounds.last().unwrap().clone();
    let lint = round.checks.iter().find(|c| c.name == "Lint").unwrap();
    assert!(!lint.ok);
    assert!(
        lint.output.contains("keyword limit should be upper case"),
        "{}",
        lint.output
    );
    assert!(round.notes[0].contains("The Lint check failed"));

    // Fixed: Maya reviews again, approves, and it merges.
    me.write(QUERY, RESOLVED);
    me.commit_and_push("Put the LIMIT keyword back in upper case");
    let v = course::review_round(dir, path, &children, &stub).unwrap();
    assert_eq!(calls.get(), 2);
    let second = inputs.borrow()[1].clone();
    assert_eq!(second.round, 4);
    assert!(second
        .earlier_comments
        .iter()
        .any(|c| c == "tests/test_report.py:30: Please say how you tested it."));
    let pr = v.pr.as_ref().unwrap();
    assert_eq!(pr.state, PrState::Merged);
    assert_eq!(v.issues[2].state, "closed");
    assert!(v.events.contains(&format!("Maya merged #5: {title}")));
    let up = dir.join(".hobbyhub/upstream.git");
    me.ok(
        &up,
        "git",
        &["merge-base", "--is-ancestor", &my_commit, "main"],
    );
    let subject = me.ok(&up, "git", &["log", "-1", "--format=%s", "main"]);
    assert_eq!(
        subject.trim(),
        format!("Merge pull request #5 from you/{BRANCH}")
    );
    assert!(course::review_round(dir, path, &children, &stub).is_err());

    // Tidy up as in course-05.
    me.git(&["switch", "-q", "main"]);
    me.git(&["pull", "-q", "upstream", "main"]);
    me.git(&["branch", "-d", BRANCH]);
    let log = me.git(&["log", "--format=%an %s"]);
    assert!(
        log.contains("Test Learner Fix top returning one extra customer"),
        "{log}"
    );
    assert_eq!(me.read(QUERY), RESOLVED);
    assert_eq!(children.running(), 0);
}
