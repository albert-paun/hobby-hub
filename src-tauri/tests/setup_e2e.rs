//! End to end: set activities up in a temp workspace with the PATH a Finder
//! launch would resolve, then run the starters through a real PTY.
use std::path::Path;
use std::process::Command;
use std::sync::mpsc;
use std::time::{Duration, Instant};

use hobby_hub_lib::catalog::{self, Catalog};
use hobby_hub_lib::env_path;
use hobby_hub_lib::paths::Workspace;
use hobby_hub_lib::pty::{PtyEvent, PtyManager};
use hobby_hub_lib::setup::{self, ChildRegistry, SetupEvent};

/// The PATH the app would get from Finder (`/usr/bin:/bin:...`) resolved
/// through the login shell, exactly like `env_path::resolved_path`.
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

fn setup_activity(catalog: &Catalog, ws: &Workspace, path: &str, id: &str) {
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
    assert_eq!(folder, ws.activity_dir(id).unwrap());
    assert!(
        matches!(log.last(), Some(SetupEvent::Done { .. })),
        "{log:?}"
    );
}

/// Run `argv` in a PTY and return everything it printed.
fn run_in_pty(argv: &[&str], cwd: &Path, path: &str) -> (String, Option<i32>) {
    let pty = PtyManager::default();
    let (tx, rx) = mpsc::channel();
    pty.spawn_command(argv, cwd, 120, 40, path, move |e| {
        let _ = tx.send(e);
    })
    .unwrap();
    let deadline = Instant::now() + Duration::from_secs(180);
    let mut out = String::new();
    loop {
        let left = deadline.saturating_duration_since(Instant::now());
        match rx.recv_timeout(left) {
            Ok(PtyEvent::Data { data }) => out.push_str(&data),
            Ok(PtyEvent::Exit { code }) => return (out, code),
            Err(_) => {
                pty.kill_all();
                panic!("{argv:?} timed out; output so far:\n{out}");
            }
        }
    }
}

#[test]
fn rust_and_node_activities_set_up_and_run_in_the_terminal() {
    let catalog = catalog::load().unwrap();
    let dir = tempfile::tempdir().unwrap();
    let ws = Workspace::new(dir.path());
    let path = finder_path();
    assert!(path.contains(".cargo/bin"), "cargo missing from {path}");

    setup_activity(&catalog, &ws, &path, "rust-book");
    setup_activity(&catalog, &ws, &path, "node-basics");
    let rust = dir.path().join("activities/rust-book");
    let node = dir.path().join("activities/node-basics");
    assert!(rust.join("Cargo.toml").is_file());
    assert!(node.join("index.js").is_file());
    assert!(node.join(".npmrc").is_file());

    let (out, code) = run_in_pty(&["cargo", "run"], &rust, &path);
    assert!(out.contains("Hello from Hobby Hub!"), "{out}");
    assert_eq!(code, Some(0), "{out}");

    let (out, code) = run_in_pty(&["node", "index.js"], &node, &path);
    assert!(out.contains("Hello from Hobby Hub!"), "{out}");
    assert_eq!(code, Some(0), "{out}");
}

#[test]
fn python_activity_sets_up_and_runs_in_the_terminal() {
    let catalog = catalog::load().unwrap();
    let dir = tempfile::tempdir().unwrap();
    let ws = Workspace::new(dir.path());
    let path = finder_path();
    setup_activity(&catalog, &ws, &path, "python-http-by-hand");
    let folder = dir.path().join("activities/python-http-by-hand");
    assert!(folder.join("main.py").is_file());
    let run = catalog
        .get("python-http-by-hand")
        .unwrap()
        .run_command
        .clone()
        .unwrap();
    assert_eq!(run, "python3 main.py");
    let (out, code) = run_in_pty(&["python3", "main.py"], &folder, &path);
    assert!(out.contains("Hello from Hobby Hub!"), "{out}");
    assert_eq!(code, Some(0), "{out}");
}

#[test]
fn setting_up_again_keeps_edited_files() {
    let catalog = catalog::load().unwrap();
    let dir = tempfile::tempdir().unwrap();
    let ws = Workspace::new(dir.path());
    let path = finder_path();
    setup_activity(&catalog, &ws, &path, "rust-book");
    let main = dir.path().join("activities/rust-book/src/main.rs");
    std::fs::write(&main, "fn main() { println!(\"mine\"); }\n").unwrap();
    setup_activity(&catalog, &ws, &path, "rust-book");
    assert_eq!(
        std::fs::read_to_string(&main).unwrap(),
        "fn main() { println!(\"mine\"); }\n"
    );
}

#[test]
fn plans_list_tauri_flask_and_react_installs() {
    let catalog = catalog::load().unwrap();
    let dir = tempfile::tempdir().unwrap();
    let ws = Workspace::new(dir.path());
    let path = finder_path();
    let argv = |args: &[&str]| args.iter().map(|s| s.to_string()).collect::<Vec<_>>();

    let tauri = setup::plan(catalog.get("tauri-from-scratch").unwrap(), &ws, &path).unwrap();
    assert!(
        !tauri
            .steps
            .iter()
            .any(|s| s.tool.as_deref() == Some("cargo-tauri")),
        "{:?}",
        tauri.steps
    );
    let tools: Vec<_> = tauri.steps.iter().filter_map(|s| s.tool.clone()).collect();
    assert_eq!(tools, vec!["cargo".to_string(), "node".to_string()]);
    assert!(tauri.steps.iter().any(|s| s.kind == "scaffold" && s.needed));
    assert!(tauri
        .steps
        .iter()
        .any(|s| s.kind == "run" && s.argv == argv(&["npm", "install"]) && s.needed));

    let flask = setup::plan(catalog.get("flask-first-app").unwrap(), &ws, &path).unwrap();
    let runs: Vec<_> = flask
        .steps
        .iter()
        .filter(|s| s.kind == "run")
        .map(|s| (s.argv.clone(), s.needed))
        .collect();
    assert_eq!(
        runs,
        vec![
            (argv(&["python3", "-m", "venv", ".venv"]), true),
            (argv(&[".venv/bin/pip", "install", "flask"]), true),
        ]
    );

    let react = setup::plan(catalog.get("react-from-zero").unwrap(), &ws, &path).unwrap();
    assert!(react
        .steps
        .iter()
        .any(|s| s.kind == "run" && s.argv == argv(&["npm", "install"]) && s.needed));
    assert!(react.steps.iter().any(|s| s.kind == "scaffold" && s.needed));
}

#[test]
fn plans_list_the_full_stack_installs() {
    let catalog = catalog::load().unwrap();
    let dir = tempfile::tempdir().unwrap();
    let ws = Workspace::new(dir.path());
    let path = finder_path();
    let argv = |args: &[&str]| args.iter().map(|s| s.to_string()).collect::<Vec<_>>();
    let api = setup::plan(catalog.get("node-api").unwrap(), &ws, &path).unwrap();
    let tools: Vec<_> = api.steps.iter().filter_map(|s| s.tool.clone()).collect();
    assert_eq!(
        tools,
        ["Node.js 22.18 or later", "Homebrew", "postgresql@18"].map(String::from)
    );
    assert!(api
        .steps
        .iter()
        .any(|s| s.tool.as_deref() == Some("postgresql@18")
            && s.argv == argv(&["brew", "install", "postgresql@18"])));
    let runs: Vec<_> = api
        .steps
        .iter()
        .filter(|s| s.kind == "run")
        .map(|s| (s.argv.clone(), s.needed))
        .collect();
    assert_eq!(
        runs,
        vec![
            (argv(&["npm", "install"]), true),
            (argv(&["sh", "scripts/db.sh", "setup"]), true),
        ]
    );
    assert!(api.steps.iter().any(|s| s.kind == "scaffold" && s.needed));
    let ts = setup::plan(catalog.get("ts-start").unwrap(), &ws, &path).unwrap();
    assert!(ts
        .steps
        .iter()
        .any(|s| s.kind == "run" && s.argv == argv(&["npm", "install"]) && s.needed));
    let react = setup::plan(catalog.get("react-ts").unwrap(), &ws, &path).unwrap();
    assert!(react
        .steps
        .iter()
        .any(|s| s.kind == "run" && s.argv == argv(&["npm", "install"]) && s.needed));
    let wasm = setup::plan(catalog.get("rust-wasm").unwrap(), &ws, &path).unwrap();
    let tools: Vec<_> = wasm.steps.iter().filter_map(|s| s.tool.clone()).collect();
    assert_eq!(
        tools,
        ["cargo", "rustup", "node", "Homebrew", "wasm-pack"].map(String::from)
    );
    assert!(wasm
        .steps
        .iter()
        .any(|s| s.tool.as_deref() == Some("wasm-pack")
            && s.argv == argv(&["brew", "install", "wasm-pack"])));
    let runs: Vec<_> = wasm
        .steps
        .iter()
        .filter(|s| s.kind == "run")
        .map(|s| s.argv.clone())
        .collect();
    assert_eq!(
        runs,
        vec![
            argv(&["rustup", "target", "add", "wasm32-unknown-unknown"]),
            argv(&["npm", "install"]),
            argv(&["wasm-pack", "build", "--target", "web", "--dev"]),
        ]
    );
    // Later parts need no installs, so they can be set up quietly.
    for id in [
        "ts-2",
        "ts-7",
        "node-api-2",
        "node-api-6",
        "react-ts-2",
        "react-ts-5",
        "rust-wasm-2",
        "rust-wasm-4",
        "rust-wasm-5",
    ] {
        let p = setup::plan(catalog.get(id).unwrap(), &ws, &path).unwrap();
        assert!(p.steps.iter().all(|s| s.kind != "run"), "{id}");
    }
}
/// Needs PyPI and the public npm registry.
#[test]
#[ignore]
fn setup_flask_and_react_live() {
    let catalog = catalog::load().unwrap();
    let dir = tempfile::tempdir().unwrap();
    let ws = Workspace::new(dir.path());
    let path = finder_path();
    setup_activity(&catalog, &ws, &path, "flask-first-app");
    setup_activity(&catalog, &ws, &path, "react-from-zero");

    let flask = dir.path().join("activities/flask-first-app");
    let out = Command::new(flask.join(".venv/bin/python"))
        .args(["-c", "import flask"])
        .current_dir(&flask)
        .env("PATH", &path)
        .output()
        .unwrap();
    assert!(
        out.status.success(),
        "{}",
        String::from_utf8_lossy(&out.stderr)
    );

    let react = dir.path().join("activities/react-from-zero");
    let out = Command::new("npx")
        .args(["vite", "build"])
        .current_dir(&react)
        .env("PATH", &path)
        .output()
        .unwrap();
    assert!(
        out.status.success(),
        "{}\n{}",
        String::from_utf8_lossy(&out.stdout),
        String::from_utf8_lossy(&out.stderr)
    );
    assert!(react.join("dist/index.html").is_file());
}
