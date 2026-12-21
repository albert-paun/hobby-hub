//! Runs Claude Code (`claude -p`) with the user's own configuration, read-only.
//! Nothing here passes settings, an MCP config, an agent or a model, so the
//! user's `~/.claude` setup loads exactly as in their terminal. Every run
//! passes `--setting-sources user`: `-p` skips the workspace trust dialog, so
//! without it a cloned repository's own `.claude/settings.json` (hooks, `env`)
//! would load. Managed settings still apply. Only the PATH
//! is added (Finder-launched apps lack it), plus `ANTHROPIC_API_KEY` when the
//! user chose an API key; HOME and the rest are inherited. The app never
//! writes any Claude file.
//!
//! Every run passes `--permission-mode dontAsk`: a user's settings may default
//! to `auto`, which could approve edits, and dontAsk refuses any tool that is
//! not in `--allowedTools`. `--tools` also limits the built-in tools to reading
//! and searching. The prompt goes on stdin because `--tools` and
//! `--allowedTools` take several values and would swallow a trailing prompt.
use std::collections::VecDeque;
use std::io::{BufRead, BufReader, Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

use serde::Serialize;
use serde_json::Value;

use crate::procs::{self, Ended};
use crate::settings::ClaudeMode;

pub const PROGRAM: &str = "claude";

/// Read-only built-in tools for "Understand my code".
pub const UNDERSTAND_TOOLS: &[&str] = &["Read", "Grep", "Glob", "WebSearch", "WebFetch"];

/// Book suggestions only need to search and read web pages.
pub const BOOKS_TOOLS: &[&str] = &["WebSearch", "WebFetch"];

/// Maya, the pretend maintainer, and the AI check read the folder only.
pub const READ_TOOLS: &[&str] = &["Read", "Grep", "Glob"];

/// Flags that would override the user's configuration or loosen permissions.
pub const FORBIDDEN_FLAGS: &[&str] = &[
    "--bare",
    "--restricted",
    "--safe-mode",
    "--settings",
    "--mcp-config",
    "--agent",
    "--agents",
    "--dangerously-skip-permissions",
    "--allow-dangerously-skip-permissions",
    "--model",
];

pub const SIGNED_OUT: &str =
    "Claude Code is not signed in. Open Terminal, run claude, sign in, then try again.";
pub const KEY_REFUSED: &str = "Your Anthropic API key was refused. Check it in Settings.";
pub const NO_KEY: &str =
    "Add your Anthropic API key in Settings, or switch to Claude Code with your own sign-in.";

/// How to start `claude` for this user.
#[derive(Clone)]
pub struct ClaudeEnv {
    /// The PATH the child gets.
    pub path: String,
    /// `claude` (found on `path`) or an absolute path the user chose.
    pub program: PathBuf,
    pub mode: ClaudeMode,
    /// Only in API key mode; passed as `ANTHROPIC_API_KEY` to the child only.
    pub api_key: Option<String>,
    /// What to say when Claude is signed out or the key is refused.
    pub signed_out: String,
}

/// Never prints the key.
impl std::fmt::Debug for ClaudeEnv {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("ClaudeEnv")
            .field("path", &self.path)
            .field("program", &self.program)
            .field("mode", &self.mode)
            .field("api_key", &self.api_key.as_ref().map(|_| "<hidden>"))
            .finish()
    }
}

impl ClaudeEnv {
    /// `claude` on `path`, the user's own sign-in, no key.
    pub fn from_path(path: &str) -> Self {
        ClaudeEnv {
            path: path.to_string(),
            program: PathBuf::from(PROGRAM),
            mode: ClaudeMode::ClaudeCode,
            api_key: None,
            signed_out: SIGNED_OUT.to_string(),
        }
    }

    /// From the user's settings. `sign_in_hint` replaces the default
    /// signed-out message when set.
    pub fn new(
        path: &str,
        program: Option<&str>,
        mode: ClaudeMode,
        api_key: Option<String>,
        sign_in_hint: &str,
    ) -> Self {
        let signed_out = if !sign_in_hint.trim().is_empty() {
            sign_in_hint.trim().to_string()
        } else if mode == ClaudeMode::ApiKey {
            KEY_REFUSED.to_string()
        } else {
            SIGNED_OUT.to_string()
        };
        ClaudeEnv {
            path: path.to_string(),
            program: program.map_or_else(|| PathBuf::from(PROGRAM), PathBuf::from),
            mode,
            api_key: if mode == ClaudeMode::ApiKey {
                api_key
            } else {
                None
            },
            signed_out,
        }
    }

    /// `text` with the API key (and anything shaped like one) hidden.
    pub fn redact(&self, text: &str) -> String {
        static KEYISH: OnceLock<regex::Regex> = OnceLock::new();
        let re = KEYISH
            .get_or_init(|| regex::Regex::new(r"sk-ant-[A-Za-z0-9_\-]{6,}").expect("valid regex"));
        let mut out = text.to_string();
        if let Some(key) = self.api_key.as_deref().filter(|k| !k.is_empty()) {
            out = out.replace(key, "[API key hidden]");
        }
        re.replace_all(&out, "[API key hidden]").into_owned()
    }
}

pub const TIMEOUT: Duration = Duration::from_secs(10 * 60);
const STATUS_TIMEOUT: Duration = Duration::from_secs(15);
const TAIL_LINES: usize = 20;

#[derive(Debug, Clone, PartialEq)]
pub enum Session {
    /// One-shot run: nothing is kept (`--no-session-persistence`).
    None,
    /// First turn of a conversation, under this new id (`--session-id`).
    New(String),
    /// A later turn (`--resume`).
    Resume(String),
}

#[derive(Debug, Clone)]
pub struct AiRequest {
    pub cwd: PathBuf,
    pub prompt: String,
    /// Built-in tools Claude may see (`--tools`).
    pub tools: Vec<String>,
    /// Tools that run without asking (`--allowedTools`); everything else is
    /// refused by dontAsk.
    pub allowed: Vec<String>,
    /// Load the user's MCP servers. Off means `--strict-mcp-config` (none at
    /// all).
    pub mcp: bool,
    pub session: Session,
    /// Cancel key; `None` gets a fresh one.
    pub run_id: Option<String>,
}

impl AiRequest {
    /// A one-shot run with `tools` both visible and allowed and no MCP.
    pub fn new(cwd: impl Into<PathBuf>, prompt: impl Into<String>, tools: &[&str]) -> Self {
        let tools: Vec<String> = tools.iter().map(|t| t.to_string()).collect();
        AiRequest {
            cwd: cwd.into(),
            prompt: prompt.into(),
            allowed: tools.clone(),
            tools,
            mcp: false,
            session: Session::None,
            run_id: None,
        }
    }

    /// Load the user's MCP servers and allow these MCP tools as well.
    pub fn with_mcp_tools<S: AsRef<str>>(mut self, mcp_tools: &[S]) -> Self {
        self.mcp = true;
        self.allowed
            .extend(mcp_tools.iter().map(|t| t.as_ref().to_string()));
        self
    }
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum AiEvent {
    /// One line of the answer.
    Text { line: String },
    /// What Claude is doing right now ("Reading src/main.rs").
    Progress { line: String },
    Done {
        ok: bool,
        exit_code: Option<i32>,
        stderr_tail: String,
    },
}

/// What a finished run produced.
#[derive(Debug, Clone)]
pub struct AiOutput {
    pub ok: bool,
    pub exit_code: Option<i32>,
    /// The final answer (the `result` event), or all answer text when the
    /// run ended without one.
    pub result: String,
    pub session_id: Option<String>,
    /// Tool names from the init event (built-ins and MCP).
    pub tools: Vec<String>,
    /// Last stderr lines and non-JSON stdout lines.
    pub stderr_tail: String,
}

impl AiOutput {
    /// The message to show when the run failed; `signed_out` is
    /// `ClaudeEnv::signed_out`.
    pub fn error(&self, signed_out: &str) -> String {
        let msg = failure_message(&self.stderr_tail, &self.result, signed_out);
        if msg.trim().is_empty() {
            format!("Claude Code exited with {:?}", self.exit_code)
        } else {
            msg
        }
    }
}

/// `-p --output-format stream-json --verbose --permission-mode dontAsk
/// --permission-prompts none --setting-sources user --tools=<csv> --allowedTools=<csv>
/// [--strict-mcp-config] [--no-session-persistence | --session-id <id> |
/// --resume <id>]`. The prompt is not here: it goes on stdin.
pub fn build_args(req: &AiRequest) -> Vec<String> {
    let mut args: Vec<String> = [
        "-p",
        "--output-format",
        "stream-json",
        "--verbose",
        "--permission-mode",
        "dontAsk",
        "--permission-prompts",
        "none",
        "--setting-sources",
        "user",
    ]
    .iter()
    .map(|s| s.to_string())
    .collect();
    args.push(format!("--tools={}", req.tools.join(",")));
    args.push(format!("--allowedTools={}", req.allowed.join(",")));
    if !req.mcp {
        args.push("--strict-mcp-config".to_string());
    }
    match &req.session {
        Session::None => args.push("--no-session-persistence".to_string()),
        Session::New(id) => {
            args.push("--session-id".to_string());
            args.push(id.clone());
        }
        Session::Resume(id) => {
            args.push("--resume".to_string());
            args.push(id.clone());
        }
    }
    args
}

/// A new conversation id (uuid v4, the form `--session-id` expects).
pub fn new_session_id() -> String {
    uuid::Uuid::new_v4().to_string()
}

/// Running claude processes by run id, so Cancel stops one run and app exit
/// stops all; each whole process group goes, MCP servers included.
pub type AiChildren = crate::procs::Children;

/// Runs `env.program` directly (no shell). The key, when there is one, goes
/// only into this child's environment.
fn claude_command(cwd: &Path, env: &ClaudeEnv) -> Command {
    let mut cmd = Command::new(&env.program);
    cmd.current_dir(cwd).env("PATH", &env.path);
    if let Some(key) = &env.api_key {
        cmd.env("ANTHROPIC_API_KEY", key);
    }
    procs::own_group(&mut cmd);
    cmd
}

fn push_tail(tail: &Mutex<VecDeque<String>>, line: &str) {
    if let Ok(mut t) = tail.lock() {
        if t.len() == TAIL_LINES {
            t.pop_front();
        }
        t.push_back(line.to_string());
    }
}

/// True when the text looks like a sign-in or credentials failure.
pub fn is_sign_in_failure(text: &str) -> bool {
    static RE: OnceLock<regex::Regex> = OnceLock::new();
    let re = RE.get_or_init(|| {
        regex::Regex::new(
            r"(?i)credential|expired|not logged in|/login|invalid api key|authenticat|unauthori[sz]ed|\b40[13]\b",
        )
        .expect("valid regex")
    });
    re.is_match(text)
}

/// The message for a failed run: `signed_out` when the output points at
/// expired credentials, else Claude's own words.
pub fn failure_message(stderr_tail: &str, result: &str, signed_out: &str) -> String {
    let both = format!("{stderr_tail}\n{result}");
    if is_sign_in_failure(&both) {
        return signed_out.to_string();
    }
    if !result.trim().is_empty() {
        result.trim().to_string()
    } else {
        stderr_tail.trim().to_string()
    }
}

fn short(s: &str, max: usize) -> String {
    let s = s.trim();
    if s.chars().count() <= max {
        s.to_string()
    } else {
        let cut: String = s.chars().take(max).collect();
        format!("{cut}…")
    }
}

/// `path` shown relative to `cwd` when it is inside it.
fn relative(path: &str, cwd: &Path) -> String {
    let p = Path::new(path);
    let canon = cwd.canonicalize().unwrap_or_else(|_| cwd.to_path_buf());
    for base in [cwd, canon.as_path()] {
        if let Ok(rest) = p.strip_prefix(base) {
            let rest = rest.display().to_string();
            return if rest.is_empty() { ".".into() } else { rest };
        }
    }
    path.to_string()
}

/// `host/path` of a URL, for progress lines.
fn host_path(url: &str) -> String {
    let rest = url.split_once("://").map_or(url, |(_, r)| r);
    short(rest.split(['?', '#']).next().unwrap_or(rest), 80)
}

/// A readable line for one tool call.
pub fn describe_tool(name: &str, input: &Value, cwd: &Path) -> String {
    let s = |k: &str| input.get(k).and_then(Value::as_str).unwrap_or_default();
    match name {
        "Read" => format!("Reading {}", relative(s("file_path"), cwd)),
        "Grep" => format!("Searching for {}", short(s("pattern"), 60)),
        "Glob" => format!("Looking for files matching {}", short(s("pattern"), 60)),
        "WebFetch" => format!("Fetching {}", host_path(s("url"))),
        "WebSearch" => format!("Searching the web: {}", short(s("query"), 80)),
        _ => {
            let tool = name.rsplit("__").next().unwrap_or(name);
            let what = ["query", "url", "searchQuery", "q"]
                .iter()
                .map(|k| s(k))
                .find(|v| !v.is_empty());
            match what {
                Some(q) => format!("Using {tool}: {}", short(q, 80)),
                None => format!("Using {tool}"),
            }
        }
    }
}

/// What the stream told us so far.
#[derive(Default)]
struct Stream {
    session_id: Option<String>,
    tools: Vec<String>,
    text: String,
    result: Option<String>,
    is_error: bool,
}

/// Handle one stdout line of `--output-format stream-json`. Returns false
/// when the line is not JSON (kept for the error tail).
fn handle_line(
    line: &str,
    cwd: &Path,
    st: &mut Stream,
    on_event: &(dyn Fn(AiEvent) + Sync),
) -> bool {
    let Ok(v) = serde_json::from_str::<Value>(line) else {
        return false;
    };
    let session = v.get("session_id").and_then(Value::as_str);
    match v.get("type").and_then(Value::as_str) {
        Some("system") if v.get("subtype").and_then(Value::as_str) == Some("init") => {
            st.session_id = session.map(String::from);
            st.tools = v
                .get("tools")
                .and_then(Value::as_array)
                .map(|a| {
                    a.iter()
                        .filter_map(Value::as_str)
                        .map(String::from)
                        .collect()
                })
                .unwrap_or_default();
        }
        Some("assistant") => {
            let blocks = v
                .pointer("/message/content")
                .and_then(Value::as_array)
                .cloned()
                .unwrap_or_default();
            for b in blocks {
                match b.get("type").and_then(Value::as_str) {
                    Some("text") => {
                        let text = b.get("text").and_then(Value::as_str).unwrap_or_default();
                        if text.trim().is_empty() {
                            continue;
                        }
                        if !st.text.is_empty() {
                            st.text.push('\n');
                            on_event(AiEvent::Text {
                                line: String::new(),
                            });
                        }
                        for l in text.lines() {
                            st.text.push_str(l);
                            st.text.push('\n');
                            on_event(AiEvent::Text {
                                line: l.to_string(),
                            });
                        }
                    }
                    Some("tool_use") => {
                        let name = b.get("name").and_then(Value::as_str).unwrap_or_default();
                        let input = b.get("input").cloned().unwrap_or(Value::Null);
                        on_event(AiEvent::Progress {
                            line: describe_tool(name, &input, cwd),
                        });
                    }
                    _ => {}
                }
            }
        }
        Some("result") => {
            st.result = v.get("result").and_then(Value::as_str).map(String::from);
            st.is_error = v.get("is_error").and_then(Value::as_bool).unwrap_or(false);
            if let Some(s) = session {
                st.session_id = Some(s.to_string());
            }
        }
        _ => {}
    }
    true
}

/// Run one prompt, streaming events; always ends with `Done`.
pub fn run(
    req: &AiRequest,
    env: &ClaudeEnv,
    children: &AiChildren,
    on_event: &(dyn Fn(AiEvent) + Sync),
) -> Result<AiOutput, String> {
    run_with_timeout(req, env, children, TIMEOUT, on_event)
}

/// Like `run`; everything that leaves here (events, result, errors) has
/// the API key hidden.
pub fn run_with_timeout(
    req: &AiRequest,
    env: &ClaudeEnv,
    children: &AiChildren,
    timeout: Duration,
    on_event: &(dyn Fn(AiEvent) + Sync),
) -> Result<AiOutput, String> {
    let on_event = &|e: AiEvent| {
        on_event(match e {
            AiEvent::Text { line } => AiEvent::Text {
                line: env.redact(&line),
            },
            AiEvent::Progress { line } => AiEvent::Progress {
                line: env.redact(&line),
            },
            AiEvent::Done {
                ok,
                exit_code,
                stderr_tail,
            } => AiEvent::Done {
                ok,
                exit_code,
                stderr_tail: env.redact(&stderr_tail),
            },
        })
    };
    let done = |ok: bool, exit_code: Option<i32>, stderr_tail: String| {
        on_event(AiEvent::Done {
            ok,
            exit_code,
            stderr_tail,
        })
    };
    let spawned = claude_command(&req.cwd, env)
        .args(build_args(req))
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn();
    let mut child = match spawned {
        Ok(c) => c,
        Err(e) => {
            let msg = format!(
                "could not start {}: {e}. Is Claude Code installed?",
                env.program.display()
            );
            done(false, None, msg.clone());
            return Err(msg);
        }
    };
    let stdin = child.stdin.take();
    let stdout = child.stdout.take();
    let stderr = child.stderr.take();
    let id = match children.insert(req.run_id.as_deref(), child) {
        Ok(id) => id,
        Err(e) => {
            done(false, None, e.clone());
            return Err(e);
        }
    };
    let stream = Mutex::new(Stream::default());
    let tail = Mutex::new(VecDeque::new());
    let status = std::thread::scope(|s| {
        s.spawn(|| {
            if let Some(mut w) = stdin {
                let _ = w.write_all(req.prompt.as_bytes());
                // Dropping `w` closes stdin, so claude starts.
            }
        });
        let out = s.spawn(|| {
            if let Some(o) = stdout {
                for line in BufReader::new(o).lines().map_while(Result::ok) {
                    if line.trim().is_empty() {
                        continue;
                    }
                    let json = match stream.lock() {
                        Ok(mut st) => handle_line(&line, &req.cwd, &mut st, on_event),
                        Err(_) => false,
                    };
                    if !json {
                        push_tail(&tail, &line);
                    }
                }
            }
        });
        let err = s.spawn(|| {
            if let Some(e) = stderr {
                for line in BufReader::new(e).lines().map_while(Result::ok) {
                    if !line.trim().is_empty() {
                        push_tail(&tail, &line);
                    }
                }
            }
        });
        let ended = children.wait(&id, Some(timeout));
        let _ = out.join();
        let _ = err.join();
        match ended {
            Ok(Ended::Exited(status)) => Ok(status),
            Ok(Ended::Stopped) => Err("stopped".to_string()),
            Ok(Ended::TimedOut) => Err(format!(
                "Claude took longer than {} minutes and was stopped",
                timeout.as_secs() / 60
            )),
            Err(e) => Err(e),
        }
    });
    let stderr_tail = tail
        .lock()
        .map(|t| env.redact(&t.iter().cloned().collect::<Vec<_>>().join("\n")))
        .unwrap_or_default();
    let status = match status {
        Ok(s) => s,
        Err(e) => {
            done(false, None, e.clone());
            return Err(e);
        }
    };
    let st = stream.into_inner().unwrap_or_default();
    let output = AiOutput {
        ok: status.success() && !st.is_error,
        exit_code: status.code(),
        result: env.redact(&st.result.unwrap_or(st.text)),
        session_id: st.session_id,
        tools: st.tools,
        stderr_tail,
    };
    let shown_tail = if output.ok {
        output.stderr_tail.clone()
    } else {
        let msg = output.error(&env.signed_out);
        note_signed_in(msg != env.signed_out, &env.signed_out);
        msg
    };
    if output.ok {
        note_signed_in(true, &env.signed_out);
    }
    done(output.ok, output.exit_code, shown_tail);
    Ok(output)
}

/// Whether Claude Code can be used, for the frontend. Never holds the key.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct ClaudeStatus {
    pub installed: bool,
    /// `None` when `claude auth status` could not be read.
    pub signed_in: Option<bool>,
    /// What to tell the user; empty when Claude is ready.
    pub message: String,
    /// Where `claude` was found.
    pub program: Option<String>,
    pub mode: ClaudeMode,
    /// Whether a key is stored (only checked in API key mode).
    pub has_api_key: bool,
}

pub const NOT_INSTALLED: &str =
    "Claude Code is not installed, so the AI features are off. Everything else works without it.";

/// The chosen program when it is an absolute path to a file, else the
/// first file of that name in a `env.path` folder.
pub fn find_program(env: &ClaudeEnv) -> Option<PathBuf> {
    if env.program.is_absolute() {
        return env.program.is_file().then(|| env.program.clone());
    }
    env.path
        .split(':')
        .filter(|d| !d.is_empty())
        .map(|d| Path::new(d).join(&env.program))
        .find(|p| p.is_file())
}

/// Stdout of `cmd`, or None when it cannot start or runs past 15 seconds.
fn stdout_within_limit(cmd: &mut Command) -> Option<String> {
    let mut child = cmd
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .ok()?;
    let mut stdout = child.stdout.take()?;
    let reader = std::thread::spawn(move || {
        let mut out = String::new();
        let _ = stdout.read_to_string(&mut out);
        out
    });
    let started = Instant::now();
    loop {
        match child.try_wait() {
            Ok(Some(_)) => break,
            Ok(None) if started.elapsed() < STATUS_TIMEOUT => {
                std::thread::sleep(Duration::from_millis(50))
            }
            _ => {
                procs::kill_group(child);
                return None;
            }
        }
    }
    reader.join().ok()
}

/// A program the user picked must be an executable file whose `--version`
/// says it is Claude Code.
pub fn check_program(program: &Path, path: &str) -> Result<(), String> {
    use std::os::unix::fs::PermissionsExt;
    let shown = program.display();
    if !program.is_absolute() {
        return Err(format!("{shown} is not an absolute path"));
    }
    let meta = std::fs::metadata(program).map_err(|e| format!("{shown}: {e}"))?;
    if !meta.is_file() || meta.permissions().mode() & 0o111 == 0 {
        return Err(format!("{shown} is not a program"));
    }
    let mut cmd = Command::new(program);
    cmd.arg("--version")
        .current_dir(std::env::temp_dir())
        .env("PATH", path);
    procs::own_group(&mut cmd);
    match stdout_within_limit(&mut cmd) {
        Some(out) if out.contains("Claude Code") => Ok(()),
        Some(_) => Err(format!("{shown} does not look like Claude Code")),
        None => Err(format!("{shown} did not answer --version")),
    }
}

/// `loggedIn` from `claude auth status --json`.
pub fn parse_auth_status(json: &str) -> Option<bool> {
    serde_json::from_str::<Value>(json)
        .ok()?
        .get("loggedIn")?
        .as_bool()
}

fn status_message(installed: bool, signed_in: Option<bool>, signed_out: &str) -> String {
    if !installed {
        NOT_INSTALLED.to_string()
    } else if signed_in == Some(false) {
        signed_out.to_string()
    } else {
        String::new()
    }
}

/// Runs `claude auth status --json`, stopping it after 15 seconds.
fn auth_status(env: &ClaudeEnv) -> Option<bool> {
    let mut cmd = claude_command(&std::env::temp_dir(), env);
    cmd.args(["auth", "status", "--json"]);
    parse_auth_status(&stdout_within_limit(&mut cmd)?)
}

fn status_cache() -> &'static Mutex<Option<ClaudeStatus>> {
    static CACHE: OnceLock<Mutex<Option<ClaudeStatus>>> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(None))
}

/// A finished run knows better than `auth status` (which can report signed
/// in while a credential behind it has expired), so it updates the cached
/// status.
fn note_signed_in(signed_in: bool, signed_out: &str) {
    if let Ok(mut c) = status_cache().lock() {
        if let Some(s) = c.as_mut() {
            s.signed_in = Some(signed_in);
            s.message = status_message(s.installed, s.signed_in, signed_out);
        }
    }
}

/// Forget the cached status, so the next `status` checks again.
pub fn reset_status_cache() {
    if let Ok(mut c) = status_cache().lock() {
        *c = None;
    }
}

/// Whether `claude` is installed and signed in, checked once per app run and
/// updated by later runs.
pub fn status(env: &ClaudeEnv) -> ClaudeStatus {
    if let Ok(c) = status_cache().lock() {
        if let Some(s) = c.as_ref() {
            return s.clone();
        }
    }
    let program = find_program(env);
    let installed = program.is_some();
    let no_key = env.mode == ClaudeMode::ApiKey && env.api_key.is_none();
    let signed_in = match (installed, no_key) {
        (false, _) => None,
        (true, true) => Some(false),
        (true, false) => auth_status(env),
    };
    let message = if installed && no_key {
        NO_KEY.to_string()
    } else {
        status_message(installed, signed_in, &env.signed_out)
    };
    let s = ClaudeStatus {
        installed,
        signed_in,
        message,
        program: program.map(|p| p.display().to_string()),
        mode: env.mode,
        has_api_key: env.api_key.is_some(),
    };
    if let Ok(mut c) = status_cache().lock() {
        *c = Some(s.clone());
    }
    s
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::fs::PermissionsExt;

    fn understand(session: Session) -> AiRequest {
        let mut r = AiRequest::new("/tmp", "explain this", UNDERSTAND_TOOLS)
            .with_mcp_tools(&["mcp__docs__SearchDocs", "mcp__docs__ReadPage"]);
        r.session = session;
        r
    }

    const BASE: &[&str] = &[
        "-p",
        "--output-format",
        "stream-json",
        "--verbose",
        "--permission-mode",
        "dontAsk",
        "--permission-prompts",
        "none",
        "--setting-sources",
        "user",
    ];

    fn expect(rest: &[&str]) -> Vec<String> {
        BASE.iter().chain(rest).map(|s| s.to_string()).collect()
    }

    #[test]
    fn args_are_exactly_the_documented_form() {
        assert_eq!(
            build_args(&understand(Session::New("u-1".into()))),
            expect(&[
                "--tools=Read,Grep,Glob,WebSearch,WebFetch",
                "--allowedTools=Read,Grep,Glob,WebSearch,WebFetch,mcp__docs__SearchDocs,mcp__docs__ReadPage",
                "--session-id",
                "u-1",
            ])
        );
        assert_eq!(
            build_args(&understand(Session::Resume("u-1".into()))),
            expect(&[
                "--tools=Read,Grep,Glob,WebSearch,WebFetch",
                "--allowedTools=Read,Grep,Glob,WebSearch,WebFetch,mcp__docs__SearchDocs,mcp__docs__ReadPage",
                "--resume",
                "u-1",
            ])
        );
        assert_eq!(
            build_args(&AiRequest::new("/tmp", "books", BOOKS_TOOLS)),
            expect(&[
                "--tools=WebSearch,WebFetch",
                "--allowedTools=WebSearch,WebFetch",
                "--strict-mcp-config",
                "--no-session-persistence",
            ])
        );
        assert_eq!(
            build_args(&AiRequest::new("/tmp", "review", READ_TOOLS)),
            expect(&[
                "--tools=Read,Grep,Glob",
                "--allowedTools=Read,Grep,Glob",
                "--strict-mcp-config",
                "--no-session-persistence",
            ])
        );
    }

    #[test]
    fn no_config_overriding_flags_write_tools_or_prompt_in_argv() {
        let reqs = [
            understand(Session::None),
            understand(Session::New("u-1".into())),
            understand(Session::Resume("u-1".into())),
            AiRequest::new("/tmp", "explain this", BOOKS_TOOLS),
            AiRequest::new("/tmp", "explain this", READ_TOOLS),
        ];
        for r in reqs {
            let args = build_args(&r);
            let mode = args.iter().position(|a| a == "--permission-mode").unwrap();
            assert_eq!(args[mode + 1], "dontAsk");
            for flag in FORBIDDEN_FLAGS {
                assert!(
                    !args
                        .iter()
                        .any(|a| a == flag || a.starts_with(&format!("{flag}="))),
                    "{flag} in {args:?}"
                );
            }
            assert!(!args.iter().any(|a| a.contains("explain this")), "{args:?}");
            for a in &args {
                let Some(csv) = a
                    .strip_prefix("--tools=")
                    .or_else(|| a.strip_prefix("--allowedTools="))
                else {
                    continue;
                };
                for tool in csv.split(',') {
                    for bad in ["Bash", "Edit", "Write", "NotebookEdit", "MultiEdit"] {
                        assert_ne!(tool, bad, "{bad} in {a}");
                    }
                    assert!(!tool.contains("Bash") && !tool.contains("Write"), "{tool}");
                }
            }
        }
    }

    #[test]
    fn session_ids_are_uuid_v4() {
        let a = new_session_id();
        assert_ne!(a, new_session_id());
        let u = uuid::Uuid::parse_str(&a).unwrap();
        assert_eq!(u.get_version_num(), 4);
    }

    #[test]
    fn sign_in_failures_get_one_clear_message() {
        for sample in [
            "Error: your credentials expired. Sign in again.",
            "API Error: 403 {\"message\":\"The security token included in the request is expired\"}",
            "Invalid API key · Please run /login",
            "You are not logged in.",
            "Unable to locate credentials",
            "Authentication failed",
            "API Error: 401 Unauthorized",
            "Could not load credentials from any providers. Check or refresh your credentials and try again.",
        ] {
            assert_eq!(failure_message(sample, "", SIGNED_OUT), SIGNED_OUT, "{sample}");
            assert_eq!(failure_message("", sample, SIGNED_OUT), SIGNED_OUT, "{sample}");
            assert_eq!(failure_message(sample, "", "Sign in"), "Sign in", "{sample}");
        }
        assert_eq!(
            failure_message("warn: x", "The folder is empty.", SIGNED_OUT),
            "The folder is empty."
        );
        assert_eq!(failure_message("boom", "", SIGNED_OUT), "boom");
        assert_eq!(failure_message("4013 lines", "", SIGNED_OUT), "4013 lines");
    }

    #[test]
    fn tool_calls_read_as_plain_lines() {
        let cwd = Path::new("/p/proj");
        let d = |n: &str, v: Value| describe_tool(n, &v, cwd);
        assert_eq!(
            d(
                "Read",
                serde_json::json!({"file_path": "/p/proj/src/main.rs"})
            ),
            "Reading src/main.rs"
        );
        assert_eq!(
            d("Grep", serde_json::json!({"pattern": "fn main"})),
            "Searching for fn main"
        );
        assert_eq!(
            d("Glob", serde_json::json!({"pattern": "**/*.rs"})),
            "Looking for files matching **/*.rs"
        );
        assert_eq!(
            d(
                "WebFetch",
                serde_json::json!({"url": "https://www.goodreads.com/book/show/1?x=2"})
            ),
            "Fetching www.goodreads.com/book/show/1"
        );
        assert_eq!(
            d("WebSearch", serde_json::json!({"query": "best books"})),
            "Searching the web: best books"
        );
        assert_eq!(
            d(
                "mcp__docs__SearchDocs",
                serde_json::json!({"query": "HobbyHub"})
            ),
            "Using SearchDocs: HobbyHub"
        );
        assert_eq!(d("mcp__x__Other", serde_json::json!({})), "Using Other");
    }

    const TRANSCRIPT: &str = r#"{"type":"system","subtype":"init","session_id":"s-1","tools":["Read","Grep","mcp__docs__SearchDocs"]}
not json noise
{"type":"assistant","message":{"content":[{"type":"text","text":"Let me look."},{"type":"tool_use","name":"Read","input":{"file_path":"src/main.rs"}}]},"session_id":"s-1"}
{"type":"user","message":{"content":[{"type":"tool_result","content":"fn main() {}"}]}}
{"type":"assistant","message":{"content":[{"type":"text","text":"Line one\nLine two"}]},"session_id":"s-1"}
{"type":"result","subtype":"success","is_error":false,"result":"Line one\nLine two","session_id":"s-1"}"#;

    #[test]
    fn stream_json_becomes_events() {
        let events = Mutex::new(Vec::new());
        let mut st = Stream::default();
        let mut non_json = Vec::new();
        for line in TRANSCRIPT.lines() {
            if !handle_line(line, Path::new("/p"), &mut st, &|e| {
                events.lock().unwrap().push(e)
            }) {
                non_json.push(line);
            }
        }
        assert_eq!(non_json, ["not json noise"]);
        assert_eq!(st.session_id.as_deref(), Some("s-1"));
        assert_eq!(st.tools.len(), 3);
        assert_eq!(st.result.as_deref(), Some("Line one\nLine two"));
        assert!(!st.is_error);
        let text = |l: &str| AiEvent::Text { line: l.into() };
        assert_eq!(
            events.into_inner().unwrap(),
            [
                text("Let me look."),
                AiEvent::Progress {
                    line: "Reading src/main.rs".into()
                },
                text(""),
                text("Line one"),
                text("Line two"),
            ]
        );
    }

    /// A fake `claude` in a temp PATH folder that records its argv, stdin
    /// and whether `ANTHROPIC_API_KEY` was set (never its value), and prints
    /// `stdout`.
    fn fake_claude(stdout: &str, exit: i32) -> tempfile::TempDir {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("out.jsonl"), stdout).unwrap();
        let d = dir.path().display();
        let script = format!(
            "#!/bin/sh\nprintf '%s\\n' \"$@\" > '{d}/argv'\nprintf '%s' \"${{ANTHROPIC_API_KEY:+set}}\" > '{d}/key'\ncat > '{d}/stdin'\ncat '{d}/out.jsonl'\necho 'a stderr line' >&2\nexit {exit}\n"
        );
        let bin = dir.path().join(PROGRAM);
        std::fs::write(&bin, script).unwrap();
        std::fs::set_permissions(&bin, std::fs::Permissions::from_mode(0o755)).unwrap();
        dir
    }

    fn fake_path(dir: &tempfile::TempDir) -> String {
        format!("{}:/usr/bin:/bin", dir.path().display())
    }

    fn fake_env(dir: &tempfile::TempDir) -> ClaudeEnv {
        ClaudeEnv::from_path(&fake_path(dir))
    }

    #[test]
    fn prompt_goes_on_stdin_and_events_arrive_in_order() {
        let dir = fake_claude(TRANSCRIPT, 0);
        let events = Mutex::new(Vec::new());
        let mut r = AiRequest::new(dir.path(), "explain this\nplease", READ_TOOLS);
        r.run_id = Some("t-1".into());
        let out = run(&r, &fake_env(&dir), &AiChildren::default(), &|e| {
            events.lock().unwrap().push(e)
        })
        .unwrap();
        assert!(out.ok);
        assert_eq!(out.result, "Line one\nLine two");
        assert_eq!(out.session_id.as_deref(), Some("s-1"));
        assert!(out.stderr_tail.contains("not json noise"));
        assert!(out.stderr_tail.contains("a stderr line"));
        let stdin = std::fs::read_to_string(dir.path().join("stdin")).unwrap();
        assert_eq!(stdin, "explain this\nplease");
        let argv = std::fs::read_to_string(dir.path().join("argv")).unwrap();
        let argv: Vec<String> = argv.lines().map(String::from).collect();
        assert_eq!(argv, build_args(&r));
        let events = events.into_inner().unwrap();
        assert_eq!(events.len(), 6);
        assert_eq!(
            events[1],
            AiEvent::Progress {
                line: "Reading src/main.rs".into()
            }
        );
        assert!(matches!(
            events.last(),
            Some(AiEvent::Done {
                ok: true,
                exit_code: Some(0),
                ..
            })
        ));
    }

    #[test]
    fn error_results_fail_with_the_sign_in_message() {
        let transcript = r#"{"type":"result","subtype":"success","is_error":true,"result":"API Error: 403 The security token included in the request is expired","session_id":"s-2"}"#;
        let dir = fake_claude(transcript, 1);
        let events = Mutex::new(Vec::new());
        let r = AiRequest::new(dir.path(), "x", BOOKS_TOOLS);
        let out = run(&r, &fake_env(&dir), &AiChildren::default(), &|e| {
            events.lock().unwrap().push(e)
        })
        .unwrap();
        assert!(!out.ok);
        assert_eq!(out.error(SIGNED_OUT), SIGNED_OUT);
        assert_eq!(
            events.into_inner().unwrap().last(),
            Some(&AiEvent::Done {
                ok: false,
                exit_code: Some(1),
                stderr_tail: SIGNED_OUT.into()
            })
        );
    }

    #[test]
    fn missing_program_reports_and_ends_with_done() {
        let events = Mutex::new(Vec::new());
        let r = AiRequest::new("/tmp", "x", BOOKS_TOOLS);
        let env = ClaudeEnv::from_path("/nonexistent-bin");
        let err = run(&r, &env, &AiChildren::default(), &|e| {
            events.lock().unwrap().push(e)
        })
        .unwrap_err();
        assert!(err.contains("could not start claude"), "{err}");
        assert!(err.contains("Is Claude Code installed?"), "{err}");
        assert!(matches!(
            events.lock().unwrap().last(),
            Some(AiEvent::Done { ok: false, .. })
        ));
    }

    #[test]
    fn auth_status_reads_logged_in() {
        let real = r#"{"loggedIn": true, "authMethod": "claude.ai", "apiProvider": "firstParty"}"#;
        assert_eq!(parse_auth_status(real), Some(true));
        assert_eq!(parse_auth_status(r#"{"loggedIn": false}"#), Some(false));
        assert_eq!(parse_auth_status("not json"), None);
        assert_eq!(parse_auth_status("{}"), None);
    }

    #[test]
    fn status_messages() {
        assert_eq!(status_message(false, None, SIGNED_OUT), NOT_INSTALLED);
        assert_eq!(status_message(true, Some(false), SIGNED_OUT), SIGNED_OUT);
        assert_eq!(status_message(true, Some(false), "Sign in"), "Sign in");
        assert_eq!(status_message(true, Some(true), SIGNED_OUT), "");
        assert_eq!(status_message(true, None, SIGNED_OUT), "");
        let dir = fake_claude("", 0);
        assert!(find_program(&fake_env(&dir)).is_some());
        assert!(find_program(&ClaudeEnv::from_path("/nonexistent-bin")).is_none());
        let chosen = ClaudeEnv::new(
            "/nonexistent-bin",
            Some(&dir.path().join(PROGRAM).display().to_string()),
            ClaudeMode::ClaudeCode,
            None,
            "",
        );
        assert_eq!(find_program(&chosen), Some(dir.path().join(PROGRAM)));
    }

    /// A made-up key for the tests.
    fn test_key() -> String {
        format!("{}{}", crate::keychain::KEY_PREFIX, "t".repeat(40))
    }

    fn key_env(dir: &tempfile::TempDir, mode: ClaudeMode) -> ClaudeEnv {
        ClaudeEnv::new(&fake_path(dir), None, mode, Some(test_key()), "")
    }

    /// Every file the fake wrote, as one string.
    fn written(dir: &tempfile::TempDir) -> String {
        ["argv", "stdin", "key"]
            .iter()
            .map(|f| std::fs::read_to_string(dir.path().join(f)).unwrap_or_default())
            .collect::<Vec<_>>()
            .join("\n")
    }

    #[test]
    fn the_api_key_goes_only_into_the_child_environment() {
        let key = test_key();
        let echo = format!(
            r#"{{"type":"result","subtype":"success","is_error":false,"result":"your key is {key}","session_id":"s"}}"#
        );
        let dir = fake_claude(&echo, 0);
        let env = key_env(&dir, ClaudeMode::ApiKey);
        let events = Mutex::new(Vec::new());
        let r = AiRequest::new(dir.path(), "x", READ_TOOLS);
        let out = run(&r, &env, &AiChildren::default(), &|e| {
            events.lock().unwrap().push(e)
        })
        .unwrap();
        assert_eq!(
            std::fs::read_to_string(dir.path().join("key")).unwrap(),
            "set"
        );
        assert!(!written(&dir).contains(&key));
        assert!(!build_args(&r).iter().any(|a| a.contains(&key)));
        assert_eq!(out.result, "your key is [API key hidden]");
        assert!(!format!("{:?}", events.lock().unwrap()).contains(&key));
        assert!(!format!("{env:?}").contains(&key));
        assert!(!format!("{:?}", status_for_test(&env)).contains(&key));
    }

    fn status_for_test(env: &ClaudeEnv) -> ClaudeStatus {
        ClaudeStatus {
            installed: true,
            signed_in: None,
            message: String::new(),
            program: None,
            mode: env.mode,
            has_api_key: env.api_key.is_some(),
        }
    }

    #[test]
    fn claude_code_mode_passes_no_key_and_custom_programs_run() {
        let dir = fake_claude(TRANSCRIPT, 0);
        let env = key_env(&dir, ClaudeMode::ClaudeCode);
        assert_eq!(env.api_key, None);
        let r = AiRequest::new(dir.path(), "x", READ_TOOLS);
        run(&r, &env, &AiChildren::default(), &|_| {}).unwrap();
        assert_eq!(std::fs::read_to_string(dir.path().join("key")).unwrap(), "");
        // A chosen absolute program is used even when PATH has no claude.
        let other = fake_claude(TRANSCRIPT, 0);
        let chosen = ClaudeEnv::new(
            "/usr/bin:/bin",
            Some(&other.path().join(PROGRAM).display().to_string()),
            ClaudeMode::ClaudeCode,
            None,
            "",
        );
        assert!(
            run(&r, &chosen, &AiChildren::default(), &|_| {})
                .unwrap()
                .ok
        );
        assert!(other.path().join("argv").exists());
    }

    #[test]
    fn the_signed_out_message_comes_from_settings() {
        let transcript = r#"{"type":"result","subtype":"success","is_error":true,"result":"Invalid API key · Please run /login"}"#;
        let dir = fake_claude(transcript, 1);
        let r = AiRequest::new(dir.path(), "x", BOOKS_TOOLS);
        let hint = ClaudeEnv::new(
            &fake_path(&dir),
            None,
            ClaudeMode::ClaudeCode,
            None,
            "Run my-login, then try again.",
        );
        let out = run(&r, &hint, &AiChildren::default(), &|_| {}).unwrap();
        assert_eq!(out.error(&hint.signed_out), "Run my-login, then try again.");
        let key = key_env(&dir, ClaudeMode::ApiKey);
        assert_eq!(key.signed_out, KEY_REFUSED);
        assert_eq!(fake_env(&dir).signed_out, SIGNED_OUT);
    }

    #[test]
    fn a_chosen_program_must_be_claude_code() {
        let dir = tempfile::tempdir().unwrap();
        let make = |name: &str, body: &str, mode: u32| {
            let p = dir.path().join(name);
            std::fs::write(&p, format!("#!/bin/sh\n{body}\n")).unwrap();
            std::fs::set_permissions(&p, std::fs::Permissions::from_mode(mode)).unwrap();
            p
        };
        let real = make("claude", "echo '2.1.0 (Claude Code)'", 0o755);
        let other = make("other", "echo 'something else 1.0'", 0o755);
        let plain = make("plain", "echo '2.1.0 (Claude Code)'", 0o644);
        let path = "/usr/bin:/bin";
        check_program(&real, path).unwrap();
        assert!(check_program(&other, path)
            .unwrap_err()
            .contains("does not look like Claude Code"));
        assert!(check_program(&plain, path)
            .unwrap_err()
            .contains("not a program"));
        assert!(check_program(dir.path(), path)
            .unwrap_err()
            .contains("not a program"));
        assert!(check_program(Path::new("claude"), path)
            .unwrap_err()
            .contains("not an absolute path"));
    }

    #[test]
    fn anything_shaped_like_a_key_is_hidden() {
        let env = ClaudeEnv::from_path("/usr/bin");
        let text = format!("bad key {}abcdef123 here", crate::keychain::KEY_PREFIX);
        assert_eq!(env.redact(&text), "bad key [API key hidden] here");
        assert_eq!(env.redact("no key"), "no key");
    }
}
