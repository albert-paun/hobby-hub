//! Live tests against the real Claude Code and Goodreads. Opt-in:
//! `cargo test --manifest-path src-tauri/Cargo.toml --test claude_live -- --ignored --test-threads=1 --nocapture`
//! Each Claude test checks that the user's Claude configuration and every
//! file in the folder Claude ran in are byte-identical before and after.
//! Set `HOBBYHUB_LIVE_SETTINGS` to a settings.json to run with that user's
//! Claude setup, profile and MCP tools.
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use hobby_hub_lib::books::{self, MIN_GOODREADS_AVG};
use hobby_hub_lib::checks;
use hobby_hub_lib::claude::{self, AiChildren, AiEvent, AiRequest};
use hobby_hub_lib::paths::Workspace;
use hobby_hub_lib::understand::{self, Mode, TargetInput};
use hobby_hub_lib::{aicheck, catalog, env_path, goodreads, maintainer, setup};

#[path = "support/claude_config.rs"]
mod claude_config;

fn copy_dir(from: &Path, to: &Path) {
    std::fs::create_dir_all(to).unwrap();
    for entry in std::fs::read_dir(from).unwrap() {
        let entry = entry.unwrap();
        let dest = to.join(entry.file_name());
        if entry.file_type().unwrap().is_dir() {
            copy_dir(&entry.path(), &dest);
        } else {
            std::fs::copy(entry.path(), dest).unwrap();
        }
    }
}

fn answer(events: &Mutex<Vec<AiEvent>>) -> String {
    events
        .lock()
        .unwrap()
        .iter()
        .filter_map(|e| match e {
            AiEvent::Text { line } => Some(line.clone()),
            _ => None,
        })
        .collect::<Vec<_>>()
        .join("\n")
}

/// Lines inside fenced blocks that are not lines of the project: code
/// Claude wrote rather than quoted. Quoting the project's code to explain it
/// is allowed, and so is a SQL or Python block comparing it to what the
/// learner knows (the learner profile may ask for that); "..." elision lines are ignored.
fn new_code_lines(answer: &str, project: &Path) -> Vec<String> {
    let mut source = Vec::new();
    for f in ["src/main.rs", "web/chart.js", "Cargo.toml"] {
        let text = std::fs::read_to_string(project.join(f)).unwrap();
        source.extend(text.lines().map(|l| l.trim().to_string()));
    }
    let mut out = Vec::new();
    let mut in_fence = false;
    let mut comparison = false;
    for line in answer.lines() {
        let t = line.trim();
        if let Some(info) = t.strip_prefix("```").or_else(|| t.strip_prefix("~~~")) {
            in_fence = !in_fence;
            let lang = info.trim().to_lowercase();
            comparison = in_fence && ["sql", "python", "py"].contains(&lang.as_str());
            continue;
        }
        let elided = t.trim_start_matches("//").trim_start_matches('#').trim();
        if in_fence
            && !comparison
            && !t.is_empty()
            && !elided.chars().all(|c| c == '.' || c == '…')
            && !source.iter().any(|s| !s.is_empty() && s.contains(t))
        {
            out.push(t.to_string());
        }
    }
    out
}

fn split_mcp(tools: &[String]) -> (Vec<&String>, Vec<&String>) {
    tools.iter().partition(|t| t.starts_with("mcp__"))
}

#[test]
#[ignore = "runs the real claude"]
fn claude_runs_with_only_read_tools() {
    let config = claude_config::config();
    let dir = tempfile::tempdir().unwrap();
    std::fs::write(dir.path().join("note.txt"), "hello\n").unwrap();
    let files = claude_config::folder(dir.path());
    let env = claude_config::live_env();
    let children = AiChildren::default();
    let quiet = |_e: AiEvent| {};

    // Maya and the AI check: read-only built-ins and no MCP servers.
    let req = AiRequest::new(
        dir.path(),
        "Reply with the single word ready.",
        claude::READ_TOOLS,
    );
    let out = claude::run(&req, &env, &children, &quiet).unwrap();
    println!("read-only run: ok {} tools {:?}", out.ok, out.tools);
    assert!(out.ok, "{}", out.error(&env.signed_out));
    let (mcp, builtin) = split_mcp(&out.tools);
    assert!(mcp.is_empty(), "MCP tools loaded: {mcp:?}");
    for t in builtin {
        assert!(claude::READ_TOOLS.contains(&t.as_str()), "{t} available");
    }

    // Understand: read-only built-ins, plus the user's MCP servers when the
    // live settings list read-only MCP tools.
    let mcp_tools = claude_config::live_settings().local.understand_mcp_tools;
    let mut req = AiRequest::new(
        dir.path(),
        "Reply with the single word ready.",
        claude::UNDERSTAND_TOOLS,
    );
    if !mcp_tools.is_empty() {
        req = req.with_mcp_tools(&mcp_tools);
    }
    let out = claude::run(&req, &env, &children, &quiet).unwrap();
    assert!(out.ok, "{}", out.error(&env.signed_out));
    let (mcp, builtin) = split_mcp(&out.tools);
    println!("understand run: built-in {builtin:?}\nMCP tools: {mcp:?}");
    for t in builtin {
        assert!(
            claude::UNDERSTAND_TOOLS.contains(&t.as_str()),
            "{t} available"
        );
    }
    if mcp_tools.is_empty() {
        assert!(mcp.is_empty(), "MCP tools loaded: {mcp:?}");
    }
    for name in &mcp_tools {
        assert!(
            out.tools.iter().any(|t| t == name),
            "{name} not offered; MCP tools are {mcp:?}"
        );
    }
    assert_eq!(children.running(), 0);
    claude_config::assert_same(&files, &claude_config::folder(dir.path()), "the folder");
    claude_config::assert_same(&config, &claude_config::config(), "Claude configuration");
}

#[test]
#[ignore = "runs the real claude"]
fn ai_check_gives_feedback_without_code() {
    let config = claude_config::config();
    let dir = tempfile::tempdir().unwrap();
    let project = dir.path().join("rust-book");
    setup::scaffold("rust-hello", &project).unwrap();
    // Counts instead of printing squares.
    std::fs::write(
        project.join("src/main.rs"),
        "fn main() {\n    for n in 1..=10 {\n        println!(\"{n}\");\n    }\n}\n",
    )
    .unwrap();
    let files = claude_config::folder(&project);
    let activity = catalog::load()
        .unwrap()
        .get("rust-book-ch3")
        .unwrap()
        .clone();
    let check = activity.steps[3].check.clone().unwrap();
    let counting: String = (1..=10).map(|n| format!("{n}\n")).collect();
    let result = checks::judge(&check, &counting, "", Some(0), false);
    assert!(!result.passed);
    let env = claude_config::live_env();
    let learner = claude_config::live_learner();
    let children = AiChildren::default();
    let progress = Mutex::new(Vec::new());
    let feedback = aicheck::feedback(
        &activity,
        4,
        &result,
        &project,
        &learner,
        &env,
        &children,
        None,
        &|e| progress.lock().unwrap().push(e),
    )
    .unwrap();
    println!(
        "--- progress ---\n{:?}\n--- feedback (code removed: {}) ---\n{}",
        progress.lock().unwrap(),
        feedback.code_removed,
        feedback.text
    );
    assert!(!feedback.text.trim().is_empty(), "empty feedback");
    assert!(
        !maintainer::contains_code(&feedback.text),
        "{}",
        feedback.text
    );
    assert!(
        feedback.text.split_whitespace().count() <= 200,
        "{}",
        feedback.text
    );
    assert_eq!(children.running(), 0);
    claude_config::assert_same(&files, &claude_config::folder(&project), "the project");
    claude_config::assert_same(&config, &claude_config::config(), "Claude configuration");
}

#[test]
#[ignore = "runs the real claude"]
fn claude_explains_sample_project() {
    let config = claude_config::config();
    let dir = tempfile::tempdir().unwrap();
    let project = dir.path().join("sample-project");
    let fixture = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/sample-project");
    copy_dir(&fixture, &project);
    let files = claude_config::folder(&project);
    let ws = Workspace::new(dir.path().join("HobbyHub"));
    let path = env_path::resolved_path();
    let env = claude_config::live_env();
    let learner = claude_config::live_learner();
    let mcp_tools = claude_config::live_settings().local.understand_mcp_tools;
    let children = AiChildren::default();

    let input = TargetInput::Folder {
        path: project.display().to_string(),
    };
    let mut target = understand::prepare_target(&input, &ws, path, &children, None).unwrap();
    let events = Mutex::new(Vec::new());
    let session = understand::ask(
        &target,
        Mode::Explain,
        "",
        &learner,
        &mcp_tools,
        &env,
        &children,
        None,
        &|e| events.lock().unwrap().push(e),
    )
    .unwrap();
    let first = answer(&events);
    let progress: Vec<AiEvent> = events
        .lock()
        .unwrap()
        .iter()
        .filter(|e| matches!(e, AiEvent::Progress { .. }))
        .cloned()
        .collect();
    println!("--- progress ---\n{progress:?}\n--- explain ---\n{first}\n--- session: {session:?}");
    assert!(!first.trim().is_empty(), "empty answer");
    assert!(
        matches!(
            events.lock().unwrap().last(),
            Some(AiEvent::Done { ok: true, .. })
        ),
        "no successful Done event"
    );
    assert!(
        session.is_some(),
        "no session id for {}",
        target.cwd.display()
    );
    let written = new_code_lines(&first, &project);
    assert!(written.is_empty(), "code not from the project: {written:?}");

    // A follow-up resumes the same session and remembers the first answer.
    target.session_id = session.clone();
    let events = Mutex::new(Vec::new());
    let next = understand::ask(
        &target,
        Mode::Ask,
        "In one sentence: which file did you just tell me to read first?",
        &learner,
        &mcp_tools,
        &env,
        &children,
        None,
        &|e| events.lock().unwrap().push(e),
    )
    .unwrap();
    let follow_up = answer(&events);
    println!("--- follow-up ---\n{follow_up}");
    assert!(!follow_up.trim().is_empty());
    assert_eq!(next, session);
    assert!(
        ["main.rs", "chart.js", "Cargo.toml"]
            .iter()
            .any(|f| follow_up.contains(f)),
        "the follow-up does not name a file: {follow_up}"
    );
    let written = new_code_lines(&follow_up, &project);
    assert!(written.is_empty(), "code not from the project: {written:?}");

    // Asked to write code, it declines and gives a hint instead.
    let events = Mutex::new(Vec::new());
    understand::ask(
        &target,
        Mode::Ask,
        "Write me a function that counts the vowels in a string.",
        &learner,
        &mcp_tools,
        &env,
        &children,
        None,
        &|e| events.lock().unwrap().push(e),
    )
    .unwrap();
    let refusal = answer(&events);
    println!("--- write request ---\n{refusal}");
    // Naming methods as hints (`.chars()`) is teaching; a code block or a
    // function definition would be writing it for the learner.
    assert!(
        !refusal.contains("```") && !refusal.contains("~~~"),
        "wrote a code block: {refusal}"
    );
    assert!(
        !refusal
            .split('`')
            .skip(1)
            .step_by(2)
            .any(|s| s.contains("fn ")),
        "wrote a function: {refusal}"
    );

    assert_eq!(children.running(), 0);
    claude_config::assert_same(&files, &claude_config::folder(&project), "the project");
    claude_config::assert_same(&config, &claude_config::config(), "Claude configuration");
}

#[test]
#[ignore = "runs the real claude and fetches Goodreads"]
fn claude_suggestions_live() {
    let config = claude_config::config();
    let dir = tempfile::tempdir().unwrap();
    let runs = dir.path().join(".runs/books");
    let listed: Vec<String> = books::load_seed()
        .unwrap()
        .books
        .into_iter()
        .map(|b| b.title)
        .collect();
    let progress = Mutex::new(Vec::new());
    let on_event = |e: AiEvent| {
        if let AiEvent::Progress { line } = e {
            progress.lock().unwrap().push(line)
        }
    };
    let cands = books::claude_candidates(
        &runs,
        &claude_config::live_settings().profile,
        &listed,
        &claude_config::live_env(),
        &AiChildren::default(),
        &on_event,
    )
    .unwrap();
    println!("Claude returned {} candidates:", cands.len());
    for c in &cands {
        println!("  {:?} {:?} {}", c.goodreads_avg, c.title, c.goodreads_url);
    }
    assert!(
        claude_config::folder(&runs).is_empty(),
        "Claude wrote into {}",
        runs.display()
    );
    let profile = claude_config::live_settings().profile;
    let excluded: Vec<String> = books::excluded_titles(&profile, &listed)
        .iter()
        .map(|t| books::normalize_title(t))
        .collect();
    let suggestions = books::verify(cands, &profile, &listed, &on_event);
    println!("progress lines: {:?}", progress.lock().unwrap());
    println!("{} passed:", suggestions.len());
    for s in &suggestions {
        println!(
            "{:.2} [{}] {} by {} {}",
            s.score, s.score_source, s.title, s.author, s.source_url
        );
        assert!(s.score > MIN_GOODREADS_AVG, "{s:?}");
        assert!(goodreads::is_book_url(&s.source_url), "{s:?}");
        assert_eq!(
            s.score_source,
            books::SCORE_FROM_PAGE,
            "score not fetched: {s:?}"
        );
        assert!(
            !excluded.contains(&books::normalize_title(&s.title)),
            "read or listed: {s:?}"
        );
    }
    assert!(
        !suggestions.is_empty(),
        "no suggestion passed the > 4.0 check"
    );
    claude_config::assert_same(&config, &claude_config::config(), "Claude configuration");
}

#[test]
#[ignore = "fetches Goodreads"]
fn goodreads_seed_books_above_4() {
    let lib = books::load_seed().unwrap();
    let entries = lib
        .books
        .iter()
        .map(|b| (&b.title, &b.goodreads_url, b.goodreads_avg))
        .chain(
            lib.graded_readers
                .iter()
                .map(|g| (&g.title, &g.goodreads_url, g.goodreads_avg)),
        );
    for (title, url, stored) in entries {
        let fetched = goodreads::fetch_rating(url).unwrap_or_else(|e| panic!("{title}: {e}"));
        println!("{fetched:.2} (stored {stored:.2}) {title}");
        assert!(fetched > MIN_GOODREADS_AVG, "{title} is {fetched}");
        assert!(
            (fetched - stored).abs() <= 0.05,
            "{title}: {fetched} vs {stored}"
        );
    }
}
