//! The git-practice template: practice.py makes each situation, check.py
//! reports it unsolved, wrong attempts fail with the right FAIL line, and the
//! by-hand commands from the Lesson solve it. Git runs with a temp global
//! config and HOME, so the user's own git config cannot change the results.
use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Command, Output};

use hobby_hub_lib::setup;

struct Practice {
    _tmp: tempfile::TempDir,
    home: PathBuf,
    dir: PathBuf,
}

impl Practice {
    /// A scaffolded folder with `practice.py <situation>` already run.
    fn new(situation: &str) -> Practice {
        let p = Practice::empty(true);
        p.ok("python3", &["practice.py", situation]);
        p
    }
    /// A scaffolded folder before practice.py, with or without a global identity.
    fn empty(identity: bool) -> Practice {
        let tmp = tempfile::tempdir().unwrap();
        let home = tmp.path().canonicalize().unwrap();
        let config = if identity {
            "[user]\n\tname = Test Learner\n\temail = test@example.invalid\n"
        } else {
            ""
        };
        fs::write(home.join("gitconfig"), config).unwrap();
        let dir = home.join("practice");
        setup::scaffold("git-practice", &dir).unwrap();
        Practice {
            _tmp: tmp,
            home,
            dir,
        }
    }
    fn run(&self, program: &str, args: &[&str]) -> Output {
        let mut cmd = Command::new(program);
        cmd.args(args)
            .current_dir(&self.dir)
            .env("HOME", &self.home)
            .env("GIT_CONFIG_GLOBAL", self.home.join("gitconfig"))
            .env("GIT_CONFIG_NOSYSTEM", "1")
            // Any command that would open an editor fails instead of hanging.
            .env("GIT_EDITOR", "false")
            .env("GIT_PAGER", "cat");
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
    fn ok(&self, program: &str, args: &[&str]) -> String {
        let out = self.run(program, args);
        assert!(
            out.status.success(),
            "{program} {args:?} failed:\n{}{}",
            String::from_utf8_lossy(&out.stdout),
            String::from_utf8_lossy(&out.stderr)
        );
        String::from_utf8_lossy(&out.stdout).into_owned()
    }
    fn git(&self, args: &[&str]) -> String {
        self.ok("git", args)
    }
    fn write(&self, rel: &str, text: &str) {
        fs::write(self.dir.join(rel), text).unwrap();
    }
    fn read(&self, rel: &str) -> String {
        fs::read_to_string(self.dir.join(rel)).unwrap()
    }
    fn check(&self) -> (i32, String) {
        let out = self.run("python3", &["check.py"]);
        let text = format!(
            "{}{}",
            String::from_utf8_lossy(&out.stdout),
            String::from_utf8_lossy(&out.stderr)
        );
        (out.status.code().unwrap_or(-1), text)
    }
    fn assert_fails(&self, line: &str) {
        let (code, out) = self.check();
        assert_eq!(code, 1, "{out}");
        assert!(out.contains(&format!("FAIL  {line}")), "{out}");
        assert!(
            out.trim_end()
                .ends_with("Not solved yet: fix the first FAIL above."),
            "{out}"
        );
    }
    fn assert_solved(&self) {
        let (code, out) = self.check();
        assert_eq!(code, 0, "{out}");
        assert!(!out.contains("FAIL"), "{out}");
        assert!(out.trim_end().ends_with("Solved."), "{out}");
    }
}

fn unsolved_at_start(situation: &str) {
    let (code, out) = Practice::new(situation).check();
    assert_eq!(code, 1, "{situation}: {out}");
    assert!(out.contains("FAIL  "), "{situation}: {out}");
}

#[test]
fn every_situation_starts_unsolved() {
    for situation in [
        "commits",
        "branch",
        "merge",
        "conflict",
        "rebase",
        "fork-sync",
    ] {
        unsolved_at_start(situation);
    }
}

#[test]
fn commits() {
    let both = Practice::new("commits");
    both.git(&["add", "queries/top_customers.sql", "report.py"]);
    both.git(&["commit", "-m", "Add query and fix typo"]);
    both.assert_fails("queries/top_customers.sql added in a commit of its own");

    let left = Practice::new("commits");
    left.assert_fails("Nothing left uncommitted");
    left.git(&["add", "queries/top_customers.sql"]);
    left.git(&["commit", "-m", "Add top customers query"]);
    left.assert_fails("report.py changed in a commit of its own");

    let p = Practice::new("commits");
    p.git(&["add", "queries/top_customers.sql"]);
    p.git(&["commit", "-m", "Add top customers query"]);
    p.git(&["add", "report.py"]);
    p.git(&["commit", "-m", "Fix typo in report output"]);
    p.assert_solved();
}

#[test]
fn branch() {
    let on_main = Practice::new("branch");
    on_main.write("greet.py", "print(\"Hello\")\n");
    on_main.git(&["add", "greet.py"]);
    on_main.git(&["commit", "-m", "Fix greeting typo"]);
    on_main.assert_fails("Branch fix-greeting exists");
    on_main.assert_fails("main is unchanged");

    let p = Practice::new("branch");
    p.git(&["switch", "-c", "fix-greeting"]);
    p.write("greet.py", &p.read("greet.py").replace("Helo", "Hello"));
    p.git(&["add", "greet.py"]);
    p.git(&["commit", "-m", "Fix greeting typo"]);
    p.assert_fails("You are back on main");
    p.git(&["switch", "main"]);
    p.assert_solved();
}

#[test]
fn merge() {
    let p = Practice::new("merge");
    p.assert_fails("add-total is merged into main");
    p.git(&["merge", "--no-edit", "add-total"]);
    p.assert_solved();
}

#[test]
fn conflict() {
    let start = |p: &Practice| {
        let out = p.run("git", &["merge", "--no-edit", "order-by-total"]);
        assert!(!out.status.success(), "the merge must conflict");
        assert!(String::from_utf8_lossy(&out.stdout).contains("CONFLICT"));
    };
    let fresh = Practice::new("conflict");
    fresh.assert_fails("order-by-total is merged into main");

    let unfinished = Practice::new("conflict");
    start(&unfinished);
    let (_, out) = unfinished.check();
    assert!(out.contains("FAIL  No merge in progress"), "{out}");
    assert!(
        out.contains("finish the merge: git add the file, then git commit --no-edit"),
        "{out}"
    );

    let markers = Practice::new("conflict");
    start(&markers);
    markers.git(&["add", "top_customers.sql"]);
    markers.git(&["commit", "--no-edit"]);
    markers.assert_fails("No conflict markers left");

    let ours = Practice::new("conflict");
    start(&ours);
    ours.git(&["checkout", "--ours", "top_customers.sql"]);
    ours.git(&["add", "top_customers.sql"]);
    ours.git(&["commit", "--no-edit"]);
    ours.assert_fails("main keeps ORDER BY total DESC");

    // Deleting only the marker lines keeps both sides of the conflict.
    let both = Practice::new("conflict");
    start(&both);
    let kept: String = both
        .read("top_customers.sql")
        .lines()
        .filter(|l| {
            !["<<<<<<<", "=======", ">>>>>>>"]
                .iter()
                .any(|m| l.starts_with(m))
        })
        .map(|l| format!("{l}\n"))
        .collect();
    assert!(
        kept.contains("ORDER BY name") && kept.contains("LIMIT 10"),
        "{kept}"
    );
    both.write("top_customers.sql", &kept);
    both.git(&["add", "top_customers.sql"]);
    both.git(&["commit", "--no-edit"]);
    both.assert_fails("main drops ORDER BY name and LIMIT 10");

    let p = Practice::new("conflict");
    start(&p);
    p.write(
        "top_customers.sql",
        "SELECT customer, total\nFROM customers\nORDER BY total DESC\nLIMIT 20;\n",
    );
    p.git(&["add", "top_customers.sql"]);
    p.git(&["commit", "--no-edit"]);
    p.assert_solved();
}

#[test]
fn rebase() {
    let merged = Practice::new("rebase");
    merged.git(&["switch", "add-csv-export"]);
    merged.git(&["merge", "--no-edit", "main"]);
    merged.assert_fails("No merge commits on add-csv-export");

    let p = Practice::new("rebase");
    p.assert_fails("add-csv-export starts from the tip of main");
    p.git(&["switch", "add-csv-export"]);
    p.git(&["rebase", "main"]);
    p.assert_solved();
}

#[test]
fn fork_sync() {
    let p = Practice::new("fork-sync");
    p.assert_fails("Remote upstream points at .hobbyhub/upstream.git");
    let upstream = p.dir.join(".hobbyhub/upstream.git");
    p.git(&["remote", "add", "upstream", upstream.to_str().unwrap()]);
    p.git(&["fetch", "upstream"]);
    p.git(&["merge", "upstream/main"]);
    p.assert_fails("Your fork's main has them too");
    p.git(&["push", "origin", "main"]);
    p.assert_solved();
    let origin = p.git(&["remote", "get-url", "origin"]);
    assert!(Path::new(origin.trim()).is_absolute(), "{origin}");
}

#[test]
fn practice_refuses_a_second_run_and_reset_starts_over() {
    let p = Practice::new("commits");
    let out = p.run("python3", &["practice.py", "commits"]);
    assert!(!out.status.success());
    assert!(String::from_utf8_lossy(&out.stderr).contains("--reset"));
    p.git(&["add", "queries/top_customers.sql"]);
    p.git(&["commit", "-m", "Add top customers query"]);
    p.ok("python3", &["practice.py", "commits", "--reset"]);
    assert_eq!(p.git(&["rev-list", "--count", "HEAD"]).trim(), "1");
    assert!(p.git(&["status", "--porcelain"]).contains("report.py"));
    for helper in ["README.md", "practice.py", "check.py"] {
        assert!(p.dir.join(helper).exists(), "{helper}");
    }
    p.assert_fails("Nothing left uncommitted");
    // --reset also removes the pretend remotes of fork-sync.
    let fork = Practice::new("fork-sync");
    fork.git(&["remote", "add", "upstream", ".hobbyhub/upstream.git"]);
    fork.ok("python3", &["practice.py", "fork-sync", "--reset"]);
    assert!(
        fork.run("git", &["remote", "get-url", "upstream"])
            .status
            .code()
            != Some(0)
    );
    assert!(fork.dir.join(".hobbyhub/fork.git").is_dir());
}

#[test]
fn check_needs_setup_and_learner_gets_an_identity() {
    let p = Practice::empty(false);
    let (code, out) = p.check();
    assert_eq!(code, 2, "{out}");
    assert!(out.contains("Set this activity up first"), "{out}");
    p.ok("python3", &["practice.py", "branch"]);
    assert_eq!(
        p.git(&["config", "--local", "user.name"]).trim(),
        "Practice learner"
    );
    assert_eq!(
        p.git(&["config", "--local", "user.email"]).trim(),
        "learner@hobbyhub.invalid"
    );
    let named = Practice::new("branch");
    assert!(!named
        .run("git", &["config", "--local", "user.name"])
        .status
        .success());
}
