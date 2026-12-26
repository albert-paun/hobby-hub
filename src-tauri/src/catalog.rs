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
    /// The sub-folder of the activity folder the check runs in; else the
    /// activity's `project_dir`, else the activity folder.
    #[serde(default)]
    pub dir: Option<String>,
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
    /// The part's title inside its course ("Understanding Ownership");
    /// required on course parts, never on singles.
    #[serde(default)]
    pub short_title: Option<String>,
    /// The sub-folder the terminal and checks start in, such as `minigrep`.
    #[serde(default)]
    pub project_dir: Option<String>,
    /// Display only: activities this one goes with.
    #[serde(default)]
    pub pairs_with: Vec<String>,
    /// Where to go after an open-ended single.
    #[serde(default)]
    pub keep_going: Vec<ContinueLink>,
    /// The course this activity is a part of, filled in at `load`.
    #[serde(default, skip_deserializing)]
    pub course: Option<String>,
}

/// What a course calls its parts: "Chapter 4 of 21", "3 of 9 parts".
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum PartName {
    Chapter,
    Part,
    Project,
}
impl PartName {
    /// The word as part titles write it.
    pub fn word(self) -> &'static str {
        match self {
            PartName::Chapter => "chapter",
            PartName::Part => "part",
            PartName::Project => "project",
        }
    }
}

/// A place to go next: a web page (`url`) or a course in the app (`course`).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ContinueLink {
    pub label: String,
    /// https, opens in the browser.
    #[serde(default)]
    pub url: Option<String>,
    /// A course id, opens its page.
    #[serde(default)]
    pub course: Option<String>,
    /// One line under the label on the course page.
    #[serde(default)]
    pub text: Option<String>,
}

fn one() -> u32 {
    1
}

/// An ordered list of activities of one section and track, each unlocked by
/// finishing the one before. `parts` is the only place membership and order
/// are written.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CourseDef {
    pub id: String,
    pub section: Section,
    pub track: String,
    pub title: String,
    pub blurb: String,
    pub part_name: PartName,
    /// The number of the first part. Nand2Tetris Part II starts at 6,
    /// because the projects are numbered 1 to 12 across both courses.
    #[serde(default = "one")]
    pub number_from: u32,
    /// The course name inside part titles when it differs from `title`.
    #[serde(default)]
    pub title_in_parts: Option<String>,
    #[serde(default)]
    pub by: Option<String>,
    #[serde(default)]
    pub source: Option<Link>,
    pub parts: Vec<String>,
    #[serde(default)]
    pub keep_going: Vec<ContinueLink>,
}

/// A numbered order of courses that fills one section track, shown on the
/// section page with a blurb and a "Builds on" line.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PathDef {
    pub id: String,
    pub section: Section,
    pub track: String,
    pub blurb: String,
    pub courses: Vec<String>,
    /// Courses outside the path that it assumes, linked from the track.
    #[serde(default)]
    pub builds_on: Vec<String>,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Catalog {
    pub sections: Vec<SectionInfo>,
    #[serde(default)]
    pub courses: Vec<CourseDef>,
    #[serde(default)]
    pub paths: Vec<PathDef>,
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
    pub fn course(&self, id: &str) -> Option<&CourseDef> {
        self.courses.iter().find(|c| c.id == id)
    }
}

/// Parse the embedded catalog, check its invariants, fill in each
/// activity's default `built`, and join skills.json (checked against it).
pub fn load() -> Result<Catalog, String> {
    let mut catalog: Catalog =
        serde_json::from_str(CATALOG_JSON).map_err(|e| format!("activities.json: {e}"))?;
    validate(&catalog)?;
    fill_courses(&mut catalog);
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

/// Each course part gets its course id.
fn fill_courses(catalog: &mut Catalog) {
    for c in &catalog.courses {
        for a in &mut catalog.activities {
            if c.parts.contains(&a.id) {
                a.course = Some(c.id.clone());
            }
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
const MAX_SHORT_TITLE: usize = 80;
const MAX_KEEP_GOING: usize = 5;
const MAX_LINK_LABEL: usize = 60;
const MAX_LINK_TEXT: usize = 160;
const MAX_PAIRS: usize = 3;
const MAX_COURSE_TITLE: usize = 60;
const MAX_COURSE_BLURB: usize = 200;
const MAX_BY: usize = 120;
const MIN_PARTS: usize = 2;
const MAX_PARTS: usize = 30;
const MAX_NUMBER_FROM: u32 = 99;
const MIN_PATH_COURSES: usize = 2;
const MAX_PATH_COURSES: usize = 10;
const MAX_BUILDS_ON: usize = 3;
/// The address that makes a server answer on every network.
const ANY_HOST: &str = "0.0.0.0";

/// 1 to `max` characters, not only spaces.
fn length_ok(text: &str, max: usize) -> bool {
    !text.trim().is_empty() && text.chars().count() <= max
}

/// True when a command would make a server answer beyond this computer:
/// it names 0.0.0.0, or runs waitress-serve without --host=127.0.0.1.
fn binds_widely(command: &str) -> bool {
    command.contains(ANY_HOST)
        || (command.contains("waitress-serve") && !command.contains("--host=127.0.0.1"))
}

/// Why a `keep_going` list is unusable, if it is. `own` is the course the
/// links belong to (or the activity's course), which they must not name.
fn keep_going_problem(
    links: &[ContinueLink],
    own: Option<&str>,
    courses: &BTreeSet<&str>,
) -> Option<String> {
    if links.len() > MAX_KEEP_GOING {
        return Some(format!("keep_going has more than {MAX_KEEP_GOING} links"));
    }
    for l in links {
        if !length_ok(&l.label, MAX_LINK_LABEL) {
            return Some(format!(
                "keep_going label must be 1 to {MAX_LINK_LABEL} characters"
            ));
        }
        let e = format!("keep_going {:?}", l.label);
        if l.text
            .as_deref()
            .is_some_and(|t| t.chars().count() > MAX_LINK_TEXT)
        {
            return Some(format!(
                "{e} text is longer than {MAX_LINK_TEXT} characters"
            ));
        }
        match (l.url.as_deref(), l.course.as_deref()) {
            (Some(url), None) if !url.starts_with("https://") => {
                return Some(format!("{e} url must be https"))
            }
            (None, Some(c)) if Some(c) == own => {
                return Some(format!("{e} must not name its own course"))
            }
            (None, Some(c)) if !courses.contains(c) => {
                return Some(format!("{e} names unknown course {c:?}"))
            }
            (Some(_), None) | (None, Some(_)) => {}
            _ => return Some(format!("{e} needs exactly one of url and course")),
        }
    }
    None
}

/// Why a course is unusable, if it is: its own fields, and its parts in
/// one section and track, next to each other in catalog order, each after
/// the one before.
fn course_problem(c: &CourseDef, catalog: &Catalog, courses: &BTreeSet<&str>) -> Option<String> {
    if !length_ok(&c.title, MAX_COURSE_TITLE) {
        return Some(format!("title must be 1 to {MAX_COURSE_TITLE} characters"));
    }
    if !length_ok(&c.blurb, MAX_COURSE_BLURB) {
        return Some(format!("blurb must be 1 to {MAX_COURSE_BLURB} characters"));
    }
    if c.by.as_deref().is_some_and(|b| !length_ok(b, MAX_BY)) {
        return Some(format!("by must be 1 to {MAX_BY} characters"));
    }
    if c.source
        .as_ref()
        .is_some_and(|l| !l.url.starts_with("https://"))
    {
        return Some("source url must be https".into());
    }
    if !(1..=MAX_NUMBER_FROM).contains(&c.number_from) {
        return Some(format!("number_from must be 1 to {MAX_NUMBER_FROM}"));
    }
    if c.title_in_parts
        .as_deref()
        .is_some_and(|t| !length_ok(t, MAX_COURSE_TITLE))
    {
        return Some(format!(
            "title_in_parts must be 1 to {MAX_COURSE_TITLE} characters"
        ));
    }
    if let Some(problem) = keep_going_problem(&c.keep_going, Some(&c.id), courses) {
        return Some(problem);
    }
    if !(MIN_PARTS..=MAX_PARTS).contains(&c.parts.len()) {
        return Some(format!(
            "has {} parts, needs {MIN_PARTS} to {MAX_PARTS}",
            c.parts.len()
        ));
    }
    let mut prev: Option<(usize, &Activity)> = None;
    for id in &c.parts {
        let Some(pos) = catalog.activities.iter().position(|a| &a.id == id) else {
            return Some(format!("part {id:?} is not an activity"));
        };
        let a = &catalog.activities[pos];
        if a.section != c.section || a.track != c.track {
            return Some(format!("{id} is not in the course's section and track"));
        }
        match prev {
            None => {
                if a.after
                    .as_deref()
                    .is_some_and(|after| c.parts.iter().any(|p| p == after))
                {
                    return Some(format!(
                        "{id} is part 1, so its after must be outside the course"
                    ));
                }
            }
            Some((prev_pos, p)) => {
                if pos < prev_pos {
                    return Some(format!("{id} comes before {} in the catalog", p.id));
                }
                if pos != prev_pos + 1 {
                    return Some(format!(
                        "{} and {id} are not next to each other in the catalog",
                        p.id
                    ));
                }
                if a.after.as_deref() != Some(p.id.as_str()) {
                    return Some(format!("{id} must come after {}", p.id));
                }
                if a.unlock_points != 0 {
                    return Some(format!(
                        "{id} is not part 1, so its unlock_points must be 0"
                    ));
                }
            }
        }
        prev = Some((pos, a));
    }
    None
}

/// Why a path is unusable, if it is: its blurb, its courses (known, of its
/// section and track, in catalog order, filling the track) and `builds_on`.
/// Id rules shared with other paths are checked in `validate`.
fn path_problem(p: &PathDef, catalog: &Catalog) -> Option<String> {
    if !length_ok(&p.blurb, MAX_COURSE_BLURB) {
        return Some(format!("blurb must be 1 to {MAX_COURSE_BLURB} characters"));
    }
    if !(MIN_PATH_COURSES..=MAX_PATH_COURSES).contains(&p.courses.len()) {
        return Some(format!(
            "has {} courses, needs {MIN_PATH_COURSES} to {MAX_PATH_COURSES}",
            p.courses.len()
        ));
    }
    // Catalog position of each course's first part, in path order.
    let mut prev: Option<(usize, &str)> = None;
    for id in &p.courses {
        let Some(c) = catalog.course(id) else {
            return Some(format!("course {id:?} is not a course"));
        };
        if c.section != p.section || c.track != p.track {
            return Some(format!("{id} is not in the path's section and track"));
        }
        let pos = c
            .parts
            .first()
            .and_then(|first| catalog.activities.iter().position(|a| &a.id == first))
            .unwrap_or(usize::MAX);
        if let Some((prev_pos, prev_id)) = prev {
            if pos <= prev_pos {
                return Some(format!("{id} comes before {prev_id} in the catalog"));
            }
        }
        prev = Some((pos, id));
    }
    if let Some(a) = catalog.activities.iter().find(|a| {
        a.section == p.section
            && a.track == p.track
            && !p.courses.iter().any(|id| {
                catalog
                    .course(id)
                    .is_some_and(|c| c.parts.iter().any(|part| part == &a.id))
            })
    }) {
        return Some(format!(
            "{} is in the track but not in a course of the path",
            a.id
        ));
    }
    if p.builds_on.len() > MAX_BUILDS_ON {
        return Some(format!("builds_on has more than {MAX_BUILDS_ON} courses"));
    }
    let mut seen = BTreeSet::new();
    for id in &p.builds_on {
        if catalog.course(id).is_none() {
            return Some(format!("builds_on names unknown course {id:?}"));
        }
        if p.courses.contains(id) {
            return Some(format!("builds_on names {id}, which is in the path"));
        }
        if !seen.insert(id.as_str()) {
            return Some(format!("builds_on names {id} twice"));
        }
    }
    None
}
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
    let mut course_ids = BTreeSet::new();
    // Part id -> its course.
    let mut member: std::collections::BTreeMap<&str, &str> = Default::default();
    for c in &catalog.courses {
        if !crate::paths::is_id(&c.id) {
            return Err(format!("course {:?}: id is not a plain name", c.id));
        }
        if ids.contains(c.id.as_str()) {
            return Err(format!("course {}: id is also an activity id", c.id));
        }
        if !course_ids.insert(c.id.as_str()) {
            return Err(format!("duplicate course id {}", c.id));
        }
        for p in &c.parts {
            if let Some(other) = member.insert(p.as_str(), c.id.as_str()) {
                return Err(format!("course {}: {p} is already in course {other}", c.id));
            }
        }
    }
    for c in &catalog.courses {
        if let Some(problem) = course_problem(c, catalog, &course_ids) {
            return Err(format!("course {}: {problem}", c.id));
        }
    }
    let mut path_ids = BTreeSet::new();
    let mut path_tracks = BTreeSet::new();
    for p in &catalog.paths {
        if !crate::paths::is_id(&p.id) {
            return Err(format!("path {:?}: id is not a plain name", p.id));
        }
        if ids.contains(p.id.as_str()) || course_ids.contains(p.id.as_str()) {
            return Err(format!(
                "path {}: id is also an activity or course id",
                p.id
            ));
        }
        if !path_ids.insert(p.id.as_str()) {
            return Err(format!("path {}: id is used by another path", p.id));
        }
        if !path_tracks.insert((p.section.id(), p.track.as_str())) {
            return Err(format!(
                "path {}: another path already fills track {:?}",
                p.id, p.track
            ));
        }
        if let Some(problem) = path_problem(p, catalog) {
            return Err(format!("path {}: {problem}", p.id));
        }
    }
    for a in &catalog.activities {
        let course = member.get(a.id.as_str()).copied();
        match (course, a.short_title.as_deref()) {
            (Some(_), None) => return Err(format!("{}: a course part needs a short_title", a.id)),
            (None, Some(_)) => {
                return Err(format!("{}: short_title is only for course parts", a.id))
            }
            (Some(_), Some(t)) if !length_ok(t, MAX_SHORT_TITLE) => {
                return Err(format!(
                    "{}: short_title must be 1 to {MAX_SHORT_TITLE} characters",
                    a.id
                ))
            }
            _ => {}
        }
        if a.pairs_with.len() > MAX_PAIRS {
            return Err(format!(
                "{}: pairs_with has more than {MAX_PAIRS} activities",
                a.id
            ));
        }
        if let Some(p) = a
            .pairs_with
            .iter()
            .find(|p| **p == a.id || !ids.contains(p.as_str()))
        {
            return Err(format!(
                "{}: pairs_with {p:?} is not another activity",
                a.id
            ));
        }
        if let Some(problem) = keep_going_problem(&a.keep_going, course, &course_ids) {
            return Err(format!("{}: {problem}", a.id));
        }
        if a.project_dir
            .as_deref()
            .is_some_and(|d| !relative_path_ok(d))
        {
            return Err(format!("{}: project_dir is not a relative path", a.id));
        }
        if a.run_command.as_deref().is_some_and(binds_widely) {
            return Err(format!("{}: run_command must bind to 127.0.0.1", a.id));
        }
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
            // Homelab steps set up a home server, which answers on the
            // home network (and Pi-hole answers 0.0.0.0 for a blocked name).
            if a.section != Section::Homelab && step.text.contains(ANY_HOST) {
                return Err(format!("{}: step {n} text names {ANY_HOST}", a.id));
            }
            if step.command.as_deref().is_some_and(binds_widely) {
                return Err(format!("{}: step {n} command must bind to 127.0.0.1", a.id));
            }
            if let Some(c) = &step.check {
                if binds_widely(&c.argv.join(" ")) {
                    return Err(format!("{}: step {n} check must bind to 127.0.0.1", a.id));
                }
                if c.dir.as_deref().is_some_and(|d| !relative_path_ok(d)) {
                    return Err(format!(
                        "{}: step {n} check dir is not a relative path",
                        a.id
                    ));
                }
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
            short_title: None,
            project_dir: None,
            pairs_with: Vec::new(),
            keep_going: Vec::new(),
            course: None,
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
            dir: None,
        }
    }
    fn only(a: Activity) -> Catalog {
        Catalog {
            sections: Vec::new(),
            courses: Vec::new(),
            paths: Vec::new(),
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
                "lgb-2",
                "lgb-3",
                "lgb-4",
                "git-oh-my-git",
                "omg-2",
                "omg-3",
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
                "oss-maintainer-guides",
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
                "Git",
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
        // Chapters 1 and 3 name their binary: from chapter 4 on, the
        // playground also holds src/bin/chNN.rs.
        for id in ["rust-book", "rust-book-ch3"] {
            let a = catalog.get(id).unwrap();
            assert_eq!(a.run_command.as_deref(), Some("cargo run --bin playground"));
            for s in a.steps.iter().filter_map(|s| s.check.as_ref()) {
                assert_eq!(
                    s.argv,
                    ["cargo", "run", "--quiet", "--bin", "playground"],
                    "{id}"
                );
            }
        }
        // Chapter 21's checks ask the learner's running server for a page.
        let server = catalog.get("rust-book-ch21").unwrap();
        for n in [2, 3, 4] {
            let c = server.steps[n - 1].check.as_ref().unwrap();
            assert_eq!(c.argv[0], "curl", "step {n}");
            assert!(c
                .label
                .as_deref()
                .unwrap()
                .starts_with("Asks your running server for /"));
            assert!(c
                .hint
                .starts_with("Press Run first and leave the server running"));
        }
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
        let book = catalog.course("the-rust-book").unwrap();
        let ids: Vec<&str> = book.parts.iter().map(String::as_str).collect();
        let want: Vec<String> = ["rust-book", "rust-guessing-game", "rust-book-ch3"]
            .map(String::from)
            .into_iter()
            .chain((4..=21).map(|n| format!("rust-book-ch{n}")))
            .collect();
        assert_eq!(ids, want);
        let m = content::index()
            .iter()
            .find(|m| m.id == "rust-book")
            .unwrap();
        let at = |page: &str| toc_pos(m, page).unwrap();
        let pos = |id: &str| catalog.activities.iter().position(|a| a.id == id).unwrap();
        for (k, id) in ids.iter().enumerate() {
            let a = catalog.get(id).unwrap();
            let n = k + 1;
            if k > 0 {
                assert!(pos(ids[k - 1]) < pos(id), "{id}");
                assert_eq!(a.after.as_deref(), Some(ids[k - 1]), "{id}");
            } else {
                assert_eq!(a.after, None);
            }
            // Its short title is the chapter's title in the bundled contents.
            let chapter = m
                .toc
                .iter()
                .find(|e| e.number.as_deref() == Some(n.to_string().as_str()))
                .unwrap();
            assert_eq!(
                a.short_title.as_deref(),
                Some(chapter.title.as_str()),
                "{id}"
            );
            // Chapter 2 keeps its own folder; every other chapter continues
            // in chapter 1's.
            let folder = if n == 2 {
                "rust-guessing-game"
            } else {
                "rust-book"
            };
            assert_eq!(a.folder_name(), folder, "{id}");
        }
        // The reading ranges join up: every page from 1 to 21.3, none twice.
        let mut next = at("ch01-00-getting-started");
        for id in &ids {
            for r in &catalog.get(id).unwrap().reading {
                assert_eq!(at(&r.from), next, "{id} starts at {}", r.from);
                next = at(&r.to) + 1;
            }
        }
        assert_eq!(next, at("ch21-03-graceful-shutdown-and-cleanup") + 1);
        // Each step names the sections it reads: "1.3 Hello, Cargo!", or
        // on chapter 2, which has no numbered sections, the heading.
        let mut read_pages = Vec::new();
        for id in &ids {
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
        // Appendices A to E and G are each the read of an extra; F, the
        // list of translations, teaches nothing.
        let extra_pages: BTreeSet<String> = ids
            .iter()
            .flat_map(|id| catalog.get(id).unwrap().extras.iter())
            .filter_map(|x| x.read.as_deref().and_then(content::resolve))
            .map(|(_, page)| page)
            .collect();
        for page in [
            "appendix-01-keywords",
            "appendix-02-operators",
            "appendix-03-derivable-traits",
            "appendix-04-useful-development-tools",
            "appendix-05-editions",
            "appendix-07-nightly-rust",
        ] {
            assert!(extra_pages.contains(page), "no extra reads {page}");
        }
    }

    /// Rust Book checks whose strings are not in the bundled pages, each
    /// with what prints them.
    const OWN_OUTPUT: [(&str, usize); 8] = [
        // The rust-hello starter's own greeting.
        ("rust-book", 2),
        // The same starter, in chapter 2's folder.
        ("rust-guessing-game", 1),
        // The learner's own program: the first ten square numbers.
        ("rust-book-ch3", 4),
        // calculate_length's println!; the page has only its format string.
        ("rust-book-ch4", 3),
        // The learner's own median and mode of the list the step gives.
        ("rust-book-ch8", 4),
        // Guess::new(200) panics; the page has only the format string.
        ("rust-book-ch9", 5),
        // The generic largest with its bound; the page has only the println!.
        ("rust-book-ch10", 1),
        // hello(&m) with MyBox; the page has only the format string.
        ("rust-book-ch15", 2),
    ];

    #[test]
    fn rust_book_check_strings_come_from_the_book() {
        let catalog = load().unwrap();
        let book = catalog.course("the-rust-book").unwrap();
        let m = content::index()
            .iter()
            .find(|m| m.id == "rust-book")
            .unwrap();
        let chapter_of = |number: &str| number.split('.').next().unwrap().parse::<usize>().ok();
        let mut own_used = Vec::new();
        for (k, id) in book.parts.iter().enumerate() {
            let n = k + 1;
            // The pages of this chapter and every one before it.
            let text: String = m
                .toc
                .iter()
                .filter(|e| {
                    e.number
                        .as_deref()
                        .and_then(chapter_of)
                        .is_some_and(|c| c <= n)
                })
                .map(|e| content::page("rust-book", &e.page).unwrap())
                .collect();
            for (i, s) in catalog.get(id).unwrap().steps.iter().enumerate() {
                let Some(c) = &s.check else { continue };
                let e = &c.expect;
                let strings: Vec<&String> = e
                    .stdout_has
                    .iter()
                    .chain(&e.output_has)
                    .chain(&e.stdout_any)
                    .chain(e.stdout_lines.iter().flatten())
                    .collect();
                let missing: Vec<&&String> = strings
                    .iter()
                    .filter(|s| !text.contains(s.as_str()))
                    .collect();
                let own = OWN_OUTPUT.contains(&(id.as_str(), i + 1));
                if own {
                    assert!(!missing.is_empty(), "{id} step {}: not own output", i + 1);
                    own_used.push((id.as_str(), i + 1));
                } else {
                    assert!(missing.is_empty(), "{id} step {}: {missing:?}", i + 1);
                }
            }
        }
        assert_eq!(own_used, OWN_OUTPUT);
    }

    #[test]
    fn run_steps_that_create_have_skip_if_exists() {
        let catalog = load().unwrap();
        let mut seen = 0;
        for a in &catalog.activities {
            for s in &a.setup {
                if let SetupStep::Run {
                    argv,
                    skip_if_exists,
                    ..
                } = s
                {
                    if argv.iter().any(|x| x == "cargo") && argv.iter().any(|x| x == "new") {
                        let made = argv.iter().skip(2).find(|x| !x.starts_with('-'));
                        assert_eq!(skip_if_exists.as_ref(), made, "{}: {argv:?}", a.id);
                        seen += 1;
                    }
                }
            }
        }
        assert!(seen >= 8, "{seen}");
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
                a.title
                    .starts_with(&format!("Nand2Tetris, project {}:", i + 1)),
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
            courses: Vec::new(),
            paths: Vec::new(),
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
        // Course parts after the first may be shorter (3 steps).
        let later_part = |a: &Activity| {
            a.course
                .as_deref()
                .and_then(|c| catalog.course(c))
                .is_some_and(|c| c.parts[0] != a.id)
        };
        for a in &catalog.activities {
            let steps = if later_part(a) {
                MIN_STEPS..=MAX_STEPS
            } else {
                4..=MAX_STEPS
            };
            assert!(steps.contains(&a.steps.len()), "{} steps", a.id);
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
            courses: Vec::new(),
            paths: Vec::new(),
            skills: Vec::new(),
            activities: vec![sudo],
        };
        assert!(validate(&c).unwrap_err().contains("sudo"));

        let c = Catalog {
            sections: Vec::new(),
            courses: Vec::new(),
            paths: Vec::new(),
            skills: Vec::new(),
            activities: vec![activity("a", 10, 0), activity("a", 10, 0)],
        };
        assert!(validate(&c).unwrap_err().contains("duplicate"));

        let c = Catalog {
            sections: Vec::new(),
            courses: Vec::new(),
            paths: Vec::new(),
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
                "rust-book-ch4 1",
                "rust-book-ch5 1",
                "rust-book-ch6 1",
                "rust-book-ch7 1",
                "rust-book-ch8 1",
                "rust-book-ch9 1",
                "rust-book-ch10 1",
                "rust-book-ch11 1",
                "rust-book-ch12 1",
                "rust-book-ch13 1",
                "rust-book-ch14 1",
                "rust-book-ch14 4",
                "rust-book-ch15 1",
                "rust-book-ch16 1",
                "rust-book-ch17 1",
                "rust-book-ch17 5",
                "rust-book-ch18 1",
                "rust-book-ch19 1",
                "rust-book-ch20 1",
                "rust-book-ch21 1",
                "rbe-1 1",
                "rbe-1 2",
                "rbe-1 3",
                "rbe-1 6",
                "rbe-1 7",
                "rbe-2 1",
                "rbe-2 2",
                "rbe-2 3",
                "rbe-3 1",
                "rbe-3 2",
                "rbe-3 3",
                "rbe-3 4",
                "rbe-3 5",
                "rbe-3 6",
                "rbe-4 1",
                "rbe-4 3",
                "rbe-4 4",
                "rbe-4 5",
                "rbe-5 1",
                "rbe-5 2",
                "rbe-5 3",
                "rbe-5 4",
                "rbe-5 5",
                "rbe-5 6",
                "rbe-6 1",
                "rbe-6 2",
                "rbe-6 3",
                "rbe-6 4",
                "rbe-7 1",
                "rbe-7 2",
                "rbe-7 3",
                "rbe-7 4",
                "rbe-7 5",
                "rbe-7 6",
                "rust-wasm 2",
                "rust-wasm 3",
                "rust-wasm-4 5",
                "bandit 1",
                "bandit-2 1",
                "bandit-3 1",
                "bandit-4 1",
                "bandit-5 1",
                "bandit-6 1",
                "bandit-7 1",
                "oss-maintainer-guides 1",
                "oss-maintainer-guides 3"
            ]
        );
        assert_eq!(
            catalog.get("rust-book-ch3").unwrap().steps[2]
                .read_to
                .as_deref(),
            Some("ch03-05-control-flow")
        );
    }

    /// Rustlings v6.5.0's exercise folders (`rustlings-macros/info.toml`),
    /// with each quiz after the folder it follows.
    const RUSTLINGS_PART_1: [&str; 5] =
        ["00_intro", "01_variables", "02_functions", "03_if", "quiz1"];
    const RUSTLINGS_LATER: [&str; 22] = [
        "04_primitive_types",
        "05_vecs",
        "06_move_semantics",
        "07_structs",
        "08_enums",
        "09_strings",
        "10_modules",
        "11_hashmaps",
        "quiz2",
        "12_options",
        "13_error_handling",
        "14_generics",
        "15_traits",
        "quiz3",
        "16_lifetimes",
        "17_tests",
        "18_iterators",
        "19_smart_pointers",
        "20_threads",
        "21_macros",
        "22_clippy",
        "23_conversions",
    ];
    #[test]
    fn rustlings_covers_every_exercise_folder() {
        let catalog = load().unwrap();
        // Together the two lists are folders 00 to 23 in order, plus three quizzes.
        let numbered: Vec<String> = RUSTLINGS_PART_1
            .iter()
            .chain(RUSTLINGS_LATER.iter())
            .filter(|f| !f.starts_with("quiz"))
            .map(|f| f[..2].to_string())
            .collect();
        let want: Vec<String> = (0..=23).map(|n| format!("{n:02}")).collect();
        assert_eq!(numbered, want);
        let course = catalog.course("rustlings-exercises").unwrap();
        let ids: Vec<String> = std::iter::once("rustlings".to_string())
            .chain((2..=9).map(|n| format!("rustlings-{n}")))
            .collect();
        assert_eq!(course.parts, ids);
        // Part 1 keeps its six steps, which don't name its folders one by one.
        let first = catalog.get("rustlings").unwrap();
        assert_eq!(first.steps.len(), 6);
        let finished = &first.steps[5].text;
        assert!(finished.starts_with("Finished:") && finished.contains("quiz1"));
        assert!(first.extras.iter().all(|x| x.id != "primitive-types"));
        let all: Vec<&str> = RUSTLINGS_PART_1
            .iter()
            .chain(RUSTLINGS_LATER.iter())
            .copied()
            .collect();
        let mut named = Vec::new();
        let mut bins = Vec::new();
        for id in &course.parts {
            let a = catalog.get(id).unwrap();
            assert_eq!(a.folder_name(), "rustlings", "{id}");
            assert_eq!(a.project_dir.as_deref(), Some("rustlings"), "{id}");
            assert_eq!(a.run_command.as_deref(), Some("rustlings"), "{id}");
            assert!(
                a.steps.last().unwrap().text.starts_with("Finished:"),
                "{id}"
            );
            for s in &a.steps {
                if let Some(c) = &s.check {
                    assert_eq!(c.dir.as_deref(), Some("rustlings"), "{id}");
                    // Never rustlings run: it moves the watch mode's exercise.
                    assert_eq!(c.argv[0], "cargo", "{id}");
                }
            }
            if id == "rustlings" {
                continue;
            }
            assert!((MIN_STEPS..=MAX_STEPS).contains(&a.steps.len()), "{id}");
            let (finished, folders) = a.steps.split_last().unwrap();
            assert!(finished.check.is_none(), "{id}");
            for s in folders {
                let mut here: Vec<(usize, &str)> = all
                    .iter()
                    .filter_map(|f| s.text.find(f).map(|i| (i, *f)))
                    .collect();
                here.sort();
                named.extend(here.into_iter().map(|(_, f)| f));
                // Each folder step checks the last exercise it names.
                let c = s.check.as_ref().unwrap();
                let bin = c.argv.iter().position(|a| a == "--bin").unwrap() + 1;
                assert!(s.text.contains(&c.argv[bin]), "{id}: {:?}", c.argv);
                bins.push(c.argv[bin].as_str());
            }
        }
        assert_eq!(named, RUSTLINGS_LATER);
        // The last exercise of each step, by info.toml.
        assert_eq!(
            bins,
            [
                "primitive_types6",
                "vecs2",
                "move_semantics5",
                "structs3",
                "enums3",
                "strings4",
                "modules3",
                "quiz2",
                "options3",
                "errors6",
                "generics2",
                "quiz3",
                "lifetimes3",
                "tests3",
                "iterators5",
                "cow1",
                "threads3",
                "macros4",
                "clippy3",
                "as_ref_mut",
            ]
        );
    }
    #[test]
    fn rust_by_example_covers_every_chapter() {
        let catalog = load().unwrap();
        let course = catalog.course("rust-by-example").unwrap();
        let ids: Vec<String> = (1..=7).map(|n| format!("rbe-{n}")).collect();
        assert_eq!(course.parts, ids);
        assert_eq!(
            catalog.get("rbe-1").unwrap().after.as_deref(),
            Some("rust-book-ch6")
        );
        let m = content::index()
            .iter()
            .find(|m| m.id == "rust-by-example")
            .unwrap();
        let mut next = 0;
        for id in &course.parts {
            let a = catalog.get(id).unwrap();
            assert_eq!(a.folder_name(), "rust-by-example", "{id}");
            assert_eq!(a.template.as_deref(), Some(id.as_str()), "{id}");
            assert_eq!(a.open_file, Some(format!("src/bin/{id}.rs")), "{id}");
            assert_eq!(a.run_command, Some(format!("cargo run --bin {id}")), "{id}");
            assert_eq!(a.reading.len(), 1, "{id}");
            let r = &a.reading[0];
            assert_eq!(r.source, "rust-by-example", "{id}");
            assert_eq!(toc_pos(m, &r.from), Some(next), "{id} starts after a gap");
            let end = toc_pos(m, &r.to).unwrap();
            // Every chapter in the range is named "{number} {title}" in a step.
            for t in &m.toc[next..=end] {
                if let (0, Some(n)) = (t.depth, &t.number) {
                    let name = format!("{n} {}", t.title);
                    assert!(
                        a.steps.iter().any(|s| s.text.contains(&name)),
                        "{id} does not name {name}"
                    );
                }
            }
            next = end + 1;
        }
        assert_eq!(next, m.toc.len());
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
                ("react-ts-5", 3),
                ("rust-wasm-3", 2),
                ("rust-wasm-4", 1),
                ("rust-wasm-4", 3),
                ("rust-wasm-5", 6),
                ("repair-02-find", 1),
                ("repair-06-laptop", 5),
                ("bugs-nightly", 4),
                ("distro-vm", 3),
                ("distro-test-day", 1),
                ("oss-maintainer-guides", 2),
                ("oss-maintainer-guides", 4),
                ("oss-maintainer-guides", 5),
                ("oss-maintainer-guides", 6),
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
            courses: Vec::new(),
            paths: Vec::new(),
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
    /// The step counts of every activity at 03db785. Done marks are step
    /// positions, so these never change.
    const STEP_COUNTS: &str = include_str!("../../src/__tests__/fixtures/step-counts.json");

    #[test]
    fn existing_activities_keep_their_steps() {
        let catalog = load().unwrap();
        let counts: std::collections::BTreeMap<String, usize> =
            serde_json::from_str(STEP_COUNTS).unwrap();
        assert_eq!(counts.len(), 83);
        for (id, n) in &counts {
            let a = catalog
                .get(id)
                .unwrap_or_else(|| panic!("{id} is gone from the catalog"));
            assert_eq!(a.steps.len(), *n, "{id}");
        }
    }

    #[test]
    fn course_part_titles_follow_the_pattern() {
        let catalog = load().unwrap();
        let ids: Vec<&str> = catalog.courses.iter().map(|c| c.id.as_str()).collect();
        assert_eq!(
            ids,
            [
                "the-rust-book",
                "rustlings-exercises",
                "rust-by-example",
                "javascript-with-node",
                "dns-in-a-weekend",
                "web-security-academy",
                "flask",
                "react",
                "typescript",
                "node-api-postgres",
                "react-typescript",
                "rust-and-wasm",
                "scikit-learn",
                "full-stack-capstone",
                "advent-of-code",
                "overthewire-bandit",
                "picoctf-practice",
                "nand2tetris-part-1",
                "nand2tetris-part-2",
                "learn-git-branching",
                "oh-my-git",
                "git-by-hand",
                "contribute-to-tinyquery",
                "fedora-testing",
            ]
        );
        for c in &catalog.courses {
            let name = c.title_in_parts.as_deref().unwrap_or(&c.title);
            for (k, id) in c.parts.iter().enumerate() {
                let a = catalog.get(id).unwrap();
                let n = c.number_from as usize + k;
                let short = a.short_title.as_deref().unwrap();
                assert_eq!(
                    a.title,
                    format!("{name}, {} {n}: {short}", c.part_name.word()),
                    "{id}"
                );
                assert_eq!(a.course.as_deref(), Some(c.id.as_str()), "{id}");
            }
        }
        let parts: BTreeSet<&str> = catalog
            .courses
            .iter()
            .flat_map(|c| c.parts.iter().map(String::as_str))
            .collect();
        for a in &catalog.activities {
            assert_eq!(
                a.course.is_some(),
                parts.contains(a.id.as_str()),
                "{}",
                a.id
            );
        }
        // Retitled parts keep their old title on the Built shelf.
        let built = |id: &str| catalog.get(id).unwrap().built.clone().unwrap().title;
        assert_eq!(built("git-commits").as_deref(), Some("Commit by hand"));
        assert_eq!(
            built("distro-vm").as_deref(),
            Some("A Fedora VM on this Mac")
        );
        assert_eq!(built("n2t-01-logic").as_deref(), Some("Project 1 chips"));
        assert_eq!(
            built("git-learn-branching").as_deref(),
            Some("Learn Git Branching")
        );
        assert_eq!(
            built("git-oh-my-git").as_deref(),
            Some("Oh My Git! (a git card game)")
        );
    }

    #[test]
    fn bandit_covers_every_level() {
        let catalog = load().unwrap();
        let course = catalog.course("overthewire-bandit").unwrap();
        let want: Vec<String> = std::iter::once("bandit".to_string())
            .chain((2..=7).map(|n| format!("bandit-{n}")))
            .collect();
        assert_eq!(course.parts, want);
        let m = content::index().iter().find(|m| m.id == "bandit").unwrap();
        // The parts' reading ranges join up from the game's page to the
        // last level page, with no gap and no page read twice.
        let mut next = 0;
        for id in &course.parts {
            let a = catalog.get(id).unwrap();
            assert_eq!(a.reading.len(), 1, "{id}");
            let r = &a.reading[0];
            assert_eq!(r.source, "bandit", "{id}");
            let from = toc_pos(m, &r.from).unwrap();
            let to = toc_pos(m, &r.to).unwrap();
            assert_eq!(from, next, "{id} starts at {}", r.from);
            next = to + 1;
            // Each later part's run command logs in as the user its
            // first level page starts from.
            if id != "bandit" {
                assert!(
                    a.run_command.as_deref().unwrap().starts_with("ssh bandit"),
                    "{id}"
                );
                assert!(
                    a.steps.last().unwrap().text.starts_with("Finished:"),
                    "{id}"
                );
            }
        }
        assert_eq!(m.toc[next - 1].page, "bandit34");
        assert_eq!(next, m.toc.len());
    }

    /// The courses and open-ended singles that carry continuation links
    /// (plan D5).
    const KEEP_GOING_CARRIERS: [&str; 32] = [
        "the-rust-book",
        "rustlings-exercises",
        "rust-by-example",
        "javascript-with-node",
        "node-web-server",
        "python-http-by-hand",
        "python-chat-room",
        "web-security-academy",
        "mitmproxy-own-traffic",
        "python-tool-calling",
        "tauri-second-app",
        "flask",
        "react",
        "advent-of-code",
        "overthewire-bandit",
        "picoctf-practice",
        "pihole-by-hand",
        "wireguard-by-hand",
        "selfhost-by-hand",
        "network-segmentation",
        "attack-own-services",
        "nand2tetris-part-2",
        "geo-07-challenges",
        "repair-07-restart-party",
        "learn-git-branching",
        "gh-review",
        "typescript",
        "node-api-postgres",
        "react-typescript",
        "rust-and-wasm",
        "scikit-learn",
        "full-stack-capstone",
    ];

    #[test]
    fn full_stack_path_is_in_order() {
        let catalog = load().unwrap();
        let path = catalog.paths.iter().find(|p| p.id == "full-stack").unwrap();
        assert_eq!(path.section, Section::Coding);
        assert_eq!(path.track, "Full-stack path");
        assert_eq!(
            path.courses,
            [
                "typescript",
                "node-api-postgres",
                "react-typescript",
                "rust-and-wasm",
                "scikit-learn",
                "full-stack-capstone"
            ]
        );
        assert_eq!(
            path.builds_on,
            ["javascript-with-node", "react", "the-rust-book"]
        );
        // The track sits right after JavaScript on the Coding page.
        let mut tracks: Vec<&str> = Vec::new();
        for a in catalog
            .activities
            .iter()
            .filter(|a| a.section == Section::Coding)
        {
            if !tracks.contains(&a.track.as_str()) {
                tracks.push(&a.track);
            }
        }
        let js = tracks.iter().position(|t| *t == "JavaScript").unwrap();
        assert_eq!(tracks[js + 1], "Full-stack path", "{tracks:?}");
        let first = |course: &str| {
            catalog
                .get(&catalog.course(course).unwrap().parts[0])
                .unwrap()
        };
        assert_eq!(first("typescript").after.as_deref(), Some("js-guide-6"));
        assert_eq!(first("node-api-postgres").after.as_deref(), Some("ts-7"));
        assert_eq!(
            first("react-typescript").after.as_deref(),
            Some("node-api-6")
        );
        assert_eq!(
            first("rust-and-wasm").after.as_deref(),
            Some("rust-book-ch13")
        );
        assert_eq!(first("rust-and-wasm").unlock_points, 0);
        // scikit-learn needs only Python, so it is open from the start.
        assert_eq!(first("scikit-learn").after, None);
        assert_eq!(first("scikit-learn").unlock_points, 0);
        assert_eq!(
            first("full-stack-capstone").after.as_deref(),
            Some("rust-wasm-5")
        );
        assert_eq!(first("full-stack-capstone").unlock_points, 0);
        let links_to = |from: &str, to: &str| {
            catalog
                .course(from)
                .unwrap()
                .keep_going
                .iter()
                .any(|l| l.course.as_deref() == Some(to))
        };
        assert!(links_to("javascript-with-node", "typescript"));
        assert!(links_to("react", "react-typescript"));
        assert!(links_to("node-api-postgres", "react-typescript"));
        assert!(links_to("react-typescript", "rust-and-wasm"));
        assert!(links_to("rust-and-wasm", "full-stack-capstone"));
        assert!(links_to("scikit-learn", "full-stack-capstone"));
        // The last part of the path asks for a link to the finished app.
        let last = catalog.get("capstone-6").unwrap().built.clone().unwrap();
        assert_eq!(last.title.as_deref(), Some("Spending tracker"));
        assert_eq!(last.ask, Some(Ask::Link));
        let report = catalog.get("sklearn-7").unwrap().built.clone().unwrap();
        assert_eq!(report.kind, Some(BuiltKind::Report));
        assert!(report.capture.unwrap().output);
    }
    #[test]
    fn db_scripts_are_identical() {
        // The capstone uses the Node API course's database script unchanged;
        // only package.json's config.database names its databases.
        let db = |t: &str| {
            crate::setup::template_files(t)
                .unwrap()
                .into_iter()
                .find(|(p, _)| p == std::path::Path::new("scripts/db.sh"))
                .unwrap_or_else(|| panic!("{t} has no scripts/db.sh"))
                .1
        };
        assert_eq!(db("node-api-weather"), db("capstone-spending"));
        let config = |t: &str| {
            let (_, json) = crate::setup::template_files(t)
                .unwrap()
                .into_iter()
                .find(|(p, _)| p == std::path::Path::new("package.json"))
                .unwrap();
            let v: serde_json::Value = serde_json::from_slice(json).unwrap();
            v["config"]["database"].as_str().unwrap().to_string()
        };
        assert_eq!(config("node-api-weather"), "weather");
        assert_eq!(config("capstone-spending"), "spending");
    }
    #[test]
    fn rust_wasm_book_reading_covers_every_page() {
        let catalog = load().unwrap();
        let course = catalog.course("rust-and-wasm").unwrap();
        let m = content::index()
            .iter()
            .find(|m| m.id == "rust-wasm-book")
            .unwrap();
        let at = |page: &str| toc_pos(m, page).unwrap();
        // The parts' reading ranges join up from the first page to the
        // last, in book order, with no gap and no page read twice.
        let mut next = 0;
        for id in &course.parts {
            for r in &catalog.get(id).unwrap().reading {
                assert_eq!(r.source, "rust-wasm-book", "{id}");
                assert_eq!(at(&r.from), next, "{id} starts at {}", r.from);
                next = at(&r.to) + 1;
            }
        }
        assert_eq!(next, m.toc.len());
        // Every bundled page a step reads is inside its part's range.
        for id in &course.parts {
            let a = catalog.get(id).unwrap();
            for s in &a.steps {
                let Some((source, page)) = s.read.as_deref().and_then(content::resolve) else {
                    continue;
                };
                assert_eq!(source, "rust-wasm-book", "{id}");
                let p = at(&page);
                assert!(
                    a.reading.iter().any(|r| at(&r.from) <= p && p <= at(&r.to)),
                    "{id} reads {page} outside its range"
                );
            }
        }
    }
    #[test]
    fn node_templates_use_the_public_registry_and_loopback() {
        let catalog = load().unwrap();
        let npmrc = crate::setup::template_files("react-vite-skeleton")
            .unwrap()
            .into_iter()
            .find(|(p, _)| p == std::path::Path::new(".npmrc"))
            .unwrap()
            .1;
        let templates: BTreeSet<&str> = catalog
            .activities
            .iter()
            .filter_map(|a| a.template.as_deref())
            .collect();
        let mut node = 0;
        for t in templates {
            let files = crate::setup::template_files(t).unwrap();
            let has = |name: &str| files.iter().any(|(p, _)| p == std::path::Path::new(name));
            if has("package.json") {
                node += 1;
                let (_, rc) = files
                    .iter()
                    .find(|(p, _)| p == std::path::Path::new(".npmrc"))
                    .unwrap_or_else(|| panic!("{t} has a package.json and no .npmrc"));
                assert_eq!(*rc, npmrc, "{t}/.npmrc");
            }
            for (p, contents) in &files {
                let name = p.file_name().and_then(|n| n.to_str()).unwrap_or_default();
                assert!(
                    name != ".env" && !name.starts_with(".env."),
                    "{t} ships {}",
                    p.display()
                );
                let text = String::from_utf8_lossy(contents);
                for bad in [
                    ANY_HOST,
                    "listen_addresses = '*'",
                    "listen_addresses='*'",
                    "--auth=trust",
                    "--auth-local=trust",
                ] {
                    assert!(!text.contains(bad), "{t}/{} has {bad}", p.display());
                }
            }
        }
        assert!(node >= 4, "{node} node templates");
    }
    #[test]
    fn every_open_course_has_keep_going() {
        let catalog = load().unwrap();
        let courses: BTreeSet<&str> = catalog.courses.iter().map(|c| c.id.as_str()).collect();
        for id in KEEP_GOING_CARRIERS {
            let links = match catalog.course(id) {
                Some(c) => &c.keep_going,
                None => {
                    &catalog
                        .get(id)
                        .unwrap_or_else(|| panic!("no {id}"))
                        .keep_going
                }
            };
            assert!(!links.is_empty(), "{id} has no keep_going");
            for l in links {
                match (l.url.as_deref(), l.course.as_deref()) {
                    (Some(url), None) => assert!(url.starts_with("https://"), "{id}: {url}"),
                    (None, Some(c)) => assert!(courses.contains(c), "{id}: {c}"),
                    _ => panic!("{id}: {:?} needs exactly one of url and course", l.label),
                }
            }
        }
        // Everything else has none.
        for c in &catalog.courses {
            if !KEEP_GOING_CARRIERS.contains(&c.id.as_str()) {
                assert!(c.keep_going.is_empty(), "{}", c.id);
            }
        }
        for a in &catalog.activities {
            if !KEEP_GOING_CARRIERS.contains(&a.id.as_str()) {
                assert!(a.keep_going.is_empty(), "{}", a.id);
            }
        }
    }

    /// Course "k" with parts a, b and c of track "t", then the single "s".
    fn course_catalog() -> Catalog {
        let mut parts: Vec<Activity> = ["a", "b", "c"]
            .iter()
            .map(|id| activity(id, 10, 0))
            .collect();
        parts[1].after = Some("a".into());
        parts[2].after = Some("b".into());
        for p in &mut parts {
            p.short_title = Some(format!("Part {}", p.id));
        }
        parts.push(activity("s", 10, 0));
        Catalog {
            sections: Vec::new(),
            courses: vec![course_def("k", &["a", "b", "c"])],
            paths: Vec::new(),
            activities: parts,
            skills: Vec::new(),
        }
    }
    fn course_def(id: &str, parts: &[&str]) -> CourseDef {
        CourseDef {
            id: id.into(),
            section: Section::Coding,
            track: "t".into(),
            title: "A course".into(),
            blurb: "Three parts in order.".into(),
            part_name: PartName::Part,
            number_from: 1,
            title_in_parts: None,
            by: None,
            source: None,
            parts: parts.iter().map(|p| p.to_string()).collect(),
            keep_going: Vec::new(),
        }
    }
    fn link(label: &str, url: Option<&str>, course: Option<&str>) -> ContinueLink {
        ContinueLink {
            label: label.into(),
            url: url.map(String::from),
            course: course.map(String::from),
            text: None,
        }
    }
    /// The error for `course_catalog()` changed by `f`.
    fn course_err(f: impl FnOnce(&mut Catalog)) -> String {
        let mut c = course_catalog();
        f(&mut c);
        validate(&c).expect_err("should not validate")
    }
    fn act<'a>(c: &'a mut Catalog, id: &str) -> &'a mut Activity {
        c.activities.iter_mut().find(|a| a.id == id).unwrap()
    }
    fn assert_err(err: String, want: &str) {
        assert!(err.contains(want), "{err:?} does not contain {want:?}");
    }

    /// `course_catalog()` with the single moved out of track "t", a second
    /// course "m" (d, e) in "t", a course "x" in track "u", and a path over
    /// "k" and "m" that builds on "x".
    fn path_catalog() -> Catalog {
        let mut c = course_catalog();
        act(&mut c, "s").track = "u".into();
        let mut more: Vec<Activity> = ["d", "e", "x1", "x2"]
            .iter()
            .map(|id| activity(id, 10, 0))
            .collect();
        more[0].after = Some("c".into());
        more[1].after = Some("d".into());
        more[3].after = Some("x1".into());
        for a in &mut more {
            a.short_title = Some(format!("Part {}", a.id));
        }
        more[2].track = "u".into();
        more[3].track = "u".into();
        c.activities.extend(more);
        c.courses.push(course_def("m", &["d", "e"]));
        let mut x = course_def("x", &["x1", "x2"]);
        x.track = "u".into();
        c.courses.push(x);
        c.paths.push(PathDef {
            id: "p".into(),
            section: Section::Coding,
            track: "t".into(),
            blurb: "Two courses in order.".into(),
            courses: vec!["k".into(), "m".into()],
            builds_on: vec!["x".into()],
        });
        c
    }
    /// The error for `path_catalog()` changed by `f`.
    fn path_err(f: impl FnOnce(&mut Catalog)) -> String {
        let mut c = path_catalog();
        f(&mut c);
        validate(&c).expect_err("should not validate")
    }

    #[test]
    fn validate_rejects_bad_paths() {
        assert_eq!(validate(&path_catalog()), Ok(()));
        let strings = |ids: &[&str]| ids.iter().map(|s| s.to_string()).collect::<Vec<_>>();
        // Id: plain, not an activity or course id, unique.
        assert_err(
            path_err(|c| c.paths[0].id = "Not plain".into()),
            "path \"Not plain\": id is not a plain name",
        );
        assert_err(
            path_err(|c| c.paths[0].id = "a".into()),
            "path a: id is also an activity or course id",
        );
        assert_err(
            path_err(|c| c.paths[0].id = "k".into()),
            "path k: id is also an activity or course id",
        );
        assert_err(
            path_err(|c| {
                let mut other = c.paths[0].clone();
                other.track = "u".into();
                c.paths.push(other);
            }),
            "path p: id is used by another path",
        );
        // One path per section and track.
        assert_err(
            path_err(|c| {
                let mut other = c.paths[0].clone();
                other.id = "q".into();
                c.paths.push(other);
            }),
            "path q: another path already fills track \"t\"",
        );
        // Blurb 1 to 200 characters.
        assert_err(
            path_err(|c| c.paths[0].blurb = " ".into()),
            "path p: blurb must be 1 to 200 characters",
        );
        assert_err(
            path_err(|c| c.paths[0].blurb = "x".repeat(201)),
            "path p: blurb must be 1 to 200 characters",
        );
        // 2 to 10 courses.
        assert_err(
            path_err(|c| c.paths[0].courses = strings(&["k"])),
            "path p: has 1 courses, needs 2 to 10",
        );
        assert_err(
            path_err(|c| c.paths[0].courses = strings(&["k"; 11])),
            "path p: has 11 courses, needs 2 to 10",
        );
        // Each a known course of the path's section and track.
        assert_err(
            path_err(|c| c.paths[0].courses = strings(&["k", "nope"])),
            "path p: course \"nope\" is not a course",
        );
        assert_err(
            path_err(|c| c.paths[0].courses = strings(&["k", "m", "x"])),
            "path p: x is not in the path's section and track",
        );
        assert_err(
            path_err(|c| c.paths[0].section = Section::Puzzles),
            "path p: k is not in the path's section and track",
        );
        // In the catalog order of their first parts.
        assert_err(
            path_err(|c| c.paths[0].courses = strings(&["m", "k"])),
            "path p: k comes before m in the catalog",
        );
        assert_err(
            path_err(|c| c.paths[0].courses = strings(&["k", "m", "k"])),
            "path p: k comes before m in the catalog",
        );
        // The track holds no single and no course outside the path.
        assert_err(
            path_err(|c| act(c, "s").track = "t".into()),
            "path p: s is in the track but not in a course of the path",
        );
        assert_err(
            path_err(|c| c.paths[0].courses = strings(&["k", "k"])),
            "path p: k comes before k in the catalog",
        );
        assert_err(
            path_err(|c| {
                c.courses[2].track = "t".into();
                act(c, "x1").track = "t".into();
                act(c, "x2").track = "t".into();
            }),
            "path p: x1 is in the track but not in a course of the path",
        );
        // builds_on: at most 3 known courses outside the path, no repeats.
        assert_err(
            path_err(|c| c.paths[0].builds_on = strings(&["x"; 4])),
            "path p: builds_on has more than 3 courses",
        );
        assert_err(
            path_err(|c| c.paths[0].builds_on = strings(&["nope"])),
            "path p: builds_on names unknown course \"nope\"",
        );
        assert_err(
            path_err(|c| c.paths[0].builds_on = strings(&["k"])),
            "path p: builds_on names k, which is in the path",
        );
        assert_err(
            path_err(|c| c.paths[0].builds_on = strings(&["x", "x"])),
            "path p: builds_on names x twice",
        );
    }

    #[test]
    fn a_course_validates_and_load_fills_each_part() {
        let mut c = course_catalog();
        assert_eq!(validate(&c), Ok(()));
        fill_courses(&mut c);
        let course: Vec<Option<&str>> = c.activities.iter().map(|a| a.course.as_deref()).collect();
        assert_eq!(course, [Some("k"), Some("k"), Some("k"), None]);
        // Courses are optional in the JSON, and number_from defaults to 1.
        let parsed: Catalog = serde_json::from_str(r#"{"sections":[],"activities":[]}"#).unwrap();
        assert!(parsed.courses.is_empty());
        let def: CourseDef = serde_json::from_str(
            r#"{"id":"k","section":"coding","track":"t","title":"K","blurb":"B","part_name":"chapter","parts":[]}"#,
        )
        .unwrap();
        assert_eq!((def.number_from, def.part_name), (1, PartName::Chapter));
        assert!(serde_json::from_str::<PartName>(r#""year""#).is_err());
    }
    #[test]
    fn course_ids_are_plain_unique_and_not_activity_ids() {
        assert_err(
            course_err(|c| c.courses[0].id = "Bad Id".into()),
            "course \"Bad Id\": id is not a plain name",
        );
        assert_err(
            course_err(|c| c.courses[0].id = "s".into()),
            "course s: id is also an activity id",
        );
        assert_err(
            course_err(|c| c.courses.push(course_def("k", &["s"]))),
            "duplicate course id k",
        );
    }
    #[test]
    fn an_activity_is_in_one_course_only() {
        assert_err(
            course_err(|c| c.courses.push(course_def("k2", &["c", "s"]))),
            "course k2: c is already in course k",
        );
        assert_err(
            course_err(|c| c.courses[0].parts.push("a".into())),
            "course k: a is already in course k",
        );
        assert_err(
            course_err(|c| c.courses[0].parts.push("nope".into())),
            "course k: part \"nope\" is not an activity",
        );
    }
    #[test]
    fn course_parts_form_a_chain() {
        assert_err(
            course_err(|c| act(c, "c").after = Some("a".into())),
            "course k: c must come after b",
        );
        assert_err(
            course_err(|c| act(c, "c").after = None),
            "course k: c must come after b",
        );
        assert_err(
            course_err(|c| act(c, "a").after = Some("c".into())),
            "course k: a is part 1, so its after must be outside the course",
        );
        // Part 1 may come after an activity outside the course.
        let mut c = course_catalog();
        act(&mut c, "a").after = Some("s".into());
        assert_eq!(validate(&c), Ok(()));
    }
    #[test]
    fn course_parts_are_next_to_each_other_in_catalog_order() {
        assert_err(
            course_err(|c| c.activities.swap(0, 1)),
            "course k: b comes before a in the catalog",
        );
        assert_err(
            course_err(|c| {
                let s = c.activities.pop().unwrap();
                c.activities.insert(1, s);
            }),
            "course k: a and b are not next to each other in the catalog",
        );
    }
    #[test]
    fn course_parts_share_its_section_and_track() {
        assert_err(
            course_err(|c| act(c, "b").track = "u".into()),
            "course k: b is not in the course's section and track",
        );
        assert_err(
            course_err(|c| act(c, "c").section = Section::Puzzles),
            "course k: c is not in the course's section and track",
        );
    }
    #[test]
    fn later_parts_open_by_the_chain_only() {
        assert_err(
            course_err(|c| act(c, "b").unlock_points = 5),
            "course k: b is not part 1, so its unlock_points must be 0",
        );
        let mut c = course_catalog();
        act(&mut c, "a").unlock_points = 5;
        act(&mut c, "s").points = 5;
        assert_eq!(validate(&c), Ok(()));
    }
    #[test]
    fn course_fields_have_limits() {
        let cases = [
            (
                (|k: &mut CourseDef| k.title = " ".into()) as fn(&mut CourseDef),
                "title must be 1 to 60",
            ),
            (
                (|k: &mut CourseDef| k.title = "x".repeat(61)),
                "title must be 1 to 60",
            ),
            (
                (|k: &mut CourseDef| k.blurb = String::new()),
                "blurb must be 1 to 200",
            ),
            (
                (|k: &mut CourseDef| k.blurb = "x".repeat(201)),
                "blurb must be 1 to 200",
            ),
            (
                (|k: &mut CourseDef| k.by = Some("x".repeat(121))),
                "by must be 1 to 120",
            ),
            (
                (|k: &mut CourseDef| {
                    k.source = Some(Link {
                        label: "Book".into(),
                        url: "http://example.com/".into(),
                    })
                }),
                "source url must be https",
            ),
            (
                (|k: &mut CourseDef| k.number_from = 0),
                "number_from must be 1 to 99",
            ),
            (
                (|k: &mut CourseDef| k.number_from = 100),
                "number_from must be 1 to 99",
            ),
            (
                (|k: &mut CourseDef| k.title_in_parts = Some(String::new())),
                "title_in_parts must be 1 to 60",
            ),
            (
                (|k: &mut CourseDef| k.title_in_parts = Some("x".repeat(61))),
                "title_in_parts must be 1 to 60",
            ),
            (
                (|k: &mut CourseDef| k.parts.truncate(1)),
                "has 1 parts, needs 2 to 30",
            ),
        ];
        for (f, want) in cases {
            assert_err(
                course_err(|c| f(&mut c.courses[0])),
                &format!("course k: {want}"),
            );
        }
        let mut c = course_catalog();
        let k = &mut c.courses[0];
        k.number_from = 99;
        k.title_in_parts = Some("x".repeat(60));
        k.by = Some("x".repeat(120));
        k.source = Some(Link {
            label: "Book".into(),
            url: "https://example.com/".into(),
        });
        assert_eq!(validate(&c), Ok(()));
        // 31 parts is too many.
        let mut c = course_catalog();
        c.activities.truncate(1);
        for i in 1..31 {
            let mut p = activity(&format!("p{i}"), 10, 0);
            p.after = Some(c.activities[i - 1].id.clone());
            p.short_title = Some("A part".into());
            c.activities.push(p);
        }
        c.courses[0].parts = c.activities.iter().map(|a| a.id.clone()).collect();
        assert_err(
            validate(&c).unwrap_err(),
            "course k: has 31 parts, needs 2 to 30",
        );
        c.courses[0].parts.pop();
        c.activities.pop();
        assert_eq!(validate(&c), Ok(()));
    }
    #[test]
    fn short_titles_are_for_course_parts_only() {
        assert_err(
            course_err(|c| act(c, "b").short_title = None),
            "b: a course part needs a short_title",
        );
        assert_err(
            course_err(|c| act(c, "s").short_title = Some("Alone".into())),
            "s: short_title is only for course parts",
        );
        assert_err(
            course_err(|c| act(c, "c").short_title = Some("x".repeat(81))),
            "c: short_title must be 1 to 80 characters",
        );
        let mut c = course_catalog();
        act(&mut c, "c").short_title = Some("x".repeat(80));
        assert_eq!(validate(&c), Ok(()));
    }
    #[test]
    fn pairs_with_names_up_to_three_other_activities() {
        let pairs = |ids: &[&str]| {
            course_err(|c| act(c, "s").pairs_with = ids.iter().map(|i| i.to_string()).collect())
        };
        assert_err(pairs(&["s"]), "s: pairs_with \"s\" is not another activity");
        assert_err(
            pairs(&["nope"]),
            "s: pairs_with \"nope\" is not another activity",
        );
        assert_err(
            pairs(&["a", "b", "c", "a"]),
            "s: pairs_with has more than 3 activities",
        );
        let mut c = course_catalog();
        act(&mut c, "s").pairs_with = vec!["a".into(), "b".into(), "c".into()];
        assert_eq!(validate(&c), Ok(()));
    }
    #[test]
    fn keep_going_links_have_exactly_one_target() {
        let on_single = |links: Vec<ContinueLink>| course_err(|c| act(c, "s").keep_going = links);
        assert_err(
            on_single(vec![link("Both", Some("https://example.com/"), Some("k"))]),
            "s: keep_going \"Both\" needs exactly one of url and course",
        );
        assert_err(
            on_single(vec![link("Neither", None, None)]),
            "s: keep_going \"Neither\" needs exactly one of url and course",
        );
        assert_err(
            on_single(vec![link("Plain", Some("http://example.com/"), None)]),
            "s: keep_going \"Plain\" url must be https",
        );
        assert_err(
            on_single(vec![link("Gone", None, Some("nope"))]),
            "s: keep_going \"Gone\" names unknown course \"nope\"",
        );
        assert_err(
            on_single(vec![link(" ", Some("https://example.com/"), None)]),
            "s: keep_going label must be 1 to 60 characters",
        );
        let mut long = link("Long", Some("https://example.com/"), None);
        long.text = Some("x".repeat(161));
        assert_err(
            on_single(vec![long]),
            "s: keep_going \"Long\" text is longer than 160",
        );
        assert_err(
            on_single(vec![link("One", Some("https://example.com/"), None); 6]),
            "s: keep_going has more than 5 links",
        );
        // A course, or a part, never points at its own course.
        assert_err(
            course_err(|c| c.courses[0].keep_going = vec![link("Again", None, Some("k"))]),
            "course k: keep_going \"Again\" must not name its own course",
        );
        assert_err(
            course_err(|c| act(c, "c").keep_going = vec![link("Again", None, Some("k"))]),
            "c: keep_going \"Again\" must not name its own course",
        );
        let mut c = course_catalog();
        let mut text = link("Next", None, Some("k"));
        text.text = Some("x".repeat(160));
        act(&mut c, "s").keep_going = vec![text];
        c.courses[0].keep_going = vec![link("One", Some("https://example.com/"), None); 5];
        assert_eq!(validate(&c), Ok(()));
    }
    #[test]
    fn check_and_project_folders_are_relative_paths() {
        assert_err(
            course_err(|c| act(c, "s").project_dir = Some("../other".into())),
            "s: project_dir is not a relative path",
        );
        for dir in ["/etc", "a/../../b", ""] {
            assert_err(
                course_err(|c| {
                    let mut check = good_check();
                    check.dir = Some(dir.into());
                    act(c, "s").steps[1].check = Some(check);
                }),
                "s: step 2 check dir is not a relative path",
            );
        }
        let mut c = course_catalog();
        act(&mut c, "s").project_dir = Some("minigrep".into());
        let mut check = good_check();
        check.dir = Some("adder/src".into());
        act(&mut c, "s").steps[1].check = Some(check);
        assert_eq!(validate(&c), Ok(()));
    }
    #[test]
    fn servers_bind_to_this_computer_only() {
        assert_err(
            course_err(|c| act(c, "s").steps[0].text = "Open http://0.0.0.0:5001/.".into()),
            "s: step 1 text names 0.0.0.0",
        );
        assert_err(
            course_err(|c| {
                act(c, "s").steps[1].command = Some("python3 -m http.server --bind 0.0.0.0".into())
            }),
            "s: step 2 command must bind to 127.0.0.1",
        );
        assert_err(
            course_err(|c| {
                act(c, "s").run_command = Some("waitress-serve --port=8080 flaskr:app".into())
            }),
            "s: run_command must bind to 127.0.0.1",
        );
        assert_err(
            course_err(|c| {
                let mut check = good_check();
                check.argv = vec!["curl".into(), "http://0.0.0.0:8080/".into()];
                act(c, "s").steps[2].check = Some(check);
            }),
            "s: step 3 check must bind to 127.0.0.1",
        );
        let mut c = course_catalog();
        let s = act(&mut c, "s");
        s.run_command = Some("waitress-serve --host=127.0.0.1 --port=8080 flaskr:app".into());
        s.steps[1].command = Some("flask --app flaskr run --port 5001".into());
        assert_eq!(validate(&c), Ok(()));
        // A home server answers on the home network, and Pi-hole answers
        // 0.0.0.0 for a blocked name.
        act(&mut c, "s").section = Section::Homelab;
        act(&mut c, "s").steps[0].text = "dig now returns 0.0.0.0.".into();
        assert_eq!(validate(&c), Ok(()));
    }
}
