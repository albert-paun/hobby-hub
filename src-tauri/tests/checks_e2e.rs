//! End to end: set activities up in a temp workspace, then run the Lesson's
//! checks from the embedded catalog against wrong and right answers, in
//! Rust, Python and a git practice situation.
use std::path::{Path, PathBuf};
use std::process::Command;

use hobby_hub_lib::catalog::{self, Catalog, StepCheck};
use hobby_hub_lib::checks::{self, CheckResult};
use hobby_hub_lib::paths::Workspace;
use hobby_hub_lib::procs::Children;
use hobby_hub_lib::setup::{self, ChildRegistry, SetupEvent};
use hobby_hub_lib::{env_path, maintainer};

/// The PATH the app would get from Finder, resolved through the login
/// shell like `env_path::resolved_path` (copied from setup_e2e.rs).
fn finder_path() -> String {
    let mut env = vec![(
        "PATH".to_string(),
        "/usr/bin:/bin:/usr/sbin:/sbin".to_string(),
    )];
    for key in ["HOME", "USER"] {
        if let Ok(v) = std::env::var(key) {
            env.push((key.to_string(), v));
        }
    }
    env_path::login_shell_path("/bin/zsh", &env).expect("login shell PATH resolves")
}

fn setup_activity(catalog: &Catalog, ws: &Workspace, path: &str, id: &str) -> PathBuf {
    let activity = catalog.get(id).unwrap();
    let log = std::sync::Mutex::new(Vec::new());
    let result = setup::run(
        activity,
        ws,
        path,
        &ChildRegistry::default(),
        &|e| log.lock().unwrap().push(e),
        true,
    );
    let log = log.into_inner().unwrap();
    let folder = result.unwrap_or_else(|e| panic!("{id} setup failed: {e}\n{log:?}"));
    assert!(
        matches!(log.last(), Some(SetupEvent::Done { .. })),
        "{log:?}"
    );
    folder
}

struct Activity<'a> {
    catalog: &'a Catalog,
    id: &'a str,
    folder: PathBuf,
    path: &'a str,
}

impl Activity<'_> {
    fn step_check(&self, step: usize) -> StepCheck {
        self.catalog.get(self.id).unwrap().steps[step - 1]
            .check
            .clone()
            .unwrap_or_else(|| panic!("{} step {step} has no check", self.id))
    }

    fn last_step(&self) -> usize {
        self.catalog.get(self.id).unwrap().steps.len()
    }

    fn check(&self, step: usize) -> CheckResult {
        let children = Children::default();
        let r = checks::run(
            &self.step_check(step),
            &self.folder,
            self.path,
            &children,
            None,
        )
        .unwrap_or_else(|e| panic!("{} step {step}: {e}", self.id));
        assert_eq!(children.running(), 0);
        r
    }

    fn passes(&self, step: usize) {
        let r = self.check(step);
        assert!(r.passed, "{} step {step} should pass: {r:#?}", self.id);
        assert_eq!(r.hint, None);
    }

    fn fails(&self, step: usize) -> CheckResult {
        let r = self.check(step);
        assert!(!r.passed, "{} step {step} should fail: {r:#?}", self.id);
        let hint = r.hint.as_deref().unwrap_or_default();
        assert!(!hint.trim().is_empty(), "no hint: {r:#?}");
        assert!(!maintainer::contains_code(hint), "{hint}");
        r
    }

    fn write(&self, rel: &str, text: &str) {
        std::fs::write(self.folder.join(rel), text).unwrap();
    }
}

#[test]
fn rust_checks_fail_with_expected_and_actual_then_pass() {
    let catalog = catalog::load().unwrap();
    let dir = tempfile::tempdir().unwrap();
    let ws = Workspace::new(dir.path());
    let path = finder_path();
    let folder = setup_activity(&catalog, &ws, &path, "rust-book");
    let a = Activity {
        catalog: &catalog,
        id: "rust-book",
        folder,
        path: &path,
    };
    a.passes(2);
    // Chapter 3 continues in chapter 1's folder.
    let a = Activity {
        id: "rust-book-ch3",
        ..a
    };

    a.write(
        "src/main.rs",
        "fn main() {\n    for n in 1..=10 {\n        println!(\"{n}\");\n    }\n}\n",
    );
    let r = a.fails(4);
    let lines = r
        .items
        .iter()
        .find(|i| i.label == "Prints exactly these lines")
        .unwrap();
    assert!(!lines.passed);
    assert_eq!(lines.expected, "1\n4\n9\n16\n25\n36\n49\n64\n81\n100");
    assert_eq!(
        lines.actual,
        "1\n2\n3\n4\n5\n6\n7\n8\n9\n10\n\nLine 2 is \"2\", expected \"4\""
    );
    assert!(r.output.contains("10"), "{}", r.output);

    a.write(
        "src/main.rs",
        "fn main() {\n    for n in 1..=10 {\n        println!(\"{}\", n * n);\n    }\n}\n",
    );
    a.passes(4);

    // Step 2 expects Rust to refuse to build it.
    a.fails(2);
    a.write(
        "src/main.rs",
        "fn main() {\n    let x = 5;\n    println!(\"The value of x is: {x}\");\n    x = 6;\n    println!(\"The value of x is: {x}\");\n}\n",
    );
    a.passes(2);
    let r = a.fails(1);
    assert_eq!(r.items[0].actual, "nothing was printed");
    assert!(r
        .output
        .contains("cannot assign twice to immutable variable"));
    a.write(
        "src/main.rs",
        "fn main() {\n    let mut x = 5;\n    println!(\"The value of x is: {x}\");\n    x = 6;\n    println!(\"The value of x is: {x}\");\n}\n",
    );
    a.passes(1);
}

#[test]
fn chapter_4_runs_in_its_own_binary_next_to_the_playground() {
    let catalog = catalog::load().unwrap();
    let dir = tempfile::tempdir().unwrap();
    let ws = Workspace::new(dir.path());
    let path = finder_path();
    setup_activity(&catalog, &ws, &path, "rust-book");
    // Chapter 4's scaffold adds src/bin/ch04.rs to chapter 1's folder.
    let folder = setup_activity(&catalog, &ws, &path, "rust-book-ch4");
    assert!(folder.join("src/bin/ch04.rs").is_file());
    let ch4 = catalog.get("rust-book-ch4").unwrap();
    let check = ch4.steps[0].check.clone().unwrap();
    // The same folder resolution as run_check.
    let target = hobby_hub_lib::commands::check_target(&ws, ch4, &check, folder.clone())
        .unwrap_or_else(|r| panic!("{r:?}"));
    assert_eq!(target, folder);
    let a = Activity {
        catalog: &catalog,
        id: "rust-book-ch4",
        folder: target,
        path: &path,
    };
    a.fails(1);
    a.write(
        "src/bin/ch04.rs",
        "fn main() {\n    let mut s = String::from(\"hello\");\n    s.push_str(\", world!\");\n    println!(\"{s}\");\n}\n",
    );
    a.passes(1);
    // Step 2 expects the use after the move to stop the build.
    a.fails(2);
    a.write(
        "src/bin/ch04.rs",
        "fn main() {\n    let s1 = String::from(\"hello\");\n    let s2 = s1;\n    println!(\"{s1}, world!\");\n}\n",
    );
    a.passes(2);
    a.fails(1);
    // Chapter 1's check still builds only the playground.
    let ch1 = Activity {
        id: "rust-book",
        ..a
    };
    ch1.passes(2);
}
const HAR_SOLVED: &str = r#"import json
import sys
from urllib.parse import urlsplit

path = sys.argv[1] if len(sys.argv) > 1 else "sample.har"
with open(path, encoding="utf-8") as f:
    har = json.load(f)
entries = har["log"]["entries"]
print("Hello from Hobby Hub!")
print(f"{path} has {len(entries)} request(s).")
if len(sys.argv) > 2:
    entries = [e for e in entries if sys.argv[2] in e["request"]["url"]]
counts = {}
for e in entries:
    url = e["request"]["url"]
    print(e["request"]["method"], e["response"]["status"], url)
    domain = urlsplit(url).netloc
    counts[domain] = counts.get(domain, 0) + 1
for domain, n in counts.items():
    print(f"{domain}: {n}")
"#;

#[test]
fn python_har_checks_fail_on_the_skeleton_and_pass_when_solved() {
    let catalog = catalog::load().unwrap();
    let dir = tempfile::tempdir().unwrap();
    let ws = Workspace::new(dir.path());
    let path = finder_path();
    let folder = setup_activity(&catalog, &ws, &path, "python-har-reader");
    let a = Activity {
        catalog: &catalog,
        id: "python-har-reader",
        folder,
        path: &path,
    };
    a.passes(1);
    let r = a.fails(3);
    let first = r
        .items
        .iter()
        .find(|i| i.expected == "GET 200 https://example.com/")
        .unwrap();
    assert!(!first.passed);
    assert_eq!(
        first.actual,
        "not printed; the last line was \"sample.har has 4 request(s).\""
    );
    a.fails(4);
    a.fails(5);
    a.write("main.py", "print(undefined_name)\n");
    let r = a.fails(1);
    assert_eq!(
        r.items[0].actual,
        "exit code 1: \"NameError: name 'undefined_name' is not defined\""
    );
    a.write("main.py", HAR_SOLVED);
    for step in [1, 3, 4, 5] {
        a.passes(step);
    }
}

/// Git as in git_practice.rs: a temp HOME and global config with a test
/// identity, so the user's own git config is never read or changed.
fn git(home: &Path, dir: &Path, args: &[&str]) -> std::process::Output {
    let mut cmd = Command::new("git");
    cmd.args(args)
        .current_dir(dir)
        .env("HOME", home)
        .env("GIT_CONFIG_GLOBAL", home.join("gitconfig"))
        .env("GIT_CONFIG_NOSYSTEM", "1")
        .env("GIT_EDITOR", "false")
        .env("GIT_PAGER", "cat");
    for key in [
        "GIT_DIR",
        "GIT_WORK_TREE",
        "GIT_INDEX_FILE",
        "GIT_AUTHOR_NAME",
        "GIT_AUTHOR_EMAIL",
        "GIT_COMMITTER_NAME",
        "GIT_COMMITTER_EMAIL",
    ] {
        cmd.env_remove(key);
    }
    cmd.output().unwrap()
}

#[test]
fn git_conflict_check_reports_fails_then_passes_after_the_merge_by_hand() {
    let catalog = catalog::load().unwrap();
    let dir = tempfile::tempdir().unwrap();
    let ws = Workspace::new(dir.path().join("HobbyHub"));
    let path = finder_path();
    let folder = setup_activity(&catalog, &ws, &path, "git-conflict");
    let a = Activity {
        catalog: &catalog,
        id: "git-conflict",
        folder,
        path: &path,
    };
    let last = a.last_step();
    let r = a.fails(last);
    let fail = r.items.iter().find(|i| !i.passed).unwrap();
    assert_eq!(fail.label, "order-by-total is merged into main");
    // A report item says what is wrong, with no expected value, and the
    // hint is the catalog's, not a repeat of that line.
    assert_eq!(fail.expected, "");
    assert!(!fail.actual.is_empty(), "{r:#?}");
    let hint = r.hint.as_deref().unwrap();
    assert_ne!(hint, fail.actual);
    assert!(hint.contains("What's wrong"), "{hint}");

    let home = dir.path().canonicalize().unwrap();
    std::fs::write(
        home.join("gitconfig"),
        "[user]\n\tname = Test Learner\n\temail = test@example.invalid\n",
    )
    .unwrap();
    let merge = git(&home, &a.folder, &["merge", "--no-edit", "order-by-total"]);
    assert!(!merge.status.success(), "the merge must conflict");
    let r = a.fails(last);
    assert!(
        r.items
            .iter()
            .any(|i| i.label == "No merge in progress" && !i.passed),
        "{r:#?}"
    );
    a.write(
        "top_customers.sql",
        "SELECT customer, total\nFROM customers\nORDER BY total DESC\nLIMIT 20;\n",
    );
    for args in [
        &["add", "top_customers.sql"][..],
        &["commit", "--no-edit"][..],
    ] {
        let out = git(&home, &a.folder, args);
        assert!(
            out.status.success(),
            "git {args:?}: {}",
            String::from_utf8_lossy(&out.stderr)
        );
    }
    a.passes(last);
    let r = a.check(last);
    assert_eq!(r.items[0].label, "Runs without errors");
    assert!(
        r.items[1..]
            .iter()
            .all(|i| i.expected.is_empty() && i.actual.is_empty()),
        "{r:#?}"
    );
    assert!(r.items.len() >= 3, "{r:#?}");
}
