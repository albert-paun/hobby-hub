//! The embedded activity catalog: every activity in every section,
//! including the exact argv each setup step may run. The frontend only ever
//! sends an activity id, so it cannot inject commands.

use std::collections::BTreeSet;

use serde::{Deserialize, Serialize};

use crate::content;
use crate::skills::{self, SkillDef};

const CATALOG_JSON: &str = include_str!("../catalog/activities.json");

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Section {
    Coding,
    Puzzles,
    Homelab,
    Nand2tetris,
    Geolocation,
    Repair,
    Opensource,
}

/// A short boxed list at the top of a section, such as safety rules.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Notice {
    pub title: String,
    pub items: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SectionInfo {
    pub id: Section,
    pub title: String,
    pub blurb: String,
    #[serde(default)]
    pub notice: Option<Notice>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Link {
    pub label: String,
    pub url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum SetupStep {
    /// A tool that must be on PATH. `check` decides whether it is present;
    /// `install` (if any) is run when it is missing, otherwise `install_note`
    /// tells the user what to do.
    RequireTool {
        tool: String,
        check: Vec<String>,
        #[serde(default)]
        install: Option<Vec<String>>,
        #[serde(default)]
        install_note: Option<String>,
    },
    /// Copy the activity's starter template into its folder.
    Scaffold,
    /// A project-local command run inside the activity folder. `label`
    /// says in plain words what it does, above the command.
    Run {
        label: String,
        argv: Vec<String>,
        #[serde(default)]
        skip_if_exists: Option<String>,
    },
}

impl SetupStep {
    /// Every argv this step may execute.
    pub fn argvs(&self) -> Vec<&[String]> {
        match self {
            SetupStep::RequireTool { check, install, .. } => {
                let mut out: Vec<&[String]> = vec![check.as_slice()];
                if let Some(install) = install {
                    out.push(install.as_slice());
                }
                out
            }
            SetupStep::Scaffold => Vec::new(),
            SetupStep::Run { argv, .. } => vec![argv.as_slice()],
        }
    }
}

/// Who the activity is pitched at: a complete beginner, or someone who
/// already writes Python or SQL and only meets one new idea.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Level {
    Beginner,
    UsesPython,
    UsesSql,
}
/// One numbered instruction in an activity's guide. `command`, if any, gets
/// a Run button; `new_terminal` runs it in a second terminal. `read`, if
/// any, is the page (and `#anchor`) the Lesson shows under the step card;
/// `read_to`, if any, is the last bundled page of the range
/// the step covers, from `read`'s page on. `check`, if any, gets a Check
/// button.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GuideStep {
    pub text: String,
    #[serde(default)]
    pub command: Option<String>,
    #[serde(default)]
    pub new_terminal: bool,
    #[serde(default)]
    pub read: Option<String>,
    #[serde(default)]
    pub read_to: Option<String>,
    #[serde(default)]
    pub check: Option<StepCheck>,
    /// What passing this step's check makes for the Built shelf; only on a
    /// step with a check.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub built: Option<BuiltSpec>,
}

/// What kind of thing an activity (or a checked step) makes.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum BuiltKind {
    Program,
    Chips,
    Device,
    Geolocation,
    Essay,
    PullRequest,
    Setup,
    Report,
    Notes,
    Other,
}

/// What the Built card asks the learner to add.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Ask {
    Photo,
    Link,
}

/// What is read from the learner's folder when the thing is made. Every
/// part is optional, and a part that cannot be read is left out.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Capture {
    /// The main file, relative to the activity folder (snapshot of 20 KB).
    pub file: Option<String>,
    /// The last passing check's output.
    pub output: bool,
    /// A relative Markdown or text file to quote (600 characters).
    pub excerpt: Option<String>,
    /// Start the excerpt at the heading whose text begins with this.
    pub heading: Option<String>,
    /// File names (`name.ext` or `*.ext`) to look for in the folder.
    pub files: Vec<String>,
}

/// One entry for the Built shelf, authored in activities.json or filled in
/// from the section at load (`fill_defaults`).
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct BuiltSpec {
    pub title: Option<String>,
    pub kind: Option<BuiltKind>,
    /// What the learner will have built; also the locked card's preview.
    pub summary: Option<String>,
    pub capture: Option<Capture>,
    pub ask: Option<Ask>,
    /// `false` for preparation (safety, a toolkit): finishing it adds no
    /// Built entry. Absent means it does.
    pub shelf: Option<bool>,
}
impl BuiltSpec {
    /// Whether finishing it puts an entry on the Built shelf.
    pub fn on_shelf(&self) -> bool {
        self.shelf != Some(false)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ExtraKind {
    /// An optional extra challenge in the same project.
    Bonus,
    /// Something the learner can now build on their own.
    Idea,
    /// A related activity that is open and not started.
    Activity,
}

/// A worthwhile addition revealed now and then after a step (feature 6).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ExtraDef {
    pub id: String,
    /// The earliest completed step after which it may appear.
    pub after_step: u32,
    pub kind: ExtraKind,
    pub title: String,
    pub text: String,
    #[serde(default)]
    pub read: Option<String>,
    /// The activity an `activity` extra points at.
    #[serde(default)]
    pub activity: Option<String>,
}

/// Bundled pages `from` to `to` (inclusive, in contents order) of the
/// bundled source `source`.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ReadingRange {
    pub source: String,
    pub from: String,
    pub to: String,
}

/// How a step's result is checked: `argv` runs in the activity folder
/// (never a shell string, and never from the frontend) with `stdin` typed
/// in, and the output must meet `expect`. `hint` points the way when it
/// fails, without giving the answer; `label` says in plain words what is
/// checked.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StepCheck {
    pub argv: Vec<String>,
    #[serde(default)]
    pub stdin: Option<String>,
    #[serde(default)]
    pub timeout_secs: Option<u64>,
    pub expect: Expect,
    pub hint: String,
    #[serde(default)]
    pub label: Option<String>,
}

/// What the output of a check must show. Every part that is set must hold.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct Expect {
    #[serde(default)]
    pub exit: Option<ExitExpect>,
    /// Each string appears in stdout.
    #[serde(default)]
    pub stdout_has: Vec<String>,
    /// At least one of these appears in stdout.
    #[serde(default)]
    pub stdout_any: Vec<String>,
    /// None of these appears in stdout.
    #[serde(default)]
    pub stdout_lacks: Vec<String>,
    /// Stdout is exactly these lines (trailing spaces and blank lines at
    /// either end ignored).
    #[serde(default)]
    pub stdout_lines: Option<Vec<String>>,
    /// A line of stdout matches this regex.
    #[serde(default)]
    pub stdout_regex: Option<String>,
    /// Each string appears in stdout or stderr.
    #[serde(default)]
    pub output_has: Vec<String>,
    /// The output is a check.py report: `PASS  name` / `FAIL  name` lines.
    #[serde(default)]
    pub report: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ExitExpect {
    Success,
    Failure,
}

impl Expect {
    fn is_empty(&self) -> bool {
        self.exit.is_none()
            && self.stdout_has.is_empty()
            && self.stdout_any.is_empty()
            && self.stdout_lacks.is_empty()
            && self.stdout_lines.is_none()
            && self.stdout_regex.is_none()
            && self.output_has.is_empty()
            && !self.report
    }
}

/// Longest a check may run, in seconds.
pub const MAX_CHECK_SECS: u64 = 600;

/// Why a step's check is unusable, if it is.
fn check_problem(check: &StepCheck) -> Option<String> {
    if check.argv.is_empty() || check.argv[0].trim().is_empty() {
        return Some("empty argv".into());
    }
    if check.argv.iter().any(|a| mentions_sudo(a)) {
        return Some("must never use sudo".into());
    }
    if check.hint.trim().is_empty() {
        return Some("needs a hint".into());
    }
    if check.expect.is_empty() {
        return Some("expects nothing".into());
    }
    if let Some(re) = &check.expect.stdout_regex {
        if let Err(e) = regex::Regex::new(re) {
            return Some(format!("bad regex: {e}"));
        }
    }
    if check
        .timeout_secs
        .is_some_and(|t| !(1..=MAX_CHECK_SECS).contains(&t))
    {
        return Some(format!("timeout must be 1 to {MAX_CHECK_SECS} seconds"));
    }
    None
}
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Activity {
    pub id: String,
    pub section: Section,
    pub track: String,
    pub title: String,
    pub blurb: String,
    #[serde(default)]
    pub links: Vec<Link>,
    pub points: u32,
    pub unlock_points: u32,
    /// Activity that must be finished first: the next step of a course.
    #[serde(default)]
    pub after: Option<String>,
    /// Folder name under `activities/`, shared by every activity of one
    /// course so later projects continue in the same files. Defaults to the id.
    #[serde(default)]
    pub folder: Option<String>,
    #[serde(default)]
    pub template: Option<String>,
    #[serde(default)]
    pub setup: Vec<SetupStep>,
    pub level: Level,
    /// Rough length, e.g. "1 evening" or "a weekend".
    #[serde(default)]
    pub time: String,
    /// What the Run button types into the terminal.
    #[serde(default)]
    pub run_command: Option<String>,
    /// File opened first, relative to the activity folder.
    #[serde(default)]
    pub open_file: Option<String>,
    /// Show the Project view (the course's pretend GitHub) in the workbench.
    #[serde(default)]
    pub project_panel: bool,
    /// The bundled pages this activity covers, for course progress. When
    /// empty, the frontend derives them from the steps' `read`.
    #[serde(default)]
    pub reading: Vec<ReadingRange>,
    pub steps: Vec<GuideStep>,
    /// What finishing it makes; every activity has one after `load`.
    #[serde(default)]
    pub built: Option<BuiltSpec>,
    #[serde(default)]
    pub extras: Vec<ExtraDef>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Catalog {
    pub sections: Vec<SectionInfo>,
    pub activities: Vec<Activity>,
    /// From skills.json, joined at `load`.
    #[serde(default)]
    pub skills: Vec<SkillDef>,
}

impl Activity {
    /// The folder name under `activities/` this activity is set up in.
    pub fn folder_name(&self) -> &str {
        self.folder.as_deref().unwrap_or(&self.id)
    }
}
impl Catalog {
    pub fn get(&self, id: &str) -> Option<&Activity> {
        self.activities.iter().find(|a| a.id == id)
    }
}

/// Parse the embedded catalog, check its invariants, fill in each
/// activity's default `built`, and join skills.json (checked against it).
pub fn load() -> Result<Catalog, String> {
    let mut catalog: Catalog =
        serde_json::from_str(CATALOG_JSON).map_err(|e| format!("activities.json: {e}"))?;
    validate(&catalog)?;
    fill_defaults(&mut catalog);
    let skills = skills::load()?;
    skills::validate(&skills, &catalog)?;
    catalog.skills = skills;
    Ok(catalog)
}

impl Section {
    /// The id as activities.json writes it.
    pub fn id(self) -> &'static str {
        match self {
            Section::Coding => "coding",
            Section::Puzzles => "puzzles",
            Section::Homelab => "homelab",
            Section::Nand2tetris => "nand2tetris",
            Section::Geolocation => "geolocation",
            Section::Repair => "repair",
            Section::Opensource => "opensource",
        }
    }
    /// What an activity of this section makes when the catalog does not say.
    pub fn built_kind(self) -> BuiltKind {
        match self {
            Section::Coding | Section::Nand2tetris => BuiltKind::Program,
            Section::Repair => BuiltKind::Device,
            Section::Geolocation => BuiltKind::Geolocation,
            Section::Homelab => BuiltKind::Setup,
            Section::Puzzles => BuiltKind::Notes,
            Section::Opensource => BuiltKind::Other,
        }
    }
}

/// The section's capture: a program's main file and check output, or an
/// excerpt of the open file when it is Markdown.
fn default_capture(a: &Activity) -> Capture {
    match a.section.built_kind() {
        BuiltKind::Program => Capture {
            file: a.open_file.clone(),
            output: true,
            ..Capture::default()
        },
        _ => Capture {
            excerpt: a.open_file.clone().filter(|f| f.ends_with(".md")),
            ..Capture::default()
        },
    }
}

/// Every activity gets a `built` with a title and a kind: an authored one
/// keeps its fields, and the gaps come from the section and the title. The
/// section's capture is used only when the authored entry has none and
/// keeps the section's kind. A step's `built` gets the section's kind when
/// it names none.
pub fn fill_defaults(catalog: &mut Catalog) {
    for a in &mut catalog.activities {
        let default_kind = a.section.built_kind();
        let mut spec = a.built.take().unwrap_or_default();
        if spec.capture.is_none() && spec.kind.is_none_or(|k| k == default_kind) {
            spec.capture = Some(default_capture(a));
        }
        spec.kind.get_or_insert(default_kind);
        spec.title.get_or_insert_with(|| a.title.clone());
        a.built = Some(spec);
        for step in &mut a.steps {
            if let Some(b) = &mut step.built {
                b.kind.get_or_insert(default_kind);
            }
        }
    }
}

const MIN_STEPS: usize = 3;
const MAX_STEPS: usize = 8;
const MAX_STEP_CHARS: usize = 300;
const MAX_BUILT_TITLE: usize = 40;
const MAX_BUILT_SUMMARY: usize = 120;
const MAX_CAPTURE_PATH: usize = 200;
const MAX_CAPTURE_FILES: usize = 20;
const MAX_HEADING: usize = 60;
const MAX_EXTRA_TITLE: usize = 60;
const MAX_EXTRA_TEXT: usize = 300;

/// A relative path inside the activity folder: plain parts only, no `..`,
/// no leading `/`, at most 200 characters.
fn relative_path_ok(path: &str) -> bool {
    !path.is_empty()
        && path.chars().count() <= MAX_CAPTURE_PATH
        && !path.contains('\\')
        && !path.chars().any(char::is_control)
        && std::path::Path::new(path)
            .components()
            .all(|c| matches!(c, std::path::Component::Normal(_)))
}

/// `name.ext` or `*.ext`, with no folder part.
fn file_pattern_ok(p: &str) -> bool {
    static RE: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    RE.get_or_init(|| {
        regex::Regex::new(r"^(\*|[A-Za-z0-9_-][A-Za-z0-9_.-]*)\.[A-Za-z0-9]+$").unwrap()
    })
    .is_match(p)
}

/// Why an authored `built` is unusable, if it is.
fn built_problem(b: &BuiltSpec) -> Option<String> {
    if let Some(t) = &b.title {
        let n = t.trim().chars().count();
        if n == 0 || t.chars().count() > MAX_BUILT_TITLE {
            return Some(format!("title must be 1 to {MAX_BUILT_TITLE} characters"));
        }
    }
    if let Some(s) = &b.summary {
        if s.trim().is_empty() || s.chars().count() > MAX_BUILT_SUMMARY {
            return Some(format!(
                "summary must be 1 to {MAX_BUILT_SUMMARY} characters"
            ));
        }
    }
    let c = b.capture.clone().unwrap_or_default();
    if let Some(f) = &c.file {
        if !relative_path_ok(f) {
            return Some(format!("capture.file {f:?} is not a relative path"));
        }
    }
    if let Some(f) = &c.excerpt {
        if !relative_path_ok(f) {
            return Some(format!("capture.excerpt {f:?} is not a relative path"));
        }
    }
    if let Some(h) = &c.heading {
        if c.excerpt.is_none() {
            return Some("capture.heading needs an excerpt".into());
        }
        if h.trim().is_empty() || h.chars().count() > MAX_HEADING {
            return Some(format!(
                "capture.heading must be 1 to {MAX_HEADING} characters"
            ));
        }
    }
    if c.files.len() > MAX_CAPTURE_FILES {
        return Some(format!(
            "capture.files has more than {MAX_CAPTURE_FILES} names"
        ));
    }
    if let Some(p) = c.files.iter().find(|p| !file_pattern_ok(p)) {
        return Some(format!("capture.files {p:?} is not name.ext or *.ext"));
    }
    if b.kind == Some(BuiltKind::Chips) && c.excerpt.is_none() && c.files.is_empty() {
        return Some("chips needs capture.excerpt or capture.files".into());
    }
    None
}

/// Why an activity's extras are unusable, if they are.
fn extras_problem(a: &Activity, ids: &BTreeSet<&str>) -> Option<String> {
    static ID: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    let id_re = ID.get_or_init(|| regex::Regex::new(r"^[a-z0-9-]{1,40}$").unwrap());
    let mut seen = BTreeSet::new();
    for x in &a.extras {
        if !id_re.is_match(&x.id) {
            return Some(format!(
                "extra id {:?} is not 1 to 40 of a-z, 0-9 and -",
                x.id
            ));
        }
        if !seen.insert(x.id.as_str()) {
            return Some(format!("extra {} is listed twice", x.id));
        }
        let e = format!("extra {}", x.id);
        if !(1..=a.steps.len() as u32).contains(&x.after_step) {
            return Some(format!("{e} after_step {} is not a step", x.after_step));
        }
        if x.title.trim().is_empty() || x.title.chars().count() > MAX_EXTRA_TITLE {
            return Some(format!(
                "{e} title must be 1 to {MAX_EXTRA_TITLE} characters"
            ));
        }
        if x.text.trim().is_empty() || x.text.chars().count() > MAX_EXTRA_TEXT {
            return Some(format!("{e} text must be 1 to {MAX_EXTRA_TEXT} characters"));
        }
        if x.read
            .as_deref()
            .is_some_and(|r| !r.starts_with("https://"))
        {
            return Some(format!("{e} read must be https"));
        }
        match (x.kind, x.activity.as_deref()) {
            (ExtraKind::Activity, None) => return Some(format!("{e} needs an activity")),
            (ExtraKind::Activity, Some(id)) if id == a.id => {
                return Some(format!("{e} activity must not be {} itself", a.id))
            }
            (ExtraKind::Activity, Some(id)) if !ids.contains(id) => {
                return Some(format!("{e} activity {id:?} is unknown"))
            }
            (ExtraKind::Bonus | ExtraKind::Idea, Some(_)) => {
                return Some(format!("{e} activity is only for an activity extra"))
            }
            _ => {}
        }
    }
    None
}
/// True when every `<` in a step command opens a `<placeholder>` such as
/// `<your-server>`, which the Lesson types without Enter so it can be
/// replaced. Input redirection with `<` is not used in step commands.
fn placeholders_well_formed(command: &str) -> bool {
    let mut rest = command;
    while let Some(i) = rest.find('<') {
        let after = &rest[i + 1..];
        let Some(end) = after.find('>') else {
            return false;
        };
        let name = &after[..end];
        if name.is_empty()
            || !name
                .chars()
                .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
        {
            return false;
        }
        rest = &after[end + 1..];
    }
    true
}
/// True when `sudo` appears as a word anywhere in a shell command line.
fn mentions_sudo(command: &str) -> bool {
    command
        .split(|c: char| !(c.is_alphanumeric() || c == '_'))
        .any(|word| word == "sudo")
}
/// Where `page` is in `m`'s contents.
fn toc_pos(m: &content::Manifest, page: &str) -> Option<usize> {
    m.toc.iter().position(|t| t.page == page)
}

/// Why a `reading` range is unusable, if it is.
fn reading_problem(r: &ReadingRange) -> Option<String> {
    let Some(m) = content::index().iter().find(|m| m.id == r.source) else {
        return Some(format!("reading source {} is not bundled", r.source));
    };
    let range = format!("reading range {}..{}", r.from, r.to);
    match (toc_pos(m, &r.from), toc_pos(m, &r.to)) {
        (Some(from), Some(to)) if from <= to => None,
        (Some(_), Some(_)) => Some(format!("{range} ends before it starts")),
        _ => Some(format!("{range} names a page {} does not have", r.source)),
    }
}

/// Why a step's `read_to` is unusable, if it is: it needs a `read` on a
/// bundled page, and must be a page of the same source at or after it.
fn read_to_problem(read: Option<&str>, to: &str) -> Option<String> {
    let Some(read) = read else {
        return Some("needs a read".into());
    };
    let Some((source, page)) = content::resolve(read) else {
        return Some("needs a read on a bundled page".into());
    };
    let m = content::index().iter().find(|m| m.id == source)?;
    match toc_pos(m, to) {
        None => Some(format!("{to} is not a page of {source}")),
        Some(end) if toc_pos(m, &page).is_some_and(|start| end < start) => {
            Some(format!("{to} comes before {page}"))
        }
        Some(_) => None,
    }
}

/// Ids are unique, no step uses sudo, every activity has a time and 3-8
/// short non-empty steps, step commands use only `<placeholder>` angle
/// brackets, setup run steps have labels, `after` names another activity,
/// folders are plain names, and every activity can be unlocked by
/// completing activities that are already unlocked.
pub fn validate(catalog: &Catalog) -> Result<(), String> {
    let mut ids = BTreeSet::new();
    for a in &catalog.activities {
        if !ids.insert(a.id.as_str()) {
            return Err(format!("duplicate activity id {}", a.id));
        }
    }
    for a in &catalog.activities {
        if let Some(after) = a.after.as_deref() {
            if after == a.id || !ids.contains(after) {
                return Err(format!("{}: after names unknown activity {after:?}", a.id));
            }
        }
        if !crate::paths::is_id(a.folder_name()) {
            return Err(format!(
                "{}: folder {:?} is not a plain name",
                a.id,
                a.folder_name()
            ));
        }
        if a.time.trim().is_empty() {
            return Err(format!("{}: time is empty", a.id));
        }
        if !(MIN_STEPS..=MAX_STEPS).contains(&a.steps.len()) {
            return Err(format!(
                "{}: has {} steps, needs {MIN_STEPS} to {MAX_STEPS}",
                a.id,
                a.steps.len()
            ));
        }
        for (i, step) in a.steps.iter().enumerate() {
            let n = i + 1;
            if step.text.trim().is_empty() {
                return Err(format!("{}: step {n} is empty", a.id));
            }
            if step.text.chars().count() > MAX_STEP_CHARS {
                return Err(format!(
                    "{}: step {n} is longer than {MAX_STEP_CHARS} characters",
                    a.id
                ));
            }
            if step
                .read
                .as_deref()
                .is_some_and(|r| !r.starts_with("https://"))
            {
                return Err(format!("{}: step {n} read must be https", a.id));
            }
            if let Some(problem) = step
                .read_to
                .as_deref()
                .and_then(|to| read_to_problem(step.read.as_deref(), to))
            {
                return Err(format!("{}: step {n} read_to {problem}", a.id));
            }
            if step.command.as_deref().is_some_and(mentions_sudo) {
                return Err(format!("{}: step {n} must never use sudo", a.id));
            }
            if let Some(problem) = step.check.as_ref().and_then(check_problem) {
                return Err(format!("{}: step {n} check {problem}", a.id));
            }
            if let Some(b) = &step.built {
                if step.check.is_none() {
                    return Err(format!(
                        "{}: step {n} built needs a step with a check",
                        a.id
                    ));
                }
                if b.title.is_none() {
                    return Err(format!("{}: step {n} built needs a title", a.id));
                }
                if let Some(problem) = built_problem(b) {
                    return Err(format!("{}: step {n} built {problem}", a.id));
                }
            }
            if step
                .command
                .as_deref()
                .is_some_and(|c| !placeholders_well_formed(c))
            {
                return Err(format!(
                    "{}: step {n} has a < that is not a <placeholder>",
                    a.id
                ));
            }
        }
        if let Some(problem) = a.reading.iter().find_map(reading_problem) {
            return Err(format!("{}: {problem}", a.id));
        }
        if let Some(problem) = a.built.as_ref().and_then(built_problem) {
            return Err(format!("{}: built {problem}", a.id));
        }
        if let Some(problem) = extras_problem(a, &ids) {
            return Err(format!("{}: {problem}", a.id));
        }
        if a.run_command.as_deref().is_some_and(mentions_sudo) {
            return Err(format!("{}: run_command must never use sudo", a.id));
        }
        for step in &a.setup {
            if let SetupStep::Run { label, .. } = step {
                if label.trim().is_empty() {
                    return Err(format!("{}: setup run step needs a label", a.id));
                }
            }
            for argv in step.argvs() {
                if argv.is_empty() {
                    return Err(format!("{}: empty argv", a.id));
                }
                if argv.iter().any(|arg| arg == "sudo") {
                    return Err(format!("{}: setup must never use sudo", a.id));
                }
            }
        }
    }
    let unreachable = unreachable_activities(catalog);
    if !unreachable.is_empty() {
        return Err(format!("unreachable unlock thresholds: {unreachable:?}"));
    }
    Ok(())
}

/// Iterative closure: start with zero-threshold activities, add the points of
/// everything unlocked so far, unlock more (an `after` activity once the one
/// it follows is unlocked), repeat until nothing changes.
pub fn unreachable_activities(catalog: &Catalog) -> Vec<String> {
    let mut unlocked: BTreeSet<&str> = BTreeSet::new();
    loop {
        let points: u32 = catalog
            .activities
            .iter()
            .filter(|a| unlocked.contains(a.id.as_str()))
            .map(|a| a.points)
            .sum();
        let before = unlocked.len();
        for a in &catalog.activities {
            let after_ok = a
                .after
                .as_deref()
                .is_none_or(|after| unlocked.contains(after));
            if a.unlock_points <= points && after_ok {
                unlocked.insert(a.id.as_str());
            }
        }
        if unlocked.len() == before {
            break;
        }
    }
    catalog
        .activities
        .iter()
        .filter(|a| !unlocked.contains(a.id.as_str()))
        .map(|a| a.id.clone())
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn activity(id: &str, points: u32, unlock_points: u32) -> Activity {
        Activity {
            id: id.into(),
            section: Section::Coding,
            track: "t".into(),
            title: id.into(),
            blurb: String::new(),
            links: Vec::new(),
            points,
            unlock_points,
            after: None,
            folder: None,
            template: None,
            setup: Vec::new(),
            level: Level::Beginner,
            time: "1 evening".into(),
            run_command: None,
            open_file: None,
            project_panel: false,
            reading: Vec::new(),
            steps: (1..=3).map(|i| step(&format!("Step {i}"))).collect(),
            built: None,
            extras: Vec::new(),
        }
    }
    fn step(text: &str) -> GuideStep {
        GuideStep {
            text: text.into(),
            command: None,
            new_terminal: false,
            read: None,
            read_to: None,
            check: None,
            built: None,
        }
    }

    fn good_check() -> StepCheck {
        StepCheck {
            argv: vec!["cargo".into(), "run".into(), "--quiet".into()],
            stdin: None,
            timeout_secs: Some(180),
            expect: Expect {
                exit: Some(ExitExpect::Success),
                ..Expect::default()
            },
            hint: "Read the compiler error.".into(),
            label: None,
        }
    }
    fn only(a: Activity) -> Catalog {
        Catalog {
            sections: Vec::new(),
            skills: Vec::new(),
            activities: vec![a],
        }
    }

    #[test]
    fn embedded_catalog_loads_and_validates() {
        let catalog = load().expect("catalog loads");
        assert!(catalog.activities.len() >= 20);
    }

    #[test]
    fn ids_are_unique() {
        let catalog = load().unwrap();
        let ids: BTreeSet<_> = catalog.activities.iter().map(|a| &a.id).collect();
        assert_eq!(ids.len(), catalog.activities.len());
    }

    #[test]
    fn no_step_uses_sudo() {
        let catalog = load().unwrap();
        for a in &catalog.activities {
            for step in &a.setup {
                for argv in step.argvs() {
                    assert!(!argv.iter().any(|x| x == "sudo"), "{} uses sudo", a.id);
                }
            }
        }
    }

    #[test]
    fn every_threshold_is_reachable() {
        assert!(unreachable_activities(&load().unwrap()).is_empty());
    }

    #[test]
    fn each_section_has_two_starters() {
        let catalog = load().unwrap();
        for section in [Section::Coding, Section::Puzzles, Section::Homelab] {
            let starters = catalog
                .activities
                .iter()
                .filter(|a| a.section == section && a.unlock_points == 0)
                .count();
            assert!(starters >= 2, "{section:?} has {starters} starters");
        }
        for info in &catalog.sections {
            assert!(catalog.activities.iter().any(|a| a.section == info.id));
        }
    }

    #[test]
    fn course_sections_are_paths_in_one_folder() {
        let catalog = load().unwrap();
        for (section, folder, count) in [
            (Section::Nand2tetris, "nand2tetris", 12),
            (Section::Geolocation, "geolocation", 7),
            (Section::Repair, "repair", 7),
        ] {
            let acts: Vec<&Activity> = catalog
                .activities
                .iter()
                .filter(|a| a.section == section)
                .collect();
            assert_eq!(acts.len(), count, "{section:?}");
            // One way in, open from the start; the rest open when the
            // activity before them in the same section is finished.
            let starts: Vec<&str> = acts
                .iter()
                .filter(|a| a.after.is_none())
                .map(|a| a.id.as_str())
                .collect();
            assert_eq!(starts.len(), 1, "{section:?} starts: {starts:?}");
            for a in &acts {
                assert_eq!(a.unlock_points, 0, "{}", a.id);
                assert_eq!(a.folder_name(), folder, "{}", a.id);
                if let Some(after) = a.after.as_deref() {
                    assert_eq!(catalog.get(after).unwrap().section, section, "{}", a.id);
                }
            }
        }
        let info = |id: Section| catalog.sections.iter().find(|s| s.id == id).unwrap();
        assert!(info(Section::Repair).notice.as_ref().unwrap().items.len() >= 4);
        assert!(info(Section::Geolocation).notice.is_some());
    }
    #[test]
    fn opensource_is_one_path() {
        let catalog = load().unwrap();
        let acts: Vec<&Activity> = catalog
            .activities
            .iter()
            .filter(|a| a.section == Section::Opensource)
            .collect();
        let starts: Vec<&str> = acts
            .iter()
            .filter(|a| a.after.is_none())
            .map(|a| a.id.as_str())
            .collect();
        assert_eq!(starts, vec!["oss-start"]);
        for a in &acts {
            assert_eq!(a.unlock_points, 0, "{}", a.id);
            if let Some(after) = a.after.as_deref() {
                assert_eq!(
                    catalog.get(after).unwrap().section,
                    Section::Opensource,
                    "{}",
                    a.id
                );
            }
        }
        let situations = [
            ("git-commits", "commits", "git-learn-branching"),
            ("git-branch", "branch", "git-commits"),
            ("git-merge", "merge", "git-branch"),
            ("git-conflict", "conflict", "git-merge"),
            ("git-rebase", "rebase", "git-conflict"),
            ("git-fork-sync", "fork-sync", "git-rebase"),
        ];
        for (id, situation, after) in situations {
            let a = catalog.get(id).unwrap_or_else(|| panic!("missing {id}"));
            assert_eq!(a.section, Section::Opensource, "{id}");
            assert_eq!(a.after.as_deref(), Some(after), "{id}");
            assert_eq!(a.template.as_deref(), Some("git-practice"), "{id}");
            assert_eq!(a.folder_name(), id);
            assert!(
                a.setup.iter().any(|s| matches!(
                    s,
                    SetupStep::Run { argv, .. } if argv == &["python3", "practice.py", situation]
                )),
                "{id} does not run practice.py {situation}"
            );
        }
        let info = catalog
            .sections
            .iter()
            .find(|s| s.id == Section::Opensource)
            .unwrap();
        assert_eq!(info.notice.as_ref().unwrap().title, "Before you contribute");
    }
    #[test]
    fn opensource_covers_the_brief() {
        let catalog = load().unwrap();
        let acts: Vec<&Activity> = catalog
            .activities
            .iter()
            .filter(|a| a.section == Section::Opensource)
            .collect();
        let ids: Vec<&str> = acts.iter().map(|a| a.id.as_str()).collect();
        assert_eq!(
            ids,
            vec![
                "oss-start",
                "git-learn-branching",
                "git-oh-my-git",
                "git-commits",
                "git-branch",
                "git-merge",
                "git-conflict",
                "git-rebase",
                "git-fork-sync",
                "course-01-fork",
                "course-02-issue",
                "course-03-fix",
                "course-04-pr",
                "course-05-review",
                "gh-intro",
                "gh-egghead",
                "gh-conflicts",
                "first-contributions",
                "gh-review",
                "bugs-good-report",
                "bugs-nightly",
                "distro-vm",
                "distro-test-day",
                "distro-release-testing",
                "triage-reproduce",
                "code-sqlfluff-setup",
                "code-sqlfluff-dialect",
                "code-docs-alternative",
                "code-next-issues",
                "code-packaging",
            ]
        );
        let mut tracks: Vec<&str> = Vec::new();
        for a in &acts {
            if !tracks.contains(&a.track.as_str()) {
                tracks.push(&a.track);
            }
        }
        assert_eq!(
            tracks,
            vec![
                "Start here",
                "Git by hand",
                "Practice contribution",
                "GitHub practice",
                "Bug reports",
                "Distro testing",
                "Triage",
                "First real contribution",
            ]
        );
        let urls: Vec<&str> = acts
            .iter()
            .flat_map(|a| a.links.iter().map(|l| l.url.as_str()))
            .collect();
        for needle in [
            "learngitbranching.js.org",
            "ohmygit.org",
            "skills.github.com",
            "github.com/skills/introduction-to-github",
            "github.com/skills/review-pull-requests",
            "github.com/skills/resolve-merge-conflicts",
            "egghead.io/courses/how-to-contribute-to-an-open-source-project-on-github",
            "github.com/firstcontributions/first-contributions",
            "opensource.guide",
            "goodfirstissue.dev",
            "up-for-grabs.net",
            "github.com/sqlfluff/sqlfluff",
            "bugzilla.mozilla.org/buglist.cgi?bug_status=UNCONFIRMED",
            "fedoraproject.org/wiki/QA/Test_Days",
        ] {
            assert!(
                urls.iter().any(|u| u.contains(needle)),
                "no link to {needle}"
            );
        }
        let text = |id: &str| -> String {
            catalog
                .get(id)
                .unwrap()
                .steps
                .iter()
                .map(|s| s.text.as_str())
                .collect::<Vec<_>>()
                .join("\n")
        };
        let nightly = text("bugs-nightly");
        for word in ["LeechBlock", "uBlock Origin", "Export", "Import"] {
            assert!(nightly.contains(word), "bugs-nightly misses {word}");
        }
        assert!(nightly.contains("Back up") && nightly.contains("Restore"));
        let vm = text("distro-vm");
        for word in ["aarch64", "VMware Fusion", "UTM"] {
            assert!(vm.contains(word), "distro-vm misses {word}");
        }
    }
    #[test]
    fn linux_lives_in_homelab_and_bandit() {
        let catalog = load().unwrap();
        let basics = catalog.get("homelab-linux-basics").unwrap();
        assert_eq!(basics.section, Section::Homelab);
        assert_eq!(basics.unlock_points, 0);
        let bandit = catalog.get("bandit").unwrap();
        assert_eq!(bandit.steps.len(), 8);
        assert!(bandit.blurb.contains("Fedora VM from Open source"));
    }
    #[test]
    fn every_link_is_https() {
        // Existing http-only pages kept as they are.
        let exceptions = ["http://www.softwareishard.com/blog/har-12-spec/"];
        for a in &load().unwrap().activities {
            for l in &a.links {
                assert!(
                    l.url.starts_with("https://") || exceptions.contains(&l.url.as_str()),
                    "{}: {} is not https",
                    a.id,
                    l.url
                );
            }
        }
    }
    #[test]
    fn step_read_must_be_https() {
        for url in [
            "http://doc.rust-lang.org/book/",
            "doc.rust-lang.org",
            "javascript:alert(1)",
        ] {
            let mut a = activity("a", 10, 0);
            a.steps[1].read = Some(url.into());
            assert!(validate(&only(a))
                .unwrap_err()
                .contains("a: step 2 read must be https"));
        }
        let mut a = activity("a", 10, 0);
        a.steps[1].read = Some("https://doc.rust-lang.org/book/ch01-03-hello-cargo.html".into());
        assert!(validate(&only(a)).is_ok());
        for a in &load().unwrap().activities {
            for s in &a.steps {
                if let Some(r) = &s.read {
                    assert!(r.starts_with("https://"), "{}: {r}", a.id);
                }
            }
        }
    }
    #[test]
    fn validate_rejects_bad_checks() {
        let with = |f: &dyn Fn(&mut StepCheck)| {
            let mut c = good_check();
            f(&mut c);
            let mut a = activity("a", 10, 0);
            a.steps[1].check = Some(c);
            validate(&only(a))
        };
        assert!(with(&|_| {}).is_ok());
        for (f, msg) in [
            (
                (|c: &mut StepCheck| c.argv.clear()) as fn(&mut StepCheck),
                "a: step 2 check empty argv",
            ),
            (
                |c: &mut StepCheck| c.argv = vec!["sudo".into(), "ls".into()],
                "a: step 2 check must never use sudo",
            ),
            (
                |c: &mut StepCheck| c.hint = " ".into(),
                "a: step 2 check needs a hint",
            ),
            (
                |c: &mut StepCheck| c.expect = Expect::default(),
                "a: step 2 check expects nothing",
            ),
            (
                |c: &mut StepCheck| c.expect.stdout_regex = Some("(".into()),
                "a: step 2 check bad regex",
            ),
            (
                |c: &mut StepCheck| c.timeout_secs = Some(0),
                "a: step 2 check timeout must be 1 to 600 seconds",
            ),
            (
                |c: &mut StepCheck| c.timeout_secs = Some(601),
                "a: step 2 check timeout must be 1 to 600 seconds",
            ),
        ] {
            let err = with(&f).unwrap_err();
            assert!(err.contains(msg), "{err}");
        }
        // Each kind of expectation alone is enough.
        let kinds: [fn(&mut Expect); 7] = [
            |e| e.stdout_has = vec!["x".into()],
            |e| e.stdout_any = vec!["x".into()],
            |e| e.stdout_lacks = vec!["x".into()],
            |e| e.stdout_lines = Some(vec!["1".into()]),
            |e| e.stdout_regex = Some(r"\d+".into()),
            |e| e.output_has = vec!["x".into()],
            |e| e.report = true,
        ];
        for kind in kinds {
            assert!(with(&|c| {
                c.expect = Expect::default();
                kind(&mut c.expect);
            })
            .is_ok());
        }
    }

    #[test]
    fn checks_are_where_the_plan_puts_them() {
        let catalog = load().unwrap();
        let checked = |id: &str| -> Vec<usize> {
            catalog
                .get(id)
                .unwrap_or_else(|| panic!("missing {id}"))
                .steps
                .iter()
                .enumerate()
                .filter(|(_, s)| s.check.is_some())
                .map(|(i, _)| i + 1)
                .collect()
        };
        assert_eq!(checked("rust-book"), vec![2]);
        assert_eq!(checked("rust-guessing-game"), vec![1, 5, 7]);
        assert_eq!(checked("rust-book-ch3"), vec![1, 2, 4]);
        assert_eq!(checked("python-har-reader"), vec![1, 3, 4, 5]);
        assert_eq!(checked("python-http-by-hand"), vec![7]);
        assert_eq!(checked("python-dns-lookup"), vec![7]);
        assert_eq!(checked("aoc-archive"), vec![4, 5]);
        for id in [
            "git-commits",
            "git-branch",
            "git-merge",
            "git-conflict",
            "git-rebase",
            "git-fork-sync",
            "n2t-07-vm-stack",
            "n2t-08-vm-functions",
            "n2t-11-codegen",
            "n2t-12-os",
        ] {
            let last = catalog.get(id).unwrap().steps.len();
            assert_eq!(checked(id), vec![last], "{id}");
            let c = catalog.get(id).unwrap().steps[last - 1]
                .check
                .clone()
                .unwrap();
            assert!(c.expect.report && c.expect.exit == Some(ExitExpect::Success));
            assert_eq!(c.argv[..2], ["python3", "check.py"], "{id}");
        }
        assert_eq!(checked("n2t-06-assembler"), vec![7]);
        assert_eq!(checked("n2t-10-parser"), vec![6]);
        for id in ["rustlings", "bandit", "python-chat-room", "course-03-fix"] {
            assert!(checked(id).is_empty(), "{id}");
        }
        // Hints point the way in words; they never hold code.
        for a in &catalog.activities {
            for (i, s) in a.steps.iter().enumerate() {
                if let Some(c) = &s.check {
                    assert!(
                        !crate::maintainer::contains_code(&c.hint),
                        "{} step {}: {}",
                        a.id,
                        i + 1,
                        c.hint
                    );
                }
            }
        }
        let squares = catalog.get("rust-book-ch3").unwrap().steps[3]
            .check
            .clone()
            .unwrap();
        let want: Vec<String> = (1..=10).map(|n: u32| (n * n).to_string()).collect();
        assert_eq!(squares.expect.stdout_lines, Some(want));
    }

    #[test]
    fn the_rust_book_runs_in_book_order() {
        let catalog = load().unwrap();
        let ids = ["rust-book", "rust-guessing-game", "rust-book-ch3"];
        let pos = |id: &str| catalog.activities.iter().position(|a| a.id == id).unwrap();
        assert!(pos(ids[0]) < pos(ids[1]) && pos(ids[1]) < pos(ids[2]));
        assert_eq!(catalog.get(ids[0]).unwrap().after, None);
        assert_eq!(catalog.get(ids[1]).unwrap().after.as_deref(), Some(ids[0]));
        assert_eq!(catalog.get(ids[2]).unwrap().after.as_deref(), Some(ids[1]));
        assert_eq!(catalog.get(ids[2]).unwrap().folder_name(), "rust-book");
        let m = content::index()
            .iter()
            .find(|m| m.id == "rust-book")
            .unwrap();
        let at = |page: &str| toc_pos(m, page).unwrap();
        // The reading ranges join up: every page from 1 to 3.5, none twice.
        let mut next = at("ch01-00-getting-started");
        for id in ids {
            for r in &catalog.get(id).unwrap().reading {
                assert_eq!(at(&r.from), next, "{id} starts at {}", r.from);
                next = at(&r.to) + 1;
            }
        }
        assert_eq!(next, at("ch03-05-control-flow") + 1);
        // Each step names the sections it reads: "1.3 Hello, Cargo!", or
        // on chapter 2, which has no numbered sections, the heading.
        let mut read_pages = Vec::new();
        for id in ids {
            for (i, s) in catalog.get(id).unwrap().steps.iter().enumerate() {
                let Some(read) = s.read.as_deref() else {
                    continue;
                };
                let (_, page) = content::resolve(read).unwrap();
                let anchor = read.split_once('#').map(|(_, a)| a);
                let entry = &m.toc[at(&page)];
                let number = entry.number.as_deref().unwrap();
                if let (Some(a), false) = (anchor, number.contains('.')) {
                    let heading = a.replace('-', " ");
                    assert!(
                        s.text.to_lowercase().contains(&heading),
                        "{id} step {}",
                        i + 1
                    );
                } else {
                    let end = s.read_to.as_deref().map_or(at(&page), at);
                    for e in &m.toc[at(&page)..=end] {
                        let label = format!("{} {}", e.number.as_deref().unwrap(), e.title);
                        assert!(
                            s.text.contains(&label),
                            "{id} step {} misses {label}",
                            i + 1
                        );
                    }
                }
                read_pages.push(at(&page));
            }
        }
        // And the steps never go back in the book.
        assert!(
            read_pages.windows(2).all(|w| w[0] <= w[1]),
            "{read_pages:?}"
        );
    }
    #[test]
    fn practice_contribution_is_five_stages_with_the_project_view() {
        let catalog = load().unwrap();
        let stages = [
            ("course-01-fork", "git-fork-sync"),
            ("course-02-issue", "course-01-fork"),
            ("course-03-fix", "course-02-issue"),
            ("course-04-pr", "course-03-fix"),
            ("course-05-review", "course-04-pr"),
        ];
        for (id, after) in stages {
            let a = catalog.get(id).unwrap_or_else(|| panic!("missing {id}"));
            assert_eq!(a.section, Section::Opensource, "{id}");
            assert_eq!(a.track, "Practice contribution", "{id}");
            assert_eq!(a.after.as_deref(), Some(after), "{id}");
            assert_eq!(a.folder_name(), crate::course::FOLDER, "{id}");
            assert_eq!(a.template.as_deref(), Some("contribution-course"), "{id}");
        }
        let with_panel: Vec<&str> = catalog
            .activities
            .iter()
            .filter(|a| a.project_panel)
            .map(|a| a.id.as_str())
            .collect();
        assert_eq!(with_panel, stages.map(|(id, _)| id));
        assert_eq!(catalog.get("course-03-fix").unwrap().level, Level::UsesSql);
    }
    #[test]
    fn nand2tetris_covers_projects_1_to_12_in_order() {
        let catalog = load().unwrap();
        let projects: Vec<&Activity> = catalog
            .activities
            .iter()
            .filter(|a| a.section == Section::Nand2tetris)
            .collect();
        for (i, a) in projects.iter().enumerate() {
            assert!(
                a.title.starts_with(&format!("Project {}:", i + 1)),
                "{}",
                a.title
            );
            if i > 0 {
                assert_eq!(a.after.as_deref(), Some(projects[i - 1].id.as_str()));
            }
            let downloads = a
                .setup
                .iter()
                .any(|s| matches!(s, SetupStep::Run { argv, .. } if argv[0] == "curl"));
            // Part I runs in the online IDE; Part II needs the course files.
            assert_eq!(downloads, i >= 5, "{}", a.id);
            if !downloads {
                continue;
            }
            // The zip is checked against the template's SHA-256 before unzip.
            let argv: Vec<&Vec<String>> = a
                .setup
                .iter()
                .filter_map(|s| match s {
                    SetupStep::Run { argv, .. } => Some(argv),
                    _ => None,
                })
                .collect();
            let pos = |p: &str| argv.iter().position(|v| v[0] == p).unwrap();
            assert!(
                pos("curl") < pos("shasum") && pos("shasum") < pos("unzip"),
                "{}",
                a.id
            );
            assert_eq!(
                argv[pos("shasum")][1..],
                ["-a", "256", "-c", "nand2tetris.zip.sha256"]
            );
            let files = crate::setup::template_files(a.template.as_deref().unwrap()).unwrap();
            let (_, sum) = files
                .iter()
                .find(|(rel, _)| rel.as_os_str() == "nand2tetris.zip.sha256")
                .unwrap_or_else(|| panic!("{}: no nand2tetris.zip.sha256", a.id));
            assert_eq!(
                std::str::from_utf8(sum).unwrap(),
                "22be29e048f1b90f58dc3c211bb870cc21ca4c680b6ecadff5d9db5bb213a8b4  nand2tetris.zip.part\n"
            );
        }
    }
    #[test]
    fn after_must_name_another_activity_and_chains_unlock() {
        let mut first = activity("a", 10, 0);
        first.after = Some("missing".into());
        assert!(validate(&only(first)).unwrap_err().contains("after"));
        let mut own = activity("a", 10, 0);
        own.after = Some("a".into());
        assert!(validate(&only(own)).is_err());
        let mut b = activity("b", 10, 0);
        b.after = Some("a".into());
        let mut c = activity("c", 10, 0);
        c.after = Some("d".into());
        let mut d = activity("d", 10, 0);
        d.after = Some("c".into());
        let chain = Catalog {
            sections: Vec::new(),
            skills: Vec::new(),
            activities: vec![activity("a", 10, 0), b, c, d],
        };
        assert_eq!(unreachable_activities(&chain), vec!["c", "d"]);
        let mut bad_folder = activity("a", 10, 0);
        bad_folder.folder = Some("../x".into());
        assert!(validate(&only(bad_folder)).unwrap_err().contains("folder"));
    }
    #[test]
    fn coding_has_tauri_flask_and_react() {
        let catalog = load().unwrap();
        for id in ["tauri-from-scratch", "flask-first-app", "react-from-zero"] {
            let a = catalog.get(id).unwrap_or_else(|| panic!("missing {id}"));
            assert_eq!(a.section, Section::Coding);
        }
        assert!(catalog.activities.iter().any(|a| a.track == "Tauri"));
        let tauri = catalog.get("tauri-from-scratch").unwrap();
        assert_eq!(tauri.template.as_deref(), Some("tauri-hello"));
        assert!(!tauri.setup.iter().any(|s| matches!(
            s,
            SetupStep::RequireTool { tool, .. } if tool == "cargo-tauri"
        )));
    }
    #[test]
    fn every_activity_has_steps_and_level() {
        let catalog = load().unwrap();
        for a in &catalog.activities {
            assert!((4..=8).contains(&a.steps.len()), "{} steps", a.id);
            assert!(!a.time.is_empty(), "{} time", a.id);
            assert!(!a.blurb.is_empty(), "{} blurb", a.id);
        }
        for id in [
            "python-http-by-hand",
            "python-dns-lookup",
            "python-chat-room",
            "python-har-reader",
            "python-agent-loop",
            "python-tool-calling",
            "aoc-archive",
        ] {
            let a = catalog.get(id).unwrap_or_else(|| panic!("missing {id}"));
            assert_eq!(a.level, Level::UsesPython, "{id}");
            assert!(
                a.run_command.as_deref().unwrap().starts_with("python3"),
                "{id}"
            );
        }
        assert_eq!(
            catalog.get("portswigger-academy").unwrap().level,
            Level::UsesSql
        );
    }
    #[test]
    fn validate_rejects_bad_steps_and_time() {
        assert!(validate(&only(activity("a", 10, 0))).is_ok());
        let mut few = activity("a", 10, 0);
        few.steps.truncate(2);
        assert!(validate(&only(few)).unwrap_err().contains("2 steps"));
        let mut many = activity("a", 10, 0);
        many.steps = (0..9).map(|_| step("x")).collect();
        assert!(validate(&only(many)).unwrap_err().contains("9 steps"));
        let mut empty = activity("a", 10, 0);
        empty.steps[1] = step("  ");
        assert!(validate(&only(empty))
            .unwrap_err()
            .contains("step 2 is empty"));
        let mut long = activity("a", 10, 0);
        long.steps[0] = step(&"x".repeat(301));
        assert!(validate(&only(long))
            .unwrap_err()
            .contains("longer than 300"));
        let mut no_time = activity("a", 10, 0);
        no_time.time = String::new();
        assert!(validate(&only(no_time)).unwrap_err().contains("time"));
    }
    #[test]
    fn validate_rejects_sudo_in_commands() {
        let mut in_step = activity("a", 10, 0);
        in_step.steps[2].command = Some("cd x && sudo nmap -sn 10.0.0.0/24".into());
        assert!(validate(&only(in_step)).unwrap_err().contains("step 3"));
        let mut in_run = activity("a", 10, 0);
        in_run.run_command = Some("/usr/bin/sudo ls".into());
        assert!(validate(&only(in_run)).unwrap_err().contains("run_command"));
        let mut fine = activity("a", 10, 0);
        fine.run_command = Some("python3 pseudocode.py".into());
        assert!(validate(&only(fine)).is_ok());
    }

    #[test]
    fn validate_rejects_sudo_duplicates_and_unreachable() {
        let mut sudo = activity("a", 10, 0);
        sudo.setup.push(SetupStep::Run {
            label: "List".into(),
            argv: vec!["sudo".into(), "ls".into()],
            skip_if_exists: None,
        });
        let c = Catalog {
            sections: Vec::new(),
            skills: Vec::new(),
            activities: vec![sudo],
        };
        assert!(validate(&c).unwrap_err().contains("sudo"));

        let c = Catalog {
            sections: Vec::new(),
            skills: Vec::new(),
            activities: vec![activity("a", 10, 0), activity("a", 10, 0)],
        };
        assert!(validate(&c).unwrap_err().contains("duplicate"));

        let c = Catalog {
            sections: Vec::new(),
            skills: Vec::new(),
            activities: vec![
                activity("a", 10, 0),
                activity("b", 10, 10),
                activity("c", 5, 30),
            ],
        };
        assert_eq!(unreachable_activities(&c), vec!["c".to_string()]);
    }

    #[test]
    fn validate_checks_placeholders_and_run_labels() {
        for ok in [
            "ssh <your-server>",
            "dig @<your-server-ip> example.com",
            "wg pubkey > laptop.pub",
        ] {
            let mut a = activity("a", 10, 0);
            a.steps[0].command = Some(ok.into());
            assert!(validate(&only(a)).is_ok(), "{ok}");
        }
        for bad in ["sort < input.txt", "ssh <Your Server>", "ssh <>"] {
            let mut a = activity("a", 10, 0);
            a.steps[0].command = Some(bad.into());
            assert!(
                validate(&only(a)).unwrap_err().contains("<placeholder>"),
                "{bad}"
            );
        }
        let mut unlabelled = activity("a", 10, 0);
        unlabelled.setup.push(SetupStep::Run {
            label: " ".into(),
            argv: vec!["npm".into(), "install".into()],
            skip_if_exists: None,
        });
        assert!(validate(&only(unlabelled)).unwrap_err().contains("label"));
    }
    #[test]
    fn homelab_placeholder_commands_are_in_the_catalog() {
        // The Lesson types these without Enter (guide.ts hasPlaceholder).
        let catalog = load().unwrap();
        let with_placeholder: Vec<&str> = catalog
            .activities
            .iter()
            .flat_map(|a| a.steps.iter().filter_map(|s| s.command.as_deref()))
            .filter(|c| c.contains('<'))
            .collect();
        assert!(with_placeholder.contains(&"ssh <your-server>"));
        assert!(with_placeholder.contains(&"nmap -sn <your-subnet>"));
        assert!(with_placeholder.iter().all(|c| placeholders_well_formed(c)));
    }
    #[test]
    fn validate_checks_reading_and_read_to() {
        let range = |source: &str, from: &str, to: &str| ReadingRange {
            source: source.into(),
            from: from.into(),
            to: to.into(),
        };
        let with_reading = |r: ReadingRange| {
            let mut a = activity("a", 10, 0);
            a.reading = vec![r];
            validate(&only(a))
        };
        assert!(with_reading(range(
            "rust-book",
            "ch01-00-getting-started",
            "ch01-03-hello-cargo"
        ))
        .is_ok());
        assert!(with_reading(range("bandit", "bandit0", "bandit0")).is_ok());
        for (r, msg) in [
            (range("nope", "a", "b"), "a: reading source nope is not bundled"),
            (
                range("rust-book", "nope", "ch01-03-hello-cargo"),
                "a: reading range nope..ch01-03-hello-cargo names a page rust-book does not have",
            ),
            (
                range("rust-book", "ch01-00-getting-started", "nope"),
                "a: reading range ch01-00-getting-started..nope names a page",
            ),
            (
                range("rust-book", "ch01-03-hello-cargo", "ch01-00-getting-started"),
                "a: reading range ch01-03-hello-cargo..ch01-00-getting-started ends before it starts",
            ),
        ] {
            let err = with_reading(r).unwrap_err();
            assert!(err.contains(msg), "{err}");
        }
        let with_read_to = |read: Option<&str>, to: &str| {
            let mut a = activity("a", 10, 0);
            a.steps[1].read = read.map(String::from);
            a.steps[1].read_to = Some(to.into());
            validate(&only(a))
        };
        let data_types = "https://doc.rust-lang.org/book/ch03-02-data-types.html#scalar-types";
        assert!(with_read_to(Some(data_types), "ch03-05-control-flow").is_ok());
        assert!(with_read_to(Some(data_types), "ch03-02-data-types").is_ok());
        for (read, to, msg) in [
            (None, "ch03-05-control-flow", "a: step 2 read_to needs a read"),
            (
                Some("https://example.com/"),
                "ch03-05-control-flow",
                "a: step 2 read_to needs a read on a bundled page",
            ),
            (
                Some(data_types),
                "bandit3",
                "a: step 2 read_to bandit3 is not a page of rust-book",
            ),
            (
                Some(data_types),
                "ch03-01-variables-and-mutability",
                "a: step 2 read_to ch03-01-variables-and-mutability comes before ch03-02-data-types",
            ),
        ] {
            let err = with_read_to(read, to).unwrap_err();
            assert!(err.contains(msg), "{err}");
        }
    }

    #[test]
    fn the_reading_model_is_in_the_catalog() {
        let catalog = load().unwrap();
        let reading = |id: &str| -> Vec<(String, String, String)> {
            catalog
                .get(id)
                .unwrap()
                .reading
                .iter()
                .map(|r| (r.source.clone(), r.from.clone(), r.to.clone()))
                .collect()
        };
        let r = |s: &str, f: &str, t: &str| (s.to_string(), f.to_string(), t.to_string());
        assert_eq!(
            reading("rust-book"),
            vec![r(
                "rust-book",
                "ch01-00-getting-started",
                "ch01-03-hello-cargo"
            )]
        );
        assert_eq!(
            reading("rust-book-ch3"),
            vec![r(
                "rust-book",
                "ch03-00-common-programming-concepts",
                "ch03-05-control-flow"
            )]
        );
        let guess = "ch02-00-guessing-game-tutorial";
        assert_eq!(
            reading("rust-guessing-game"),
            vec![r("rust-book", guess, guess)]
        );
        assert_eq!(reading("bandit"), vec![r("bandit", "index", "bandit10")]);
        let contribute = "how-to-contribute";
        assert_eq!(
            reading("oss-start"),
            vec![r("opensource-guide", contribute, contribute)]
        );
        let with_range: Vec<String> = catalog
            .activities
            .iter()
            .flat_map(|a| {
                a.steps
                    .iter()
                    .enumerate()
                    .filter(|(_, s)| s.read_to.is_some())
                    .map(|(i, _)| format!("{} {}", a.id, i + 1))
                    .collect::<Vec<_>>()
            })
            .collect();
        assert_eq!(
            with_range,
            vec![
                "rust-book 1",
                "rust-book-ch3 1",
                "rust-book-ch3 3",
                "bandit 1"
            ]
        );
        assert_eq!(
            catalog.get("rust-book-ch3").unwrap().steps[2]
                .read_to
                .as_deref(),
            Some("ch03-05-control-flow")
        );
    }

    /// Every step as (activity, 1-based number, step).
    fn all_steps(catalog: &Catalog) -> Vec<(&Activity, usize, &GuideStep)> {
        catalog
            .activities
            .iter()
            .flat_map(|a| a.steps.iter().enumerate().map(move |(i, s)| (a, i + 1, s)))
            .collect()
    }

    fn without_fragment(url: &str) -> &str {
        url.split('#').next().unwrap_or(url)
    }

    /// A link label as step texts name it: lower-case, without a leading
    /// "the " or "challenge: " and without a trailing "(…)".
    fn norm_label(label: &str) -> String {
        let mut s = label.trim().to_lowercase();
        for prefix in ["the ", "challenge: "] {
            if let Some(rest) = s.strip_prefix(prefix) {
                s = rest.to_string();
            }
        }
        if s.ends_with(')') {
            if let Some(i) = s.rfind('(') {
                s.truncate(i);
            }
        }
        s.trim().to_string()
    }

    fn labels_match(a: &str, b: &str) -> bool {
        let (a, b) = (norm_label(a), norm_label(b));
        !a.is_empty() && !b.is_empty() && (a.starts_with(&b) || b.starts_with(&a))
    }

    #[test]
    fn no_step_text_describes_the_old_layout_or_saving_by_hand() {
        let catalog = load().unwrap();
        let layout = regex::Regex::new(r"(?i)on the right|Course pane|Cmd\+S").unwrap();
        let save = regex::Regex::new(r"\b[Ss]ave\b").unwrap();
        // Here "save" means something other than saving a file in the editor.
        let allowed = [("python-har-reader", 6), ("aoc-archive", 3)];
        let mut saves = Vec::new();
        for (a, n, s) in all_steps(&catalog) {
            assert!(!layout.is_match(&s.text), "{} step {n}: {}", a.id, s.text);
            if save.is_match(&s.text) {
                saves.push((a.id.as_str(), n));
            }
            assert!(
                s.text.chars().count() <= MAX_STEP_CHARS,
                "{} step {n}",
                a.id
            );
        }
        assert_eq!(saves, allowed);
    }

    // The 14 labels at HEAD that are not their link's label exactly, and the
    // link each is expected to match (the last two through PARAPHRASES):
    //   n2t-01-logic 2         the Hardware Simulator -> Hardware Simulator (online IDE)
    //   n2t-04-machine-language 2  the Assembler      -> Assembler (online IDE)
    //   geo-01-first 2         First steps -> First steps in open source research (Bellingcat)
    //   geo-01-first 3         Name that street! -> Challenge: Name that street!
    //   geo-02-clues 3         OSINT Exercise #002 -> OSINT Exercise #002 (Sofia Santos)
    //   geo-03-from-above 2    Fully Stocked -> Challenge: Fully Stocked
    //   geo-04-map-search 1    Finding leads with OSM Search -> Finding leads with OSM Search (Bellingcat guide)
    //   geo-05-sun 1           Using the Sun and the Shadows -> Using the Sun and the Shadows for Geolocation (Bellingcat)
    //   geo-05-sun 5           Seems Fishy -> Challenge: Seems Fishy
    //   geo-06-video 1         A Beginner's Guide to Geolocating Videos -> A Beginner's Guide to Geolocating Videos (Bellingcat)
    //   geo-06-video 3         OSINT Exercise #009 -> OSINT Exercise #009 (Sofia Santos)
    //   repair-07-restart-party 1  Restart Parties -> Restart Parties near you
    //   repair-01-safety 2     iFixit's swollen battery page -> What to do with a swollen battery (iFixit)
    //   gh-egghead 1           the course -> How to Contribute to an Open Source Project on GitHub
    /// Step labels that paraphrase their link, with the link's label.
    const PARAPHRASES: [(&str, usize, &str); 3] = [
        (
            "repair-01-safety",
            2,
            "What to do with a swollen battery (iFixit)",
        ),
        ("repair-02-find", 1, "Facebook Marketplace: free items"),
        (
            "gh-egghead",
            1,
            "How to Contribute to an Open Source Project on GitHub",
        ),
    ];

    #[test]
    fn below_names_the_steps_own_page() {
        let catalog = load().unwrap();
        let below = regex::Regex::new(r"\bbelow\b").unwrap();
        let named = regex::Regex::new(r"\b(?:Open|open|Read|read) (.+?) below\b").unwrap();
        let mut used = Vec::new();
        for (a, n, s) in all_steps(&catalog) {
            if !below.is_match(&s.text) {
                continue;
            }
            let read = s
                .read
                .as_deref()
                .unwrap_or_else(|| panic!("{} step {n} says below but has no read", a.id));
            for cap in named.captures_iter(&s.text) {
                let label = &cap[1];
                let paraphrase = PARAPHRASES
                    .iter()
                    .find(|(id, step, _)| *id == a.id && *step == n);
                let ok = match paraphrase {
                    Some((_, _, link)) => {
                        used.push((a.id.as_str(), n));
                        a.links.iter().any(|l| {
                            l.label == *link && without_fragment(&l.url) == without_fragment(read)
                        })
                    }
                    None => a.links.iter().any(|l| {
                        labels_match(label, &l.label)
                            && without_fragment(&l.url) == without_fragment(read)
                    }),
                };
                assert!(
                    ok,
                    "{} step {n}: {label:?} is not a link to its read {read}",
                    a.id
                );
            }
        }
        let all: Vec<(&str, usize)> = PARAPHRASES.iter().map(|(id, n, _)| (*id, *n)).collect();
        assert_eq!(used, all);
    }

    #[test]
    fn from_docs_names_a_link_other_than_the_steps_own_page() {
        let catalog = load().unwrap();
        let mut seen = Vec::new();
        for (a, n, s) in all_steps(&catalog) {
            for (i, _) in s.text.match_indices("from Docs") {
                let before: String = s.text[..i].chars().rev().take(60).collect();
                let window: String = before.chars().rev().collect::<String>().to_lowercase();
                let ok = a.links.iter().any(|l| {
                    let other = s
                        .read
                        .as_deref()
                        .is_none_or(|r| without_fragment(&l.url) != without_fragment(r));
                    other && window.contains(&norm_label(&l.label))
                });
                assert!(ok, "{} step {n}: from Docs names no other link", a.id);
                seen.push((a.id.as_str(), n));
            }
        }
        assert_eq!(
            seen,
            [
                ("repair-02-find", 1),
                ("repair-06-laptop", 5),
                ("bugs-nightly", 4),
                ("distro-vm", 3),
                ("distro-test-day", 1),
            ]
        );
    }

    #[test]
    fn label_normalisation() {
        assert_eq!(
            norm_label("Hardware Simulator (online IDE)"),
            "hardware simulator"
        );
        assert_eq!(norm_label("the Hardware Simulator"), "hardware simulator");
        assert_eq!(
            norm_label("Challenge: Name that street!"),
            "name that street!"
        );
        assert!(labels_match(
            "First steps",
            "First steps in open source research (Bellingcat)"
        ));
        assert!(!labels_match("Project 2", "Project 1"));
    }

    #[test]
    fn setup_steps_parse_by_kind() {
        let catalog = load().unwrap();
        let flask = catalog.get("flask-first-app").unwrap();
        assert!(matches!(flask.setup[0], SetupStep::RequireTool { .. }));
        assert!(matches!(flask.setup[1], SetupStep::Scaffold));
        assert!(matches!(
            &flask.setup[2],
            SetupStep::Run { skip_if_exists: Some(p), .. } if p == ".venv"
        ));
    }
    fn built(kind: Option<BuiltKind>, capture: Option<Capture>) -> BuiltSpec {
        BuiltSpec {
            title: Some("Squares".into()),
            kind,
            summary: Some("Prints the first ten square numbers.".into()),
            capture,
            ask: None,
            shelf: None,
        }
    }
    fn extra(id: &str, after_step: u32, kind: ExtraKind) -> ExtraDef {
        ExtraDef {
            id: id.into(),
            after_step,
            kind,
            title: "Count the guesses".into(),
            text: "Print how many guesses it took.".into(),
            read: None,
            activity: None,
        }
    }
    #[test]
    fn validate_rejects_bad_built_entries() {
        let with = |b: BuiltSpec| {
            let mut a = activity("a", 10, 0);
            a.built = Some(b);
            validate(&only(a))
        };
        assert!(with(built(Some(BuiltKind::Program), None)).is_ok());
        assert!(with(BuiltSpec::default()).is_ok());
        let cap = |f: &dyn Fn(&mut Capture)| {
            let mut c = Capture::default();
            f(&mut c);
            Some(c)
        };
        // capture.files is fine on any kind (Nand2Tetris project 4).
        assert!(with(built(
            Some(BuiltKind::Program),
            cap(&|c| c.files = vec!["Mult.asm".into(), "*.hdl".into()])
        ))
        .is_ok());
        let long_title = BuiltSpec {
            title: Some("x".repeat(41)),
            ..BuiltSpec::default()
        };
        let long_summary = BuiltSpec {
            summary: Some("x".repeat(121)),
            ..BuiltSpec::default()
        };
        for (b, msg) in [
            (long_title, "a: built title must be 1 to 40"),
            (long_summary, "a: built summary must be 1 to 120"),
            (
                built(None, cap(&|c| c.heading = Some("Project 1".into()))),
                "a: built capture.heading needs an excerpt",
            ),
            (
                built(None, cap(&|c| c.file = Some("../secret.rs".into()))),
                "a: built capture.file \"../secret.rs\" is not a relative path",
            ),
            (
                built(None, cap(&|c| c.excerpt = Some("notes/../../x.md".into()))),
                "is not a relative path",
            ),
            (
                built(None, cap(&|c| c.file = Some("/etc/passwd".into()))),
                "is not a relative path",
            ),
            (
                built(None, cap(&|c| c.files = vec!["src/Not.hdl".into()])),
                "is not name.ext or *.ext",
            ),
            (
                built(None, cap(&|c| c.files = vec!["x.hdl".into(); 21])),
                "more than 20 names",
            ),
            (
                built(Some(BuiltKind::Chips), None),
                "a: built chips needs capture.excerpt or capture.files",
            ),
            (
                built(Some(BuiltKind::Chips), cap(&|c| c.output = true)),
                "chips needs capture.excerpt or capture.files",
            ),
        ] {
            let err = with(b).unwrap_err();
            assert!(err.contains(msg), "{err}");
        }
        // A kind or an ask outside the lists does not parse.
        assert!(serde_json::from_str::<BuiltSpec>(r#"{"kind":"badge"}"#).is_err());
        assert!(serde_json::from_str::<BuiltSpec>(r#"{"ask":"rating"}"#).is_err());
        let ok: BuiltSpec =
            serde_json::from_str(r#"{"kind":"pull_request","ask":"link","title":"A PR"}"#).unwrap();
        assert_eq!(
            (ok.kind, ok.ask),
            (Some(BuiltKind::PullRequest), Some(Ask::Link))
        );
    }
    #[test]
    fn a_step_built_needs_a_check_and_a_title() {
        let mut a = activity("a", 10, 0);
        a.steps[1].built = Some(built(None, None));
        let err = validate(&only(a)).unwrap_err();
        assert!(
            err.contains("a: step 2 built needs a step with a check"),
            "{err}"
        );
        let mut a = activity("a", 10, 0);
        a.steps[1].check = Some(good_check());
        a.steps[1].built = Some(built(None, None));
        assert!(validate(&only(a.clone())).is_ok());
        a.steps[1].built.as_mut().unwrap().title = None;
        assert!(validate(&only(a))
            .unwrap_err()
            .contains("a: step 2 built needs a title"));
    }
    #[test]
    fn validate_rejects_bad_extras() {
        let with = |extras: Vec<ExtraDef>| {
            let mut a = activity("a", 10, 0);
            a.extras = extras;
            let mut c = only(a);
            c.activities.push(activity("b", 10, 0));
            validate(&c)
        };
        let mut pointer = extra("open-b", 2, ExtraKind::Activity);
        pointer.activity = Some("b".into());
        let mut read = extra("read-more", 3, ExtraKind::Bonus);
        read.read = Some("https://doc.rust-lang.org/book/".into());
        assert!(with(vec![
            extra("count", 1, ExtraKind::Bonus),
            extra("converter", 3, ExtraKind::Idea),
            pointer.clone(),
            read,
        ])
        .is_ok());
        let named = |id: &str, f: &dyn Fn(&mut ExtraDef)| {
            let mut x = extra(id, 1, ExtraKind::Bonus);
            f(&mut x);
            x
        };
        for (extras, msg) in [
            (
                vec![extra("x", 0, ExtraKind::Bonus)],
                "a: extra x after_step 0 is not a step",
            ),
            (
                vec![extra("x", 4, ExtraKind::Bonus)],
                "a: extra x after_step 4 is not a step",
            ),
            (
                vec![
                    extra("x", 1, ExtraKind::Bonus),
                    extra("x", 2, ExtraKind::Idea),
                ],
                "a: extra x is listed twice",
            ),
            (
                vec![named("self", &|x| {
                    x.kind = ExtraKind::Activity;
                    x.activity = Some("a".into());
                })],
                "a: extra self activity must not be a itself",
            ),
            (
                vec![named("gone", &|x| {
                    x.kind = ExtraKind::Activity;
                    x.activity = Some("nope".into());
                })],
                "a: extra gone activity \"nope\" is unknown",
            ),
            (
                vec![named("none", &|x| x.kind = ExtraKind::Activity)],
                "a: extra none needs an activity",
            ),
            (
                vec![named("stray", &|x| x.activity = Some("b".into()))],
                "a: extra stray activity is only for an activity extra",
            ),
            (vec![named("Bad Id", &|_| {})], "is not 1 to 40 of a-z"),
            (
                vec![named("t", &|x| x.title = "x".repeat(61))],
                "a: extra t title must be 1 to 60",
            ),
            (
                vec![named("t", &|x| x.text = "x".repeat(301))],
                "a: extra t text must be 1 to 300",
            ),
            (
                vec![named("r", &|x| x.read = Some("http://example.com/".into()))],
                "a: extra r read must be https",
            ),
        ] {
            let err = with(extras).unwrap_err();
            assert!(err.contains(msg), "{err}");
        }
    }
    #[test]
    fn every_activity_gets_a_built_with_a_kind_and_title() {
        let catalog = load().unwrap();
        for a in &catalog.activities {
            let b = a
                .built
                .as_ref()
                .unwrap_or_else(|| panic!("{} has no built", a.id));
            assert!(b.kind.is_some(), "{}", a.id);
            assert!(!b.title.as_deref().unwrap_or("").is_empty(), "{}", a.id);
        }
        let get = |id: &str| catalog.get(id).unwrap().built.clone().unwrap();
        let guess = get("rust-guessing-game");
        assert_eq!(guess.kind, Some(BuiltKind::Program));
        let c = guess.capture.unwrap();
        assert_eq!(c.file.as_deref(), Some("src/main.rs"));
        assert!(c.output);
        assert_eq!(get("repair-02-find").kind, Some(BuiltKind::Device));
        assert_eq!(
            get("repair-02-find").capture.unwrap().excerpt.as_deref(),
            Some("repair-log.md")
        );
        assert_eq!(get("geo-01-first").kind, Some(BuiltKind::Geolocation));
        assert_eq!(get("pihole-by-hand").kind, Some(BuiltKind::Setup));
        assert_eq!(get("bandit").kind, Some(BuiltKind::Notes));
        assert!(get("bandit").capture.unwrap().excerpt.is_some());
        assert!(!get("repair-01-safety").on_shelf());
        assert!(get("repair-02-find").on_shelf());
        assert_eq!(get("oss-start").kind, Some(BuiltKind::Other));
        // A non-Markdown open file is no excerpt.
        assert_eq!(
            get("git-commits").capture.unwrap().excerpt.as_deref(),
            Some("README.md")
        );
        assert_eq!(get("rustlings").capture.unwrap().file, None);
        // The skills are joined to the catalog.
        assert!(!catalog.skills.is_empty());
    }
    #[test]
    fn defaults_fill_only_the_gaps() {
        let mut a = activity("a", 10, 0);
        a.section = Section::Opensource;
        a.open_file = Some("notes.md".into());
        a.built = Some(BuiltSpec {
            kind: Some(BuiltKind::PullRequest),
            ask: Some(Ask::Link),
            ..BuiltSpec::default()
        });
        let mut b = activity("b", 10, 0);
        b.section = Section::Repair;
        b.open_file = Some("repair-log.md".into());
        b.built = Some(BuiltSpec {
            title: Some("A working lamp".into()),
            ..BuiltSpec::default()
        });
        b.steps[0].check = Some(good_check());
        b.steps[0].built = Some(built(None, None));
        let mut c = Catalog {
            sections: Vec::new(),
            skills: Vec::new(),
            activities: vec![a, b],
        };
        fill_defaults(&mut c);
        let pr = c.activities[0].built.clone().unwrap();
        assert_eq!(pr.title.as_deref(), Some("a"));
        assert_eq!(pr.kind, Some(BuiltKind::PullRequest));
        assert_eq!(pr.capture, None);
        let lamp = c.activities[1].built.clone().unwrap();
        assert_eq!(lamp.title.as_deref(), Some("A working lamp"));
        assert_eq!(lamp.kind, Some(BuiltKind::Device));
        assert_eq!(
            lamp.capture.unwrap().excerpt.as_deref(),
            Some("repair-log.md")
        );
        assert_eq!(
            c.activities[1].steps[0].built.as_ref().unwrap().kind,
            Some(BuiltKind::Device)
        );
    }
    #[test]
    fn every_activity_has_a_summary() {
        let catalog = load().unwrap();
        for a in &catalog.activities {
            let summary = a.built.as_ref().and_then(|b| b.summary.as_deref());
            assert!(
                summary.is_some_and(|s| !s.trim().is_empty()),
                "{} has no built summary",
                a.id
            );
        }
    }
    #[test]
    fn coding_puzzles_and_nand2tetris_have_extras() {
        let catalog = load().unwrap();
        let sections = [Section::Coding, Section::Puzzles, Section::Nand2tetris];
        let mut checked = 0;
        for a in catalog
            .activities
            .iter()
            .filter(|a| sections.contains(&a.section))
        {
            assert!(!a.extras.is_empty(), "{} has no extras", a.id);
            checked += 1;
        }
        assert!(checked > 0);
    }
    #[test]
    fn every_chips_entry_names_what_to_capture() {
        let catalog = load().unwrap();
        for a in &catalog.activities {
            let b = a.built.as_ref().unwrap();
            if b.kind == Some(BuiltKind::Chips) {
                let c = b.capture.clone().unwrap_or_default();
                assert!(
                    c.excerpt.is_some() || !c.files.is_empty(),
                    "{} chips has no excerpt or files",
                    a.id
                );
            }
        }
    }
    #[test]
    fn machine_language_is_a_program_not_chips() {
        let catalog = load().unwrap();
        let b = catalog
            .get("n2t-04-machine-language")
            .unwrap()
            .built
            .clone()
            .unwrap();
        assert_eq!(b.kind, Some(BuiltKind::Program));
        assert_eq!(b.title.as_deref(), Some("Mult and Fill"));
        let c = b.capture.unwrap();
        assert_eq!(c.files, ["Mult.asm", "Fill.asm"]);
    }
}
