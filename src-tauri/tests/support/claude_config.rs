//! Shared by the live Claude tests: the settings they run with, and
//! snapshots of the user's Claude configuration and of a folder Claude
//! reads, so a test can assert that neither changed. `~/.claude.json` is
//! Claude's own state file (it changes on every run), so only its
//! `mcpServers` entries are compared.
use std::collections::BTreeMap;
use std::path::Path;

use hobby_hub_lib::claude::ClaudeEnv;
use hobby_hub_lib::env_path;
use hobby_hub_lib::keychain::{KeychainStore, SecretStore};
use hobby_hub_lib::settings::{self, ClaudeMode, Settings};
use hobby_hub_lib::update::sha256_file;

/// `HOBBYHUB_LIVE_SETTINGS` names a settings.json to run with (for example
/// the user's own); without it the defaults are used.
pub fn live_settings() -> Settings {
    match std::env::var("HOBBYHUB_LIVE_SETTINGS") {
        Ok(p) => {
            let s = settings::load(Path::new(&p)).unwrap();
            s.validate().unwrap_or_else(|e| panic!("{p}: {e}"));
            s
        }
        Err(_) => Settings::default(),
    }
}

/// How the app would start Claude with `live_settings()`.
pub fn live_env() -> ClaudeEnv {
    let s = live_settings();
    let key = match s.claude.mode {
        ClaudeMode::ApiKey => KeychainStore::default().get().unwrap(),
        ClaudeMode::ClaudeCode => None,
    };
    ClaudeEnv::new(
        env_path::resolved_path(),
        s.claude.program.as_deref(),
        s.claude.mode,
        key,
        &s.local.sign_in_hint,
    )
}

/// The learner paragraph from `live_settings()`.
pub fn live_learner() -> String {
    settings::learner_profile(&live_settings().profile)
}

pub type Snapshot = BTreeMap<String, String>;

fn add_file(snap: &mut Snapshot, path: &Path) {
    if path.is_file() {
        snap.insert(path.display().to_string(), sha256_file(path).unwrap());
    }
}

fn add_tree(snap: &mut Snapshot, dir: &Path) {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    for entry in entries {
        let p = entry.unwrap().path();
        if p.is_dir() {
            add_tree(snap, &p);
        } else {
            add_file(snap, &p);
        }
    }
}

/// JSON with object keys sorted at every level.
fn canonical(v: &serde_json::Value) -> String {
    match v {
        serde_json::Value::Object(m) => {
            let sorted: BTreeMap<&String, String> =
                m.iter().map(|(k, v)| (k, canonical(v))).collect();
            let inner: Vec<String> = sorted
                .iter()
                .map(|(k, v)| format!("{}:{v}", serde_json::to_string(k).unwrap()))
                .collect();
            format!("{{{}}}", inner.join(","))
        }
        serde_json::Value::Array(a) => {
            format!(
                "[{}]",
                a.iter().map(canonical).collect::<Vec<_>>().join(",")
            )
        }
        other => other.to_string(),
    }
}

/// settings, CLAUDE.md, rules/agents/commands and the MCP servers in
/// ~/.claude.json (top level and per project).
pub fn config() -> Snapshot {
    let home = dirs::home_dir().unwrap();
    let c = home.join(".claude");
    let mut snap = Snapshot::new();
    for f in ["settings.json", "settings.local.json", "CLAUDE.md"] {
        add_file(&mut snap, &c.join(f));
    }
    for d in ["rules", "agents", "commands"] {
        add_tree(&mut snap, &c.join(d));
    }
    let text = std::fs::read_to_string(home.join(".claude.json")).unwrap();
    let state: serde_json::Value = serde_json::from_str(&text).unwrap();
    snap.insert("mcpServers".into(), canonical(&state["mcpServers"]));
    if let Some(projects) = state["projects"].as_object() {
        for (path, p) in projects {
            // Claude adds an entry with empty mcpServers for each new folder
            // it runs in; only servers someone configured count.
            let servers = p.get("mcpServers").and_then(|m| m.as_object());
            if servers.is_some_and(|m| !m.is_empty()) {
                snap.insert(
                    format!("projects[{path}].mcpServers"),
                    canonical(&p["mcpServers"]),
                );
            }
        }
    }
    snap
}

/// Every file under `dir` with its sha256.
pub fn folder(dir: &Path) -> Snapshot {
    let mut snap = Snapshot::new();
    add_tree(&mut snap, dir);
    snap
}

/// Fails with the keys that differ.
pub fn assert_same(before: &Snapshot, after: &Snapshot, what: &str) {
    let changed: Vec<&String> = before
        .keys()
        .chain(after.keys())
        .filter(|k| before.get(*k) != after.get(*k))
        .collect();
    assert!(changed.is_empty(), "{what} changed: {changed:?}");
}
