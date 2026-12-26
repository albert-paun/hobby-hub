//! Live tests of the full-stack path: set each course's first part up in a
//! temp workspace with real installs (Homebrew, npm, PyPI, crates.io), then
//! run its first check. All are #[ignore]; run them with
//! `cargo test --test full_stack_live -- --ignored --test-threads=1`.
use hobby_hub_lib::catalog::{self, Catalog};
use hobby_hub_lib::checks::{self, CheckResult};
use hobby_hub_lib::env_path;
use hobby_hub_lib::paths::Workspace;
use hobby_hub_lib::procs::Children;
use hobby_hub_lib::setup::{self, ChildRegistry, SetupEvent};
use std::path::{Path, PathBuf};
use std::process::Command;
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
/// A workspace under /tmp with a short name: a PostgreSQL socket path must
/// stay under about 100 characters.
fn short_tempdir() -> tempfile::TempDir {
    tempfile::Builder::new()
        .prefix("hhfs")
        .tempdir_in("/tmp")
        .unwrap()
}
/// `setup::run` with installs allowed (copied from setup_e2e.rs); returns
/// the activity folder.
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
    assert_eq!(folder, ws.activity_dir(activity.folder_name()).unwrap());
    assert!(
        matches!(log.last(), Some(SetupEvent::Done { .. })),
        "{log:?}"
    );
    folder
}
/// Run step `step`'s check of `id` in `folder` (as checks_e2e.rs does).
fn check(catalog: &Catalog, id: &str, step: usize, folder: &Path, path: &str) -> CheckResult {
    let c = catalog.get(id).unwrap().steps[step - 1]
        .check
        .clone()
        .unwrap_or_else(|| panic!("{id} step {step} has no check"));
    let children = Children::default();
    let r = checks::run(&c, folder, path, &children, None)
        .unwrap_or_else(|e| panic!("{id} step {step}: {e}"));
    assert_eq!(children.running(), 0);
    r
}
fn sh(folder: &Path, path: &str, args: &[&str]) -> std::process::Output {
    Command::new("sh")
        .args(args)
        .current_dir(folder)
        .env("PATH", path)
        .output()
        .unwrap()
}
/// Stops the project's PostgreSQL however the test ends.
struct StopDatabase<'a> {
    folder: &'a Path,
    path: &'a str,
}
impl Drop for StopDatabase<'_> {
    fn drop(&mut self) {
        let _ = sh(self.folder, self.path, &["scripts/db.sh", "stop"]);
    }
}
/// Needs the public npm registry.
#[test]
#[ignore]
fn typescript_starter_live() {
    let catalog = catalog::load().unwrap();
    let dir = short_tempdir();
    let ws = Workspace::new(dir.path());
    let path = finder_path();
    let folder = setup_activity(&catalog, &ws, &path, "ts-start");
    assert!(folder.join("node_modules/.bin/tsc").exists());
    let r = check(&catalog, "ts-start", 1, &folder, &path);
    assert!(r.passed, "{r:#?}");
}
/// Needs Homebrew (formulae.brew.sh and its bottles, to install
/// postgresql@18 when it is missing) and the public npm registry.
#[test]
#[ignore]
fn node_api_starter_live() {
    let catalog = catalog::load().unwrap();
    let dir = short_tempdir();
    let ws = Workspace::new(dir.path());
    let path = finder_path();
    let folder = setup_activity(&catalog, &ws, &path, "node-api");
    let _stop = StopDatabase {
        folder: &folder,
        path: &path,
    };
    // Setup made both databases, wrote the env files and stopped the server.
    for (file, db) in [(".env", "weather"), (".env.test", "weather_test")] {
        let text = std::fs::read_to_string(folder.join(file)).unwrap();
        assert!(text.contains(&format!("PGDATABASE=\"{db}\"")), "{text}");
        assert!(text.contains(".pgsock"), "{text}");
    }
    assert!(!sh(&folder, &path, &["scripts/db.sh", "status"])
        .status
        .success());
    let start = sh(&folder, &path, &["scripts/db.sh", "start"]);
    assert!(start.status.success(), "{start:?}");
    for db in ["weather", "weather_test"] {
        let out = sh(
            &folder,
            &path,
            &["scripts/db.sh", "psql", "-d", db, "-tAc", "select 1"],
        );
        assert_eq!(
            String::from_utf8_lossy(&out.stdout).trim(),
            "1",
            "{db}: {out:?}"
        );
    }
    // No TCP listener: the server answers only on the socket in .pgsock.
    let pid = std::fs::read_to_string(folder.join(".pgdata/postmaster.pid")).unwrap();
    let pid = pid.lines().next().unwrap().trim().to_string();
    let lsof = Command::new("lsof")
        .args(["-nP", "-a", "-p", &pid, "-iTCP", "-sTCP:LISTEN"])
        .output()
        .unwrap();
    assert!(
        String::from_utf8_lossy(&lsof.stdout).trim().is_empty(),
        "{lsof:?}"
    );
    let lsof = Command::new("lsof")
        .args([
            "-nP",
            "-a",
            "-c",
            "postgres",
            "-u",
            &whoami(),
            "-iTCP",
            "-sTCP:LISTEN",
        ])
        .output()
        .unwrap();
    assert!(
        String::from_utf8_lossy(&lsof.stdout).trim().is_empty(),
        "{lsof:?}"
    );
    let r = check(&catalog, "node-api", 1, &folder, &path);
    assert!(r.passed, "{r:#?}");
    drop(_stop);
    let status = sh(&folder, &path, &["scripts/db.sh", "status"]);
    assert_eq!(status.status.code(), Some(3), "{status:?}");
    let pg_ctl = Command::new("sh")
        .args([
            "-c",
            "\"$(brew --prefix postgresql@18)/bin/pg_ctl\" status -D .pgdata",
        ])
        .current_dir(&folder)
        .env("PATH", &path)
        .output()
        .unwrap();
    assert!(
        String::from_utf8_lossy(&pg_ctl.stdout).contains("no server running"),
        "{pg_ctl:?}"
    );
}
/// Needs the public npm registry.
#[test]
#[ignore]
fn react_ts_starter_live() {
    let catalog = catalog::load().unwrap();
    let dir = short_tempdir();
    let ws = Workspace::new(dir.path());
    let path = finder_path();
    let folder = setup_activity(&catalog, &ws, &path, "react-ts");
    assert!(folder.join("node_modules/.bin/vitest").exists());
    assert!(folder.join("node_modules/.bin/tsc").exists());
    let r = check(&catalog, "react-ts", 1, &folder, &path);
    assert!(r.passed, "{r:#?}");
}
/// Needs Homebrew (to install wasm-pack when it is missing), rustup's
/// download server (the wasm32-unknown-unknown target), crates.io, GitHub
/// releases (wasm-pack downloads wasm-bindgen's command-line tool) and the
/// public npm registry.
#[test]
#[ignore]
fn rust_wasm_starter_live() {
    let catalog = catalog::load().unwrap();
    let dir = short_tempdir();
    let ws = Workspace::new(dir.path());
    let path = finder_path();
    let folder = setup_activity(&catalog, &ws, &path, "rust-wasm");
    let targets = Command::new("rustup")
        .args(["target", "list", "--installed"])
        .current_dir(&folder)
        .env("PATH", &path)
        .output()
        .unwrap();
    assert!(
        String::from_utf8_lossy(&targets.stdout).contains("wasm32-unknown-unknown"),
        "{targets:?}"
    );
    // Setup's wasm-pack build made the module.
    assert!(folder.join("pkg/wasm_game_of_life_bg.wasm").exists());
    assert!(folder.join("pkg/wasm_game_of_life.js").exists());
    assert!(folder.join("node_modules/.bin/vite").exists());
    let r = check(&catalog, "rust-wasm", 1, &folder, &path);
    assert!(r.passed, "{r:#?}");
}
/// Needs PyPI (scikit-learn 1.8, pandas, matplotlib and seaborn) and
/// raw.githubusercontent.com (the MOOC's datasets).
#[test]
#[ignore]
fn sklearn_starter_live() {
    let catalog = catalog::load().unwrap();
    let dir = short_tempdir();
    let ws = Workspace::new(dir.path());
    let path = finder_path();
    let folder = setup_activity(&catalog, &ws, &path, "sklearn-start");
    assert!(folder.join(".venv/bin/python").exists());
    // Every dataset arrived and matched its SHA-256, and no part file is left.
    assert!(folder.join("datasets/.complete").exists());
    let sums = std::fs::read_to_string(folder.join("datasets.sha256")).unwrap();
    for line in sums.lines().filter(|l| !l.trim().is_empty()) {
        let name = line.split_whitespace().nth(1).unwrap();
        assert!(folder.join("datasets").join(name).exists(), "{name}");
        assert!(
            !folder
                .join("datasets")
                .join(format!("{name}.part"))
                .exists(),
            "{name}"
        );
    }
    let r = check(&catalog, "sklearn-start", 1, &folder, &path);
    assert!(r.passed, "{r:#?}");
}
/// Needs Homebrew (postgresql@18 and wasm-pack when missing), rustup's
/// download server, the public npm registry and PyPI.
#[test]
#[ignore]
fn capstone_starter_live() {
    let catalog = catalog::load().unwrap();
    let dir = short_tempdir();
    let ws = Workspace::new(dir.path());
    let path = finder_path();
    let folder = setup_activity(&catalog, &ws, &path, "capstone");
    let _stop = StopDatabase {
        folder: &folder,
        path: &path,
    };
    for (file, db) in [(".env", "spending"), (".env.test", "spending_test")] {
        let text = std::fs::read_to_string(folder.join(file)).unwrap();
        assert!(text.contains(&format!("PGDATABASE=\"{db}\"")), "{text}");
    }
    for made in [
        "node_modules/.bin/vitest",
        "node_modules/.bin/tsc",
        "data/bank-a.csv",
        "data/bank-b.csv",
        "data/labelled.csv",
    ] {
        assert!(folder.join(made).exists(), "{made}");
    }
    // The model's environment has scikit-learn 1.8 and Flask.
    let imports = Command::new(folder.join("model/.venv/bin/python"))
        .args([
            "-c",
            "import flask, sklearn; print('sklearn', sklearn.__version__)",
        ])
        .current_dir(&folder)
        .output()
        .unwrap();
    assert!(
        String::from_utf8_lossy(&imports.stdout).contains("sklearn 1.8"),
        "{imports:?}"
    );
    let r = check(&catalog, "capstone", 1, &folder, &path);
    assert!(r.passed, "{r:#?}");
    // The tests started the database: it has no TCP listener.
    let pid = std::fs::read_to_string(folder.join(".pgdata/postmaster.pid")).unwrap();
    let pid = pid.lines().next().unwrap().trim().to_string();
    let lsof = Command::new("lsof")
        .args(["-nP", "-a", "-p", &pid, "-iTCP", "-sTCP:LISTEN"])
        .output()
        .unwrap();
    assert!(
        String::from_utf8_lossy(&lsof.stdout).trim().is_empty(),
        "{lsof:?}"
    );
    let importer = Command::new("cargo")
        .args(["test"])
        .current_dir(folder.join("importer"))
        .env("PATH", &path)
        .output()
        .unwrap();
    assert!(importer.status.success(), "{importer:?}");
    drop(_stop);
    let status = sh(&folder, &path, &["scripts/db.sh", "status"]);
    assert_eq!(status.status.code(), Some(3), "{status:?}");
}
fn whoami() -> String {
    let out = Command::new("id").arg("-un").output().unwrap();
    String::from_utf8_lossy(&out.stdout).trim().to_string()
}
