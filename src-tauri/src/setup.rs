//! One-click activity setup. Every command comes from the embedded catalog
//! (argv, no shell), runs with the login-shell PATH, and streams its output.
//! Order: missing tools are installed, then the starter files are copied
//! (never over existing files), then project-local steps run in the
//! activity folder. The first failure stops setup and reports its stderr,
//! which is where work-network blocks show up.
use std::collections::VecDeque;
use std::fs;
use std::io::{BufRead, BufReader, Read};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use include_dir::{include_dir, Dir, DirEntry};
use serde::Serialize;

use crate::catalog::{Activity, SetupStep};
use crate::paths::Workspace;
use crate::procs::{self, Ended};

pub static TEMPLATES: Dir<'_> = include_dir!("$CARGO_MANIFEST_DIR/templates");

const CHECK_TIMEOUT: Duration = Duration::from_secs(20);
const TAIL_LINES: usize = 20;

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct PlannedStep {
    /// `require_tool`, `scaffold` or `run`.
    pub kind: String,
    pub tool: Option<String>,
    pub description: String,
    /// The command that decides whether a tool is present.
    pub check: Vec<String>,
    /// What will run: the install command for a missing tool, the project
    /// command for `run`, empty for `scaffold`.
    pub argv: Vec<String>,
    /// Missing tool, files to create, or a step that is not skipped.
    pub needed: bool,
    /// The install note for a tool with no install command, or what a `run`
    /// step does in plain words.
    pub note: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct SetupPlan {
    pub activity_id: String,
    pub folder: String,
    pub steps: Vec<PlannedStep>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum SetupEvent {
    Step { description: String },
    Log { line: String },
    Failed { step: String, stderr_tail: String },
    Done { folder: String },
}

/// Setup children that are still running, so app exit can kill them
/// (each with its whole process group).
pub type ChildRegistry = crate::procs::Children;

pub fn template(id: &str) -> Option<&'static Dir<'static>> {
    TEMPLATES.get_dir(id)
}

/// Every file of a template as (path relative to the template, contents).
pub fn template_files(id: &str) -> Result<Vec<(PathBuf, &'static [u8])>, String> {
    fn walk(dir: &'static Dir<'static>, base: &Path, out: &mut Vec<(PathBuf, &'static [u8])>) {
        for entry in dir.entries() {
            match entry {
                DirEntry::Dir(d) => walk(d, base, out),
                DirEntry::File(f) => {
                    let rel = f.path().strip_prefix(base).unwrap_or(f.path());
                    out.push((rel.to_path_buf(), f.contents()));
                }
            }
        }
    }
    let dir = template(id).ok_or_else(|| format!("missing starter template {id:?}"))?;
    let mut out = Vec::new();
    walk(dir, dir.path(), &mut out);
    out.sort_by(|a, b| a.0.cmp(&b.0));
    Ok(out)
}

/// Copy the template into `folder`, skipping files that already exist.
/// Returns the files it created.
pub fn scaffold(template_id: &str, folder: &Path) -> Result<Vec<PathBuf>, String> {
    let mut created = Vec::new();
    for (rel, contents) in template_files(template_id)? {
        let dest = folder.join(&rel);
        if fs::symlink_metadata(&dest).is_ok() {
            continue;
        }
        if let Some(parent) = dest.parent() {
            fs::create_dir_all(parent).map_err(|e| format!("{}: {e}", parent.display()))?;
        }
        fs::write(&dest, contents).map_err(|e| format!("{}: {e}", dest.display()))?;
        created.push(rel);
    }
    Ok(created)
}

fn refuse_sudo(argv: &[String]) -> Result<(), String> {
    let program = argv.first().ok_or("empty command")?;
    if Path::new(program).file_name().and_then(|n| n.to_str()) == Some("sudo") {
        return Err("setup never runs sudo".into());
    }
    Ok(())
}

/// Relative programs with a slash (`.venv/bin/pip`) are relative to `cwd`.
fn command(argv: &[String], cwd: Option<&Path>, path: &str) -> Result<Command, String> {
    refuse_sudo(argv)?;
    let program = Path::new(&argv[0]);
    let program = match cwd {
        Some(cwd) if program.is_relative() && program.components().count() > 1 => cwd.join(program),
        _ => program.to_path_buf(),
    };
    let mut cmd = Command::new(program);
    cmd.args(&argv[1..]).env("PATH", path).stdin(Stdio::null());
    if let Some(cwd) = cwd {
        cmd.current_dir(cwd);
    }
    Ok(cmd)
}

/// True when the check command exits 0 within the timeout.
pub fn tool_present(check: &[String], path: &str) -> bool {
    let Ok(mut cmd) = command(check, None, path) else {
        return false;
    };
    let Ok(mut child) = cmd.stdout(Stdio::null()).stderr(Stdio::null()).spawn() else {
        return false;
    };
    let started = Instant::now();
    loop {
        match child.try_wait() {
            Ok(Some(status)) => return status.success(),
            Ok(None) if started.elapsed() < CHECK_TIMEOUT => {
                std::thread::sleep(Duration::from_millis(25))
            }
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                return false;
            }
        }
    }
}

fn display(argv: &[String]) -> String {
    argv.join(" ")
}

/// What setup would do, without changing anything.
pub fn plan(activity: &Activity, ws: &Workspace, path: &str) -> Result<SetupPlan, String> {
    let folder = ws.activity_dir(activity.folder_name())?;
    let mut steps = Vec::new();
    for step in &activity.setup {
        steps.push(match step {
            SetupStep::RequireTool {
                tool,
                check,
                install,
                install_note,
            } => PlannedStep {
                kind: "require_tool".into(),
                tool: Some(tool.clone()),
                description: tool.clone(),
                check: check.clone(),
                argv: install.clone().unwrap_or_default(),
                needed: !tool_present(check, path),
                note: install_note.clone(),
            },
            SetupStep::Scaffold => {
                let template_id = activity
                    .template
                    .as_deref()
                    .ok_or_else(|| format!("{} has no starter template", activity.id))?;
                let missing = template_files(template_id)?
                    .iter()
                    .filter(|(rel, _)| fs::symlink_metadata(folder.join(rel)).is_err())
                    .count();
                PlannedStep {
                    kind: "scaffold".into(),
                    tool: None,
                    description: format!("starter files ({template_id})"),
                    check: Vec::new(),
                    argv: Vec::new(),
                    needed: missing > 0,
                    note: None,
                }
            }
            SetupStep::Run {
                label,
                argv,
                skip_if_exists,
            } => PlannedStep {
                kind: "run".into(),
                tool: None,
                description: display(argv),
                check: Vec::new(),
                argv: argv.clone(),
                needed: !skip_if_exists
                    .as_ref()
                    .is_some_and(|p| folder.join(p).exists()),
                // What the command does, in plain words.
                note: Some(label.clone()),
            },
        });
    }
    Ok(SetupPlan {
        activity_id: activity.id.clone(),
        folder: folder.to_string_lossy().into_owned(),
        steps,
    })
}

fn push_tail(tail: &Mutex<VecDeque<String>>, line: &str) {
    if let Ok(mut t) = tail.lock() {
        if t.len() == TAIL_LINES {
            t.pop_front();
        }
        t.push_back(line.to_string());
    }
}

fn tail_text(tail: &Mutex<VecDeque<String>>) -> String {
    tail.lock()
        .map(|t| t.iter().cloned().collect::<Vec<_>>().join("\n"))
        .unwrap_or_default()
}

/// Run one command, streaming stdout and stderr line by line. On failure the
/// error is the stderr tail (or the stdout tail when stderr was empty).
fn run_streamed(
    argv: &[String],
    cwd: &Path,
    path: &str,
    children: &ChildRegistry,
    on_event: &(dyn Fn(SetupEvent) + Sync),
) -> Result<(), String> {
    let mut cmd = command(argv, Some(cwd), path)?;
    let mut child = procs::own_group(&mut cmd)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("could not start {}: {e}", argv[0]))?;
    let stdout = child.stdout.take();
    let stderr = child.stderr.take();
    let id = children.insert(None, child)?;
    let out_tail = Mutex::new(VecDeque::new());
    let err_tail = Mutex::new(VecDeque::new());
    let pump = |stream: Option<Box<dyn Read + Send>>, tail: &Mutex<VecDeque<String>>| {
        if let Some(stream) = stream {
            for line in BufReader::new(stream).lines().map_while(Result::ok) {
                push_tail(tail, &line);
                on_event(SetupEvent::Log { line });
            }
        }
    };
    let status = std::thread::scope(|s| {
        let out = s.spawn(|| pump(stdout.map(|s| Box::new(s) as _), &out_tail));
        let err = s.spawn(|| pump(stderr.map(|s| Box::new(s) as _), &err_tail));
        let ended = children.wait(&id, None);
        let _ = out.join();
        let _ = err.join();
        match ended? {
            Ended::Exited(status) => Ok(status),
            Ended::Stopped | Ended::TimedOut => Err("stopped".to_string()),
        }
    })?;
    if status.success() {
        return Ok(());
    }
    let mut tail = tail_text(&err_tail);
    if tail.trim().is_empty() {
        tail = tail_text(&out_tail);
    }
    if tail.trim().is_empty() {
        tail = format!("exited with {status}");
    }
    Err(tail)
}

/// Set the activity up. Returns the folder on success; on failure a
/// `Failed` event has been sent and the error names the step. With
/// `allow_install` false a missing tool fails with its note and nothing is
/// installed.
pub fn run(
    activity: &Activity,
    ws: &Workspace,
    path: &str,
    children: &ChildRegistry,
    on_event: &(dyn Fn(SetupEvent) + Sync),
    allow_install: bool,
) -> Result<PathBuf, String> {
    let folder = ws.activity_dir(activity.folder_name())?;
    let fail = |step: String, stderr_tail: String| {
        on_event(SetupEvent::Failed {
            step: step.clone(),
            stderr_tail: stderr_tail.clone(),
        });
        Err(format!("{step}: {stderr_tail}"))
    };

    for step in &activity.setup {
        if let SetupStep::RequireTool {
            tool,
            check,
            install,
            install_note,
        } = step
        {
            if tool_present(check, path) {
                on_event(SetupEvent::Log {
                    line: format!("{tool} is already installed"),
                });
                continue;
            }
            let Some(install) = install.as_ref().filter(|_| allow_install) else {
                let note = install_note
                    .clone()
                    .unwrap_or_else(|| format!("{tool} is not installed"));
                return fail(format!("{tool} is missing"), note);
            };
            let description = format!("install {tool}: {}", display(install));
            on_event(SetupEvent::Step {
                description: description.clone(),
            });
            let home = dirs::home_dir().unwrap_or_else(|| PathBuf::from("/"));
            if let Err(tail) = run_streamed(install, &home, path, children, on_event) {
                return fail(description, tail);
            }
        }
    }

    if let Err(e) = fs::create_dir_all(&folder) {
        return fail("create folder".into(), format!("{}: {e}", folder.display()));
    }

    for step in &activity.setup {
        if let SetupStep::Scaffold = step {
            let Some(template_id) = activity.template.as_deref() else {
                return fail("starter files".into(), "no starter template".into());
            };
            on_event(SetupEvent::Step {
                description: format!("starter files ({template_id})"),
            });
            match scaffold(template_id, &folder) {
                Ok(created) => {
                    for rel in created {
                        on_event(SetupEvent::Log {
                            line: format!("created {}", rel.display()),
                        });
                    }
                }
                Err(e) => return fail("starter files".into(), e),
            }
        }
    }

    for step in &activity.setup {
        if let SetupStep::Run {
            argv,
            skip_if_exists,
            ..
        } = step
        {
            let description = display(argv);
            if let Some(marker) = skip_if_exists {
                if folder.join(marker).exists() {
                    on_event(SetupEvent::Log {
                        line: format!("{marker} exists, skipping {description}"),
                    });
                    continue;
                }
            }
            on_event(SetupEvent::Step {
                description: description.clone(),
            });
            if let Err(tail) = run_streamed(argv, &folder, path, children, on_event) {
                return fail(description, tail);
            }
        }
    }

    on_event(SetupEvent::Done {
        folder: folder.to_string_lossy().into_owned(),
    });
    Ok(folder)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::catalog::{self, Section};
    use std::sync::Arc;

    fn base_path() -> String {
        std::env::var("PATH").unwrap()
    }

    fn activity(setup: Vec<SetupStep>, template: Option<&str>) -> Activity {
        Activity {
            id: "test-activity".into(),
            section: Section::Coding,
            track: "t".into(),
            title: "Test".into(),
            blurb: String::new(),
            links: Vec::new(),
            points: 10,
            unlock_points: 0,
            after: None,
            folder: None,
            template: template.map(String::from),
            setup,
            level: catalog::Level::Beginner,
            time: "1 evening".into(),
            run_command: None,
            open_file: None,
            project_panel: false,
            reading: Vec::new(),
            steps: Vec::new(),
            built: None,
            extras: Vec::new(),
            short_title: None,
            project_dir: None,
            pairs_with: Vec::new(),
            keep_going: Vec::new(),
            course: None,
        }
    }

    fn sv(args: &[&str]) -> Vec<String> {
        args.iter().map(|s| s.to_string()).collect()
    }

    fn collect() -> (Arc<Mutex<Vec<SetupEvent>>>, impl Fn(SetupEvent) + Sync) {
        let events = Arc::new(Mutex::new(Vec::new()));
        let sink = events.clone();
        (events, move |e| sink.lock().unwrap().push(e))
    }

    #[test]
    fn every_referenced_template_exists_and_is_not_empty() {
        let catalog = catalog::load().unwrap();
        for a in &catalog.activities {
            let scaffolds = a.setup.iter().any(|s| matches!(s, SetupStep::Scaffold));
            if let Some(t) = &a.template {
                let files = template_files(t).unwrap_or_else(|e| panic!("{}: {e}", a.id));
                assert!(!files.is_empty(), "{t} is empty");
                assert!(
                    files.iter().any(|(p, _)| p == Path::new("README.md")),
                    "{t} has no README"
                );
            }
            assert!(
                !scaffolds || a.template.is_some(),
                "{} scaffolds nothing",
                a.id
            );
        }
    }

    #[test]
    fn templates_sharing_a_folder_agree_on_shared_files() {
        // Scaffold never overwrites, so two templates set up in one folder
        // must not hold different versions of the same file.
        let catalog = catalog::load().unwrap();
        let mut seen: std::collections::BTreeMap<(String, PathBuf), (String, Vec<u8>)> =
            Default::default();
        for a in &catalog.activities {
            let Some(t) = &a.template else { continue };
            for (rel, contents) in template_files(t).unwrap() {
                let key = (a.folder_name().to_string(), rel.clone());
                match seen.get(&key) {
                    Some((other, prev)) => assert!(
                        prev.as_slice() == contents,
                        "{} in folder {} differs between {other} and {t}",
                        rel.display(),
                        a.folder_name()
                    ),
                    None => {
                        seen.insert(key, (t.clone(), contents.to_vec()));
                    }
                }
            }
        }
    }
    #[test]
    fn open_file_exists_in_its_template() {
        let catalog = catalog::load().unwrap();
        for a in &catalog.activities {
            if let (Some(t), Some(open)) = (&a.template, &a.open_file) {
                let files = template_files(t).unwrap();
                assert!(
                    files.iter().any(|(p, _)| p == Path::new(open)),
                    "{}: {open} is not in {t}",
                    a.id
                );
            }
        }
    }

    #[test]
    fn templates_include_dotfiles_and_hello_output() {
        let files = template_files("node-hello").unwrap();
        assert!(files.iter().any(|(p, _)| p == Path::new(".npmrc")));
        let main = template_files("rust-hello").unwrap();
        let (_, src) = main
            .iter()
            .find(|(p, _)| p == Path::new("src/main.rs"))
            .unwrap();
        assert!(std::str::from_utf8(src)
            .unwrap()
            .contains("Hello from Hobby Hub!"));
    }

    #[test]
    fn scaffold_never_overwrites_existing_files() {
        let dir = tempfile::tempdir().unwrap();
        let created = scaffold("rust-hello", dir.path()).unwrap();
        assert!(created.contains(&PathBuf::from("src/main.rs")));
        fs::write(dir.path().join("src/main.rs"), "// mine").unwrap();
        fs::remove_file(dir.path().join("README.md")).unwrap();
        let created = scaffold("rust-hello", dir.path()).unwrap();
        assert_eq!(created, vec![PathBuf::from("README.md")]);
        assert_eq!(
            fs::read_to_string(dir.path().join("src/main.rs")).unwrap(),
            "// mine"
        );
    }

    #[test]
    fn sudo_is_refused() {
        assert!(refuse_sudo(&sv(&["sudo", "ls"])).is_err());
        assert!(refuse_sudo(&sv(&["/usr/bin/sudo", "ls"])).is_err());
        assert!(refuse_sudo(&sv(&["ls", "sudo"])).is_ok());
        let dir = tempfile::tempdir().unwrap();
        let ws = Workspace::new(dir.path());
        let a = activity(
            vec![SetupStep::Run {
                label: "Test step".into(),
                argv: sv(&["sudo", "true"]),
                skip_if_exists: None,
            }],
            None,
        );
        let (events, sink) = collect();
        let err = run(
            &a,
            &ws,
            &base_path(),
            &ChildRegistry::default(),
            &sink,
            true,
        )
        .unwrap_err();
        assert!(err.contains("sudo"), "{err}");
        assert!(matches!(
            events.lock().unwrap().last(),
            Some(SetupEvent::Failed { .. })
        ));
    }

    #[test]
    fn plan_marks_missing_tools_and_pending_steps() {
        let dir = tempfile::tempdir().unwrap();
        let ws = Workspace::new(dir.path());
        let a = activity(
            vec![
                SetupStep::RequireTool {
                    tool: "nope".into(),
                    check: sv(&["hobby-hub-no-such-tool", "--version"]),
                    install: Some(sv(&["brew", "install", "nope"])),
                    install_note: None,
                },
                SetupStep::RequireTool {
                    tool: "sh".into(),
                    check: sv(&["sh", "-c", "exit 0"]),
                    install: None,
                    install_note: None,
                },
                SetupStep::Scaffold,
                SetupStep::Run {
                    label: "Test step".into(),
                    argv: sv(&["touch", "marker"]),
                    skip_if_exists: Some("marker".into()),
                },
            ],
            Some("notes"),
        );
        let p = plan(&a, &ws, &base_path()).unwrap();
        assert_eq!(
            p.folder,
            dir.path()
                .join("activities/test-activity")
                .to_string_lossy()
        );
        let needed: Vec<bool> = p.steps.iter().map(|s| s.needed).collect();
        assert_eq!(needed, vec![true, false, true, true]);
        assert_eq!(p.steps[0].argv, sv(&["brew", "install", "nope"]));
        // Planning changes nothing.
        assert!(!dir.path().join("activities").exists());

        // After setup (skipping the missing tool) nothing is pending.
        let mut a = a;
        a.setup.remove(0);
        let (events, sink) = collect();
        run(
            &a,
            &ws,
            &base_path(),
            &ChildRegistry::default(),
            &sink,
            true,
        )
        .unwrap();
        assert!(matches!(
            events.lock().unwrap().last(),
            Some(SetupEvent::Done { .. })
        ));
        let p = plan(&a, &ws, &base_path()).unwrap();
        assert!(p.steps.iter().all(|s| !s.needed), "{:?}", p.steps);
    }

    #[test]
    fn missing_tool_without_install_fails_with_its_note() {
        let dir = tempfile::tempdir().unwrap();
        let ws = Workspace::new(dir.path());
        let a = activity(
            vec![SetupStep::RequireTool {
                tool: "nope".into(),
                check: sv(&["hobby-hub-no-such-tool"]),
                install: None,
                install_note: Some("Install nope from nope.dev".into()),
            }],
            None,
        );
        let (events, sink) = collect();
        assert!(run(
            &a,
            &ws,
            &base_path(),
            &ChildRegistry::default(),
            &sink,
            true
        )
        .is_err());
        assert_eq!(
            events.lock().unwrap().last(),
            Some(&SetupEvent::Failed {
                step: "nope is missing".into(),
                stderr_tail: "Install nope from nope.dev".into()
            })
        );
    }

    #[test]
    fn without_install_a_missing_tool_fails_and_installs_nothing() {
        let dir = tempfile::tempdir().unwrap();
        let ws = Workspace::new(dir.path());
        let marker = dir.path().join("installed");
        let a = activity(
            vec![
                SetupStep::RequireTool {
                    tool: "nope".into(),
                    check: sv(&["hobby-hub-no-such-tool"]),
                    install: Some(sv(&["touch", &marker.to_string_lossy()])),
                    install_note: Some("Install nope from nope.dev".into()),
                },
                SetupStep::Scaffold,
            ],
            Some("notes"),
        );
        let (events, sink) = collect();
        let children = ChildRegistry::default();
        let err = run(&a, &ws, &base_path(), &children, &sink, false).unwrap_err();
        assert_eq!(err, "nope is missing: Install nope from nope.dev");
        assert!(!marker.exists());
        assert!(!dir.path().join("activities").exists());
        let events = events.lock().unwrap();
        assert!(!events.iter().any(|e| matches!(e, SetupEvent::Step { .. })));
        // With install allowed, the same setup runs it.
        let (_, sink) = collect();
        run(&a, &ws, &base_path(), &children, &sink, true).unwrap();
        assert!(marker.exists());
    }
    #[test]
    fn run_streams_output_and_stops_at_first_failure() {
        let dir = tempfile::tempdir().unwrap();
        let ws = Workspace::new(dir.path());
        let a = activity(
            vec![
                SetupStep::Run {
                    label: "Test step".into(),
                    argv: sv(&["sh", "-c", "echo one; echo two"]),
                    skip_if_exists: None,
                },
                SetupStep::Run {
                    label: "Test step".into(),
                    argv: sv(&["sh", "-c", "echo bad >&2; exit 3"]),
                    skip_if_exists: None,
                },
                SetupStep::Run {
                    label: "Test step".into(),
                    argv: sv(&["touch", "never"]),
                    skip_if_exists: None,
                },
            ],
            None,
        );
        let (events, sink) = collect();
        let children = ChildRegistry::default();
        assert!(run(&a, &ws, &base_path(), &children, &sink, true).is_err());
        let events = events.lock().unwrap();
        assert!(events.contains(&SetupEvent::Log { line: "one".into() }));
        assert!(events.contains(&SetupEvent::Log { line: "two".into() }));
        assert_eq!(
            events.last(),
            Some(&SetupEvent::Failed {
                step: "sh -c echo bad >&2; exit 3".into(),
                stderr_tail: "bad".into()
            })
        );
        assert!(!dir.path().join("activities/test-activity/never").exists());
        assert_eq!(children.running(), 0);
    }

    #[test]
    fn kill_all_stops_running_children() {
        let children = ChildRegistry::default();
        let dir = tempfile::tempdir().unwrap();
        let killer = children.clone();
        let t = std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(300));
            killer.kill_all();
        });
        let started = Instant::now();
        let r = run_streamed(
            &sv(&["sleep", "30"]),
            dir.path(),
            &base_path(),
            &children,
            &|_| {},
        );
        t.join().unwrap();
        assert!(r.is_err());
        assert!(started.elapsed() < Duration::from_secs(10));
    }
}
