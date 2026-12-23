//! Per-user settings: one small JSON file in the app data dir. It holds the
//! learner's profile (used by every AI prompt), how Claude is connected and
//! a few local extras. It never holds a secret: an API key lives only in the
//! macOS Keychain.

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::LazyLock;

use regex::Regex;
use serde::{Deserialize, Serialize};

const MAX_LIST: usize = 50;
const MAX_LONG_LIST: usize = 300;
const MAX_SHORT: usize = 80;
const MAX_LINE: usize = 300;
const MAX_TEXT: usize = 1000;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Settings {
    pub version: u32,
    /// False until the first-run setup is finished or skipped.
    pub onboarded: bool,
    pub profile: Profile,
    pub claude: ClaudeSettings,
    pub local: LocalExtras,
    pub motivation: Motivation,
}

impl Default for Settings {
    fn default() -> Self {
        Settings {
            version: 1,
            onboarded: false,
            profile: Profile::default(),
            claude: ClaudeSettings::default(),
            local: LocalExtras::default(),
            motivation: Motivation::default(),
        }
    }
}

/// The switches of Settings › Motivation. A file without them loads these
/// defaults: the stronger hooks on, the notifications off.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Motivation {
    /// Ask "Pause this session?" before quitting mid-session.
    pub pause_prompt: bool,
    /// The quiet sounds on a pass, a reveal and a finish.
    pub sounds: bool,
    /// The Dock badge while Tonight's resume point is waiting.
    pub dock_badge: bool,
    /// Also show the badge while the app is closed.
    pub badge_closed: bool,
    /// Occasional extras revealed after a step.
    pub surprises: bool,
    /// The week row and the weekly intention.
    pub weekly: bool,
    /// One evening notification at `evening_time`.
    pub evening: bool,
    /// "HH:MM", kept when `evening` is switched off.
    pub evening_time: String,
}

impl Default for Motivation {
    fn default() -> Self {
        Motivation {
            pause_prompt: true,
            sounds: true,
            dock_badge: true,
            badge_closed: false,
            surprises: true,
            weekly: true,
            evening: false,
            evening_time: "19:30".into(),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum Level {
    #[default]
    Beginner,
    Intermediate,
    Advanced,
}

impl Level {
    fn word(self) -> &'static str {
        match self {
            Level::Beginner => "a beginner",
            Level::Intermediate => "intermediate",
            Level::Advanced => "advanced",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(default)]
pub struct Skill {
    pub name: String,
    pub level: Level,
    /// What the skill covers, e.g. "mostly scripts and web scraping".
    pub note: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(default)]
pub struct Profile {
    pub skills: Vec<Skill>,
    /// Areas the learner is new to, as one phrase.
    pub beginner_at: String,
    /// What kind of books to suggest.
    pub reading_interests: String,
    /// Favourite books; suggestions say which one they are closest to.
    pub books_enjoyed: Vec<String>,
    /// Books read before or outside Hobby Hub: never suggested and never
    /// worth points.
    pub books_read: Vec<String>,
    /// Language codes (`fr`, `es`) whose graded readers Reading shows.
    pub languages: Vec<String>,
    /// Writing prompts for the random topic button; empty uses the
    /// built-in list.
    pub writing_topics: Vec<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum ClaudeMode {
    /// Claude Code with the user's own sign-in and configuration.
    #[default]
    ClaudeCode,
    /// Claude Code with an Anthropic API key from the Keychain.
    ApiKey,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(default)]
pub struct ClaudeSettings {
    pub mode: ClaudeMode,
    /// Absolute path to `claude`; `None` finds it on the login-shell PATH.
    pub program: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(default)]
pub struct Link {
    pub label: String,
    pub url: String,
}

/// Extra notice lines and links shown on one section's page.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(default)]
pub struct ExtraNotice {
    pub section: String,
    pub items: Vec<String>,
    pub links: Vec<Link>,
}

/// Additions that only make sense on one person's machine.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(default)]
pub struct LocalExtras {
    pub notices: Vec<ExtraNotice>,
    /// Sites that open in the browser instead of the Lesson column.
    pub browser_only_hosts: Vec<String>,
    /// Read-only MCP tools Understand may use (`mcp__server__Tool`). When
    /// set, Understand loads the user's MCP servers.
    pub understand_mcp_tools: Vec<String>,
    /// Shown instead of the default message when Claude is signed out.
    pub sign_in_hint: String,
}

static HOST: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^[a-z0-9.-]+$").unwrap());
static MCP_TOOL: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^mcp__[A-Za-z0-9_-]+__[A-Za-z0-9_-]+$").unwrap());
static LANGUAGE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^[a-z]{2,3}$").unwrap());
static SECTION: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^[a-z0-9-]{1,40}$").unwrap());
static HH_MM: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^([01]\d|2[0-3]):[0-5]\d$").unwrap());

/// Words that mark an MCP tool as one that could change something.
const WRITE_WORDS: &[&str] = &[
    "write", "edit", "delete", "remove", "create", "update", "put", "post", "exec", "run", "bash",
    "shell", "push", "commit",
];

fn text(field: &str, value: &str, max: usize, multiline: bool) -> Result<(), String> {
    if value.chars().count() > max {
        return Err(format!("{field} is longer than {max} characters"));
    }
    if value
        .chars()
        .any(|c| c.is_control() && !(multiline && (c == '\n' || c == '\t')))
    {
        return Err(format!("{field} contains a control character"));
    }
    Ok(())
}

fn list(field: &str, values: &[String], max_items: usize, max: usize) -> Result<(), String> {
    if values.len() > max_items {
        return Err(format!("{field} has more than {max_items} entries"));
    }
    values.iter().try_for_each(|v| text(field, v, max, false))
}

/// Why an MCP tool name is refused, or None when it may be used.
pub fn mcp_tool_problem(name: &str) -> Option<String> {
    if !MCP_TOOL.is_match(name) {
        return Some(format!(
            "{name:?} is not an MCP tool name (mcp__server__Tool)"
        ));
    }
    let lower = name.to_lowercase();
    WRITE_WORDS
        .iter()
        .find(|w| lower.contains(*w))
        .map(|w| format!("{name} looks like a tool that can change things ({w}); only read-only tools are allowed"))
}

impl Settings {
    /// Every rule a saved file must meet; the message names the field.
    pub fn validate(&self) -> Result<(), String> {
        let p = &self.profile;
        if p.skills.len() > MAX_LIST {
            return Err(format!("Skills has more than {MAX_LIST} entries"));
        }
        for s in &p.skills {
            if s.name.trim().is_empty() {
                return Err("Every skill needs a name".into());
            }
            text("Skill name", &s.name, MAX_SHORT, false)?;
            text("Skill note", &s.note, MAX_LINE, false)?;
        }
        text("Beginner at", &p.beginner_at, MAX_TEXT, true)?;
        text("Reading interests", &p.reading_interests, MAX_TEXT, true)?;
        list("Books enjoyed", &p.books_enjoyed, MAX_LIST, MAX_LINE)?;
        list("Books read", &p.books_read, MAX_LONG_LIST, MAX_LINE)?;
        list("Languages", &p.languages, 20, MAX_SHORT)?;
        if let Some(l) = p.languages.iter().find(|l| !LANGUAGE.is_match(l)) {
            return Err(format!(
                "{l:?} is not a language code (two or three lowercase letters, like fr or es)"
            ));
        }
        list("Writing topics", &p.writing_topics, MAX_LONG_LIST, MAX_LINE)?;
        if let Some(program) = &self.claude.program {
            text("Claude program", program, 1024, false)?;
            if !Path::new(program).is_absolute() {
                return Err(format!("{program} is not an absolute path"));
            }
        }
        let l = &self.local;
        if l.notices.len() > MAX_LIST {
            return Err(format!("Notices has more than {MAX_LIST} entries"));
        }
        for n in &l.notices {
            if !SECTION.is_match(&n.section) {
                return Err(format!("{:?} is not a section id", n.section));
            }
            list("Notice", &n.items, MAX_LIST, MAX_TEXT)?;
            if n.links.len() > MAX_LIST {
                return Err(format!("Notice links has more than {MAX_LIST} entries"));
            }
            for link in &n.links {
                text("Link label", &link.label, MAX_LINE, false)?;
                text("Link", &link.url, MAX_TEXT, false)?;
                if !link.url.starts_with("https://") || link.url.contains(char::is_whitespace) {
                    return Err(format!("{} is not an https:// link", link.url));
                }
            }
        }
        list("Browser-only sites", &l.browser_only_hosts, MAX_LIST, 253)?;
        if let Some(h) = l.browser_only_hosts.iter().find(|h| !HOST.is_match(h)) {
            return Err(format!(
                "{h:?} is not a host name (lowercase letters, digits, dots and dashes)"
            ));
        }
        list("MCP tools", &l.understand_mcp_tools, MAX_LIST, 200)?;
        if let Some(problem) = l
            .understand_mcp_tools
            .iter()
            .find_map(|t| mcp_tool_problem(t))
        {
            return Err(problem);
        }
        text("Sign-in hint", &l.sign_in_hint, MAX_LINE, false)?;
        if !HH_MM.is_match(&self.motivation.evening_time) {
            return Err("Evening prompt time must be HH:MM.".into());
        }
        Ok(())
    }
}

/// Missing file means the defaults (and the first-run setup).
pub fn load(path: &Path) -> Result<Settings, String> {
    match fs::read_to_string(path) {
        Ok(text) => serde_json::from_str(&text).map_err(|e| format!("{}: {e}", path.display())),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Settings::default()),
        Err(e) => Err(format!("{}: {e}", path.display())),
    }
}

/// Like `load`, but a file that cannot be read is moved aside to
/// `<path>.corrupt` and the defaults are used.
pub fn load_or_move_aside(path: &Path) -> Settings {
    match load(path) {
        Ok(s) => s,
        Err(e) => {
            let mut backup = path.as_os_str().to_owned();
            backup.push(".corrupt");
            eprintln!("hobby-hub: could not read settings ({e}); moved it aside");
            let _ = fs::rename(path, PathBuf::from(backup));
            Settings::default()
        }
    }
}

/// Write to `<path>.tmp` then rename, so a crash never leaves a half file.
pub fn save(path: &Path, settings: &Settings) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("{}: {e}", parent.display()))?;
    }
    let mut tmp = path.as_os_str().to_owned();
    tmp.push(".tmp");
    let text = serde_json::to_string_pretty(settings).map_err(|e| e.to_string())?;
    fs::write(&tmp, text).map_err(|e| format!("{}: {e}", Path::new(&tmp).display()))?;
    fs::rename(&tmp, path).map_err(|e| format!("{}: {e}", path.display()))
}

/// "a", "a and b", "a, b and c".
fn and_list(items: &[String]) -> String {
    match items {
        [] => String::new(),
        [one] => one.clone(),
        [rest @ .., last] => format!("{} and {last}", rest.join(", ")),
    }
}

pub const UNKNOWN_LEARNER: &str = "About the learner: they have not described their background; assume a beginner, explain in plain words, define each new term the first time and ask what they already know when it helps.";

/// The "About the learner" paragraph every AI prompt carries.
pub fn learner_profile(p: &Profile) -> String {
    let skills: Vec<&Skill> = p
        .skills
        .iter()
        .filter(|s| !s.name.trim().is_empty())
        .collect();
    let beginner_at = p.beginner_at.trim();
    if skills.is_empty() {
        if beginner_at.is_empty() {
            return UNKNOWN_LEARNER.to_string();
        }
        return format!("{UNKNOWN_LEARNER} They are new to {beginner_at}.");
    }
    let described: Vec<String> = skills
        .iter()
        .map(|s| {
            let note = s.note.trim();
            if note.is_empty() {
                format!("{} in {}", s.level.word(), s.name.trim())
            } else {
                format!("{} in {} ({note})", s.level.word(), s.name.trim())
            }
        })
        .collect();
    let mut t = format!(
        "About the learner: they are {}, and a beginner in everything else",
        and_list(&described)
    );
    if !beginner_at.is_empty() {
        t.push_str(", including ");
        t.push_str(beginner_at);
    }
    t.push_str(". Explain in plain words, ");
    if beginner_at.is_empty() {
        t.push_str("define any new term the first time you use it");
    } else {
        t.push_str("define any term from those beginner areas the first time you use it");
    }
    let strong: Vec<String> = skills
        .iter()
        .filter(|s| s.level != Level::Beginner)
        .map(|s| s.name.trim().to_string())
        .collect();
    if !strong.is_empty() {
        t.push_str(", and compare to ");
        t.push_str(&strong.join(" or "));
        t.push_str(" when that helps");
    }
    t.push('.');
    t
}

#[cfg(test)]
mod tests {
    use super::*;

    fn skill(name: &str, level: Level, note: &str) -> Skill {
        Skill {
            name: name.into(),
            level,
            note: note.into(),
        }
    }

    fn filled() -> Settings {
        let mut s = Settings {
            onboarded: true,
            ..Settings::default()
        };
        s.profile.skills = vec![
            skill("Python", Level::Intermediate, "mostly scripts"),
            skill("SQL", Level::Advanced, ""),
        ];
        s.profile.beginner_at = "Rust and networking".into();
        s.profile.books_read = vec!["Some Book".into()];
        s.profile.languages = vec!["es".into(), "de".into()];
        s.claude.program = Some("/opt/claude/bin/claude".into());
        s.local.browser_only_hosts = vec!["intranet.example.com".into()];
        s.local.understand_mcp_tools = vec!["mcp__docs__SearchDocs".into()];
        s.local.notices = vec![ExtraNotice {
            section: "opensource".into(),
            items: vec!["Ask first.".into()],
            links: vec![Link {
                label: "Policy".into(),
                url: "https://example.com/policy".into(),
            }],
        }];
        s
    }

    #[test]
    fn default_is_neutral_and_not_onboarded() {
        let s = Settings::default();
        assert_eq!(s.version, 1);
        assert!(!s.onboarded);
        assert_eq!(s.profile, Profile::default());
        assert_eq!(s.claude.mode, ClaudeMode::ClaudeCode);
        assert_eq!(s.claude.program, None);
        assert_eq!(s.local, LocalExtras::default());
        s.validate().unwrap();
        let dir = tempfile::tempdir().unwrap();
        assert_eq!(load(&dir.path().join("settings.json")).unwrap(), s);
    }

    #[test]
    fn a_file_without_motivation_loads_its_defaults() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("settings.json");
        fs::write(&path, r#"{"version":1,"onboarded":true}"#).unwrap();
        let m = load(&path).unwrap().motivation;
        assert!(m.pause_prompt && m.sounds && m.dock_badge && m.surprises && m.weekly);
        assert!(!m.badge_closed && !m.evening);
        assert_eq!(m.evening_time, "19:30");
        // A partial block keeps the other defaults.
        fs::write(&path, r#"{"motivation":{"sounds":false}}"#).unwrap();
        let m = load(&path).unwrap().motivation;
        assert!(!m.sounds && m.pause_prompt);
        assert_eq!(m.evening_time, "19:30");
    }
    #[test]
    fn the_evening_time_must_be_hh_mm() {
        for bad in ["", "7:30", "24:00", "19:60", "19:30 ", "1930", "ab:cd"] {
            let err = refused(|s| s.motivation.evening_time = bad.into());
            assert_eq!(err, "Evening prompt time must be HH:MM.", "{bad:?}");
        }
        for good in ["00:00", "07:05", "19:30", "23:59"] {
            let mut s = filled();
            s.motivation.evening_time = good.into();
            s.validate().unwrap();
        }
        // Switching the prompt off keeps the time.
        let mut s = filled();
        s.motivation.evening = false;
        s.motivation.evening_time = "21:15".into();
        s.validate().unwrap();
        assert_eq!(s.motivation.evening_time, "21:15");
    }
    #[test]
    fn save_load_round_trip() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("nested/settings.json");
        let s = filled();
        s.validate().unwrap();
        save(&path, &s).unwrap();
        assert_eq!(load(&path).unwrap(), s);
        assert!(!dir.path().join("nested/settings.json.tmp").exists());
        let text = fs::read_to_string(&path).unwrap();
        assert!(text.contains("\"mode\": \"claude_code\""), "{text}");
        assert!(text.contains("\"level\": \"advanced\""), "{text}");
    }

    #[test]
    fn partial_file_fills_defaults() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("settings.json");
        fs::write(
            &path,
            r#"{"onboarded":true,"profile":{"languages":["fr"]},"claude":{"mode":"api_key"}}"#,
        )
        .unwrap();
        let s = load(&path).unwrap();
        assert!(s.onboarded);
        assert_eq!(s.version, 1);
        assert_eq!(s.profile.languages, ["fr"]);
        assert!(s.profile.skills.is_empty());
        assert_eq!(s.claude.mode, ClaudeMode::ApiKey);
        assert_eq!(s.local, LocalExtras::default());
    }

    #[test]
    fn corrupt_file_is_moved_aside() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("settings.json");
        fs::write(&path, "{not json").unwrap();
        assert!(load(&path).is_err());
        assert_eq!(load_or_move_aside(&path), Settings::default());
        assert!(!path.exists());
        assert!(dir.path().join("settings.json.corrupt").exists());
    }

    fn refused(f: impl FnOnce(&mut Settings)) -> String {
        let mut s = filled();
        f(&mut s);
        s.validate().unwrap_err()
    }

    #[test]
    fn hosts_must_be_plain_host_names() {
        for bad in ["Example.com", "a b.com", "https://x.com", "x.com/path", ""] {
            let e = refused(|s| s.local.browser_only_hosts = vec![bad.into()]);
            assert!(e.contains("not a host name"), "{bad}: {e}");
        }
    }

    #[test]
    fn mcp_tools_must_be_read_only_mcp_names() {
        for bad in ["Read", "mcp__x", "mcp__a b__Tool", "mcp__x__Tool;rm"] {
            let e = refused(|s| s.local.understand_mcp_tools = vec![bad.into()]);
            assert!(e.contains("not an MCP tool name"), "{bad}: {e}");
        }
        for bad in [
            "mcp__fs__WriteFile",
            "mcp__git__Commit",
            "mcp__tracker__CreateIssue",
            "mcp__x__RunQuery",
            "mcp__x__Bash",
            "mcp__x__deleteThing",
            "mcp__shell__Do",
        ] {
            let e = refused(|s| s.local.understand_mcp_tools = vec![bad.into()]);
            assert!(e.contains("only read-only tools"), "{bad}: {e}");
        }
        assert_eq!(mcp_tool_problem("mcp__docs-server__SearchDocs"), None);
    }

    #[test]
    fn program_must_be_absolute_and_languages_codes() {
        let e = refused(|s| s.claude.program = Some("claude".into()));
        assert!(e.contains("not an absolute path"), "{e}");
        for bad in ["FR", "french", "f", "e1"] {
            let e = refused(|s| s.profile.languages = vec![bad.into()]);
            assert!(e.contains("not a language code"), "{bad}: {e}");
        }
    }

    #[test]
    fn text_fields_have_length_caps_and_no_control_characters() {
        let long = "x".repeat(MAX_TEXT + 1);
        assert!(refused(|s| s.profile.beginner_at = long.clone()).contains("longer than"));
        assert!(refused(|s| s.profile.skills[0].name = "x".repeat(81)).contains("longer than"));
        assert!(refused(|s| s.profile.skills[0].name = " ".into()).contains("needs a name"));
        assert!(refused(|s| s.local.sign_in_hint = "a\u{1b}[2J".into()).contains("control"));
        assert!(
            refused(|s| s.profile.books_read = vec!["b".into(); MAX_LONG_LIST + 1])
                .contains("more than")
        );
        assert!(refused(|s| s.local.notices[0].section = "../x".into()).contains("section id"));
        assert!(
            refused(|s| s.local.notices[0].links[0].url = "javascript:alert(1)".into())
                .contains("https://")
        );
        let mut ok = filled();
        ok.profile.beginner_at = "Rust\nand networking".into();
        ok.validate().unwrap();
    }

    #[test]
    fn an_empty_profile_asks_to_assume_a_beginner() {
        assert_eq!(learner_profile(&Profile::default()), UNKNOWN_LEARNER);
        let p = Profile {
            beginner_at: "Rust".into(),
            ..Profile::default()
        };
        assert!(learner_profile(&p).ends_with("They are new to Rust."));
    }

    #[test]
    fn a_filled_profile_lists_skills_and_comparisons() {
        let p = filled().profile;
        assert_eq!(
            learner_profile(&p),
            "About the learner: they are intermediate in Python (mostly scripts) and advanced in SQL, and a beginner in everything else, including Rust and networking. Explain in plain words, define any term from those beginner areas the first time you use it, and compare to Python or SQL when that helps."
        );
        let p = Profile {
            skills: vec![skill("Go", Level::Beginner, "")],
            ..Profile::default()
        };
        assert_eq!(
            learner_profile(&p),
            "About the learner: they are a beginner in Go, and a beginner in everything else. Explain in plain words, define any new term the first time you use it."
        );
    }
}
