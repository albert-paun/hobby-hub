//! The embedded activity catalog: every activity in every section,
//! including the exact argv each setup step may run. The frontend only ever
//! sends an activity id, so it cannot inject commands.

use std::collections::BTreeSet;

use serde::{Deserialize, Serialize};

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
/// any, is the page (and `#anchor`) the step's Read button opens in the
/// Course pane. `check`, if any, gets a Check button.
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
    pub check: Option<StepCheck>,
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
    pub steps: Vec<GuideStep>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Catalog {
    pub sections: Vec<SectionInfo>,
    pub activities: Vec<Activity>,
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

/// Parse the embedded catalog and check its invariants.
pub fn load() -> Result<Catalog, String> {
    let catalog: Catalog =
        serde_json::from_str(CATALOG_JSON).map_err(|e| format!("activities.json: {e}"))?;
    validate(&catalog)?;
    Ok(catalog)
}

const MIN_STEPS: usize = 3;
const MAX_STEPS: usize = 8;
const MAX_STEP_CHARS: usize = 300;
/// True when every `<` in a step command opens a `<placeholder>` such as
/// `<your-server>`, which the Guide types without Enter so it can be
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
            if step.command.as_deref().is_some_and(mentions_sudo) {
                return Err(format!("{}: step {n} must never use sudo", a.id));
            }
            if let Some(problem) = step.check.as_ref().and_then(check_problem) {
                return Err(format!("{}: step {n} check {problem}", a.id));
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
            steps: (1..=3).map(|i| step(&format!("Step {i}"))).collect(),
        }
    }
    fn step(text: &str) -> GuideStep {
        GuideStep {
            text: text.into(),
            command: None,
            new_terminal: false,
            read: None,
            check: None,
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
        assert_eq!(checked("rust-book"), vec![1, 3, 4, 6]);
        assert_eq!(checked("rust-guessing-game"), vec![1, 5, 7]);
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
        let squares = catalog.get("rust-book").unwrap().steps[5]
            .check
            .clone()
            .unwrap();
        let want: Vec<String> = (1..=10).map(|n: u32| (n * n).to_string()).collect();
        assert_eq!(squares.expect.stdout_lines, Some(want));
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
            activities: vec![sudo],
        };
        assert!(validate(&c).unwrap_err().contains("sudo"));

        let c = Catalog {
            sections: Vec::new(),
            activities: vec![activity("a", 10, 0), activity("a", 10, 0)],
        };
        assert!(validate(&c).unwrap_err().contains("duplicate"));

        let c = Catalog {
            sections: Vec::new(),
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
        // The Guide types these without Enter (guide.ts hasPlaceholder).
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
}
