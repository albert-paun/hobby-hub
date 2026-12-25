//! Tauri commands and the shared app state. The `apply_*` functions hold the
//! rules so they can be tested without a running app.

use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use serde::Serialize;
use tauri::ipc::Channel;
use tauri::State;

use crate::aicheck::{self, Feedback};
use crate::books::{self, Book, GradedReader, Library, Suggestion};
use crate::catalog::{Activity, Catalog, ExtraKind, SetupStep, StepCheck};
use crate::checks::{self, CheckResult};
use crate::claude::{self, AiEvent, ClaudeEnv, ClaudeStatus};
use crate::course::{self, CourseView};
use crate::fs_cmds::{self, DirItem};
use crate::journal::{self, BuiltEntry, Event, ExtraState, Journal};
use crate::keychain::{self, KeychainStore, SecretStore};
use crate::learning::{self, ActivityPatch, ActivityState, Learning, Legacy, PagePatch, PageState};
use crate::paths::Workspace;
use crate::procs::{self, Children};
use crate::progress::{self, Progress};
use crate::pty::{PtyEvent, PtyManager};
use crate::settings::{self, ClaudeMode, Settings};
use crate::setup::{self, ChildRegistry, SetupEvent, SetupPlan};
use crate::understand::{self, Mode, Target, TargetInput, Targets};
use crate::update::{UpdateStatus, Updater};
use crate::{clock, content, env_path, maintainer, migrate, writing};

/// The first course activity; its setup makes the course folder.
const COURSE_START: &str = "course-01-fork";

pub struct AppState {
    pub catalog: Catalog,
    pub library: Library,
    pub progress_path: PathBuf,
    pub progress: Mutex<Progress>,
    pub settings_path: PathBuf,
    pub settings: Mutex<Settings>,
    pub learning_path: PathBuf,
    /// Reading positions and step marks (learning.json).
    pub learning: Mutex<Learning>,
    /// False when learning.json could not be read: it is then never written.
    pub learning_writable: bool,
    pub journal_path: PathBuf,
    /// Sessions, Built entries, extras, goals and skill floors (journal.json).
    pub journal: Mutex<Journal>,
    /// False when journal.json could not be read: it is then never written.
    pub journal_writable: bool,
    /// Set once a hook's journal write failed, so it is logged once.
    pub journal_error_reported: AtomicBool,
    /// The first failed hook write of this session, for the frontend.
    pub journal_error: Mutex<Option<String>>,
    /// Where an Anthropic API key is kept (the Keychain; memory in tests).
    pub secrets: Arc<dyn SecretStore>,
    pub workspace: Workspace,
    pub ptys: PtyManager,
    pub setup_children: ChildRegistry,
    /// Claude runs and Understand git commands, by run id.
    pub runs: Children,
    pub targets: Targets,
    /// Held around every read or write of the course's project.json.
    pub course_lock: Arc<Mutex<()>>,
}

#[derive(Debug, Clone, Serialize)]
pub struct ProgressView {
    pub progress: Progress,
    pub points: u32,
    pub unlocked: Vec<String>,
}

/// journal.json as the frontend reads it, with whether it is saved.
#[derive(Debug, Clone, Serialize)]
pub struct JournalView {
    #[serde(flatten)]
    pub journal: Journal,
    /// False when journal.json could not be read this session.
    pub writable: bool,
    /// The first failed save of this session, if any.
    pub save_error: Option<String>,
}

/// `path` with a leading `home` folder written as `~`; any other path as it is.
pub fn display_path_in(path: &str, home: &Path) -> String {
    match Path::new(path).strip_prefix(home) {
        Ok(rest) if rest.as_os_str().is_empty() => "~".into(),
        Ok(rest) => format!("~/{}", rest.display()),
        Err(_) => path.to_string(),
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct BooksView {
    pub books: Vec<Book>,
    pub graded_readers: Vec<GradedReader>,
}

#[derive(Debug, Clone, Serialize)]
pub struct WritingListItem {
    pub name: String,
    pub title: String,
    pub words: usize,
    pub finished: bool,
}

pub fn progress_view(p: &Progress, catalog: &Catalog, library: &Library) -> ProgressView {
    let points = progress::points(p, catalog, library);
    ProgressView {
        progress: p.clone(),
        points,
        unlocked: catalog
            .activities
            .iter()
            .filter(|a| progress::is_unlocked(a, points, &p.completed))
            .map(|a| a.id.clone())
            .collect(),
    }
}

/// Marking done needs a known, unlocked activity. Undoing is always allowed.
pub fn apply_activity_done(
    p: &mut Progress,
    catalog: &Catalog,
    library: &Library,
    id: &str,
    done: bool,
) -> Result<(), String> {
    let activity = catalog
        .get(id)
        .ok_or_else(|| format!("unknown activity {id:?}"))?;
    if done {
        let points = progress::points(p, catalog, library);
        if let Some(reason) = progress::lock_reason(activity, catalog, points, &p.completed) {
            return Err(reason);
        }
        p.completed.insert(id.to_string());
    } else {
        p.completed.remove(id);
    }
    Ok(())
}

pub fn apply_book_finished(
    p: &mut Progress,
    library: &Library,
    id: &str,
    finished: bool,
) -> Result<(), String> {
    let known = library.has_book(id) || p.added_books.iter().any(|b| b.id == id);
    if !known {
        return Err(format!("unknown book {id:?}"));
    }
    if let Some(b) = library.books.iter().find(|b| b.id == id && b.already_read) {
        return Err(format!("{} is already marked as read", b.title));
    }
    if finished {
        p.finished_books.insert(id.to_string());
    } else {
        p.finished_books.remove(id);
    }
    Ok(())
}

pub fn apply_current_graded(
    p: &mut Progress,
    library: &Library,
    id: Option<String>,
) -> Result<(), String> {
    if let Some(id) = &id {
        if !library.has_graded(id) {
            return Err(format!("unknown graded reader {id:?}"));
        }
    }
    p.current_graded = id;
    Ok(())
}

impl AppState {
    /// Loads progress and settings; a corrupt file is moved aside instead
    /// of overwritten.
    pub fn new(
        catalog: Catalog,
        library: Library,
        progress_path: PathBuf,
        settings_path: PathBuf,
        learning_path: PathBuf,
        journal_path: PathBuf,
        workspace_root: PathBuf,
    ) -> Self {
        let mut progress = match progress::load(&progress_path) {
            Ok(p) => p,
            Err(e) => {
                let mut backup = progress_path.as_os_str().to_owned();
                backup.push(".corrupt");
                eprintln!("hobby-hub: could not read progress ({e}); moved it aside");
                let _ = std::fs::rename(&progress_path, PathBuf::from(backup));
                Progress::default()
            }
        };
        let mut loaded = learning::load(&learning_path);
        let workspace = Workspace::new(workspace_root);
        let journal_loaded = journal::load(&journal_path);
        let mut journal = journal_loaded.journal;
        // Moves saved data to this catalog's activities; skipped when a file
        // could not be read, so nothing is migrated halfway.
        if loaded.writable && journal_loaded.writable {
            let l = &mut loaded.learning;
            let moved_learning = migrate::learning(l, &progress, &catalog);
            let moved_progress = migrate::progress(&mut progress, l, &catalog);
            let moved_journal = if journal_loaded.fresh {
                journal.version = migrate::BOOK_ORDER;
                false
            } else {
                migrate::journal(&mut journal, &progress, l, &catalog, clock::now_ms())
            };
            // In this order: each move reads only what the others keep.
            let mut saved = Vec::new();
            if moved_learning {
                saved.push(learning::save(&learning_path, l));
            }
            if moved_journal {
                saved.push(journal::save(&journal_path, &journal));
            }
            if moved_progress {
                saved.push(progress::save(&progress_path, &progress));
            }
            for e in saved.into_iter().filter_map(Result::err) {
                eprintln!("hobby-hub: moved data not saved: {e}");
            }
        }
        if journal_loaded.fresh {
            journal::backfill(
                &mut journal,
                &progress,
                &catalog,
                &workspace,
                clock::now_ms(),
            );
            if let Err(e) = journal::save(&journal_path, &journal) {
                eprintln!("hobby-hub: session history not saved: {e}");
            }
        }
        AppState {
            catalog,
            library,
            progress_path,
            progress: Mutex::new(progress),
            settings: Mutex::new(settings::load_or_move_aside(&settings_path)),
            settings_path,
            learning_path,
            learning: Mutex::new(loaded.learning),
            learning_writable: loaded.writable,
            journal_path,
            journal: Mutex::new(journal),
            journal_writable: journal_loaded.writable,
            journal_error_reported: AtomicBool::new(false),
            journal_error: Mutex::new(None),
            secrets: Arc::new(KeychainStore::default()),
            workspace,
            ptys: PtyManager::default(),
            setup_children: ChildRegistry::default(),
            runs: Children::default(),
            targets: Targets::default(),
            course_lock: Arc::default(),
        }
    }

    /// Applies `f` to a copy of the learning data, saves it, then swaps it
    /// in, so a failed save changes nothing.
    pub fn update_learning<T>(
        &self,
        f: impl FnOnce(&mut Learning) -> Result<T, String>,
    ) -> Result<T, String> {
        if !self.learning_writable {
            return Err(learning::NOT_WRITABLE.into());
        }
        let mut l = self.learning.lock().map_err(|e| e.to_string())?;
        let mut next = l.clone();
        let out = f(&mut next)?;
        if next != *l {
            learning::save(&self.learning_path, &next)?;
            *l = next;
        }
        Ok(out)
    }

    /// Applies `f` to a copy of the journal, saves it, then swaps it in, so
    /// a failed save changes nothing. Holds only the journal lock.
    pub fn update_journal<T>(
        &self,
        f: impl FnOnce(&mut Journal) -> Result<T, String>,
    ) -> Result<T, String> {
        if !self.journal_writable {
            return Err(journal::NOT_WRITABLE.into());
        }
        let mut j = self.journal.lock().map_err(|e| e.to_string())?;
        let mut next = j.clone();
        let out = f(&mut next)?;
        if next != *j {
            journal::save(&self.journal_path, &next)?;
            *j = next;
        }
        Ok(out)
    }

    /// A recording hook: called after the command's own lock is released.
    /// A failure is logged once and kept for the frontend; it never fails
    /// the command that recorded it.
    pub fn journal_hook(&self, f: impl FnOnce(&mut Journal)) {
        if !self.journal_writable {
            return;
        }
        if let Err(e) = self.update_journal(|j| {
            f(j);
            Ok(())
        }) {
            if !self.journal_error_reported.swap(true, Ordering::SeqCst) {
                eprintln!("hobby-hub: session history not saved: {e}");
                if let Ok(mut slot) = self.journal_error.lock() {
                    *slot = Some(e);
                }
            }
        }
    }

    pub fn journal_view(&self) -> Result<JournalView, String> {
        Ok(JournalView {
            journal: self.journal.lock().map_err(|e| e.to_string())?.clone(),
            writable: self.journal_writable,
            save_error: self
                .journal_error
                .lock()
                .map_err(|e| e.to_string())?
                .clone(),
        })
    }

    /// The home folder the app started with: the workspace root's parent.
    pub fn home(&self) -> &Path {
        self.workspace.root.parent().unwrap_or(&self.workspace.root)
    }

    /// The folder of a set-up activity, or None (the capture then leaves
    /// out what it would have read).
    fn built_folder(&self, activity: &Activity) -> Option<PathBuf> {
        let p = self.progress.lock().ok()?;
        journal::activity_folder(&p, &self.workspace, activity)
    }

    /// Records an activity that was just finished, with its Built entry.
    fn record_finished(&self, id: &str) {
        let Some(activity) = self.catalog.get(id) else {
            return;
        };
        let folder = self.built_folder(activity);
        let spec = activity.built.clone().unwrap_or_default();
        let now = clock::now_ms();
        // Preparation (shelf: false) is recorded as finished with no entry.
        let shelf = spec.on_shelf();
        self.journal_hook(|j| {
            if shelf {
                let output = j.outputs.get(id).map(|o| o.text.clone());
                let captured = journal::capture_built(
                    &spec.capture.clone().unwrap_or_default(),
                    folder.as_deref(),
                    output.as_deref(),
                );
                journal::upsert_built(j, journal::entry_for(id, &spec, Some(id), captured, now));
            }
            journal::record(
                j,
                Event::Finished {
                    activity: id.into(),
                },
                now,
            );
            if shelf {
                journal::record(j, Event::Built { key: id.into() }, now);
            }
        });
    }

    /// Marks an activity done or not; a newly finished one is recorded.
    pub fn set_activity_done(&self, id: &str, done: bool) -> Result<ProgressView, String> {
        let mut newly = false;
        let view = self.update(|p, c, l| {
            let was = p.completed.contains(id);
            apply_activity_done(p, c, l, id, done)?;
            newly = done && !was;
            Ok(())
        })?;
        if newly {
            self.record_finished(id);
        }
        Ok(view)
    }

    /// Merges a reading position; a page that became read is recorded.
    pub fn learning_set_page(&self, key: &str, patch: PagePatch) -> Result<PageState, String> {
        let mut became_read = false;
        let page = self.update_learning(|l| {
            let was = l.pages.get(key).is_some_and(|p| p.read);
            let page = learning::set_page(l, key, patch, learning::now_ms(), content::index())?;
            became_read = page.read && !was;
            Ok(page)
        })?;
        if became_read {
            let now = clock::now_ms();
            self.journal_hook(|j| journal::record(j, Event::Page { key: key.into() }, now));
        }
        Ok(page)
    }

    /// Merges step marks; steps marked done or undone are recorded.
    pub fn learning_set_activity(
        &self,
        id: &str,
        patch: ActivityPatch,
    ) -> Result<ActivityState, String> {
        let catalog = &self.catalog;
        let mut before = BTreeSet::new();
        let state = self.update_learning(|l| {
            before = l
                .activities
                .get(id)
                .map(|a| a.done_steps.clone())
                .unwrap_or_default();
            learning::set_activity(l, catalog, id, patch, learning::now_ms())
        })?;
        let added = state.done_steps.difference(&before).count() as i32;
        let removed = before.difference(&state.done_steps).count() as i32;
        if added > 0 || removed > 0 {
            let now = clock::now_ms();
            self.journal_hook(|j| {
                for n in [added, -removed] {
                    journal::record(
                        j,
                        Event::Step {
                            activity: id.into(),
                            added: n,
                        },
                        now,
                    );
                }
            });
        }
        Ok(state)
    }

    /// A passing check: counted, its output kept for the activity's Built
    /// entry, and a step with its own `built` gets an entry now.
    pub fn record_check(&self, activity_id: &str, step: usize, result: &CheckResult) {
        if !result.passed {
            return;
        }
        let Some(activity) = self.catalog.get(activity_id) else {
            return;
        };
        let step_built = step
            .checked_sub(1)
            .and_then(|i| activity.steps.get(i))
            .and_then(|s| s.built.clone());
        let folder = step_built
            .as_ref()
            .and_then(|_| self.built_folder(activity));
        let now = clock::now_ms();
        self.journal_hook(|j| {
            journal::record(j, Event::Check, now);
            if let Some(text) = journal::clip_output(&result.output) {
                j.outputs.insert(
                    activity_id.into(),
                    journal::CapturedOutput {
                        step: step as u32,
                        text,
                        at: now,
                        ..Default::default()
                    },
                );
            }
            if let Some(spec) = step_built {
                let key = format!("{activity_id}#{step}");
                let captured = journal::capture_built(
                    &spec.capture.clone().unwrap_or_default(),
                    folder.as_deref(),
                    Some(&result.output),
                );
                journal::upsert_built(
                    j,
                    journal::entry_for(&key, &spec, Some(activity_id), captured, now),
                );
                journal::record(j, Event::Built { key }, now);
            }
        });
    }

    pub fn settings(&self) -> Result<Settings, String> {
        Ok(self.settings.lock().map_err(|e| e.to_string())?.clone())
    }

    /// Validate, save, then swap in. The Claude status is checked again
    /// next time, since the program or mode may have changed.
    pub fn save_settings(&self, next: Settings) -> Result<Settings, String> {
        next.validate()?;
        let mut s = self.settings.lock().map_err(|e| e.to_string())?;
        settings::save(&self.settings_path, &next)?;
        *s = next;
        claude::reset_status_cache();
        Ok(s.clone())
    }

    /// How to start Claude for this user. The Keychain is read only in API
    /// key mode.
    pub fn claude_env(&self) -> Result<ClaudeEnv, String> {
        let s = self.settings()?;
        let api_key = match s.claude.mode {
            ClaudeMode::ApiKey => self.secrets.get()?,
            ClaudeMode::ClaudeCode => None,
        };
        Ok(ClaudeEnv::new(
            env_path::resolved_path(),
            s.claude.program.as_deref(),
            s.claude.mode,
            api_key,
            &s.local.sign_in_hint,
        ))
    }

    /// The user's read-only MCP tools for Understand; a hand-edited name
    /// that breaks the rules is left out.
    pub fn understand_mcp_tools(&self) -> Result<Vec<String>, String> {
        Ok(self
            .settings()?
            .local
            .understand_mcp_tools
            .into_iter()
            .filter(|t| settings::mcp_tool_problem(t).is_none())
            .collect())
    }

    /// Store a key and switch to API key mode. The key is never returned.
    pub fn set_api_key(&self, key: &str) -> Result<Settings, String> {
        let key = key.trim();
        if let Some(why) = keychain::api_key_problem(key) {
            return Err(why.to_string());
        }
        self.secrets.set(key)?;
        let mut next = self.settings()?;
        next.claude.mode = ClaudeMode::ApiKey;
        self.save_settings(next)
    }

    /// Delete the key and go back to the user's own Claude Code sign-in.
    pub fn clear_api_key(&self) -> Result<Settings, String> {
        self.secrets.delete()?;
        let mut next = self.settings()?;
        next.claude.mode = ClaudeMode::ClaudeCode;
        self.save_settings(next)
    }

    /// The "About the learner" text for AI prompts.
    pub fn learner(&self) -> Result<String, String> {
        Ok(settings::learner_profile(&self.settings()?.profile))
    }

    pub fn writing_dir(&self) -> PathBuf {
        self.workspace.writing_dir()
    }

    /// A known activity that is unlocked right now.
    pub fn unlocked_activity(&self, id: &str) -> Result<Activity, String> {
        let activity = self
            .catalog
            .get(id)
            .ok_or_else(|| format!("unknown activity {id:?}"))?;
        let view = self.view()?;
        if !view.unlocked.iter().any(|u| u == id) {
            return Err(progress::lock_reason(
                activity,
                &self.catalog,
                view.points,
                &view.progress.completed,
            )
            .unwrap_or_else(|| format!("{} is locked", activity.title)));
        }
        Ok(activity.clone())
    }

    /// The workspace root, created on first use.
    pub fn ensure_workspace(&self) -> Result<&Workspace, String> {
        std::fs::create_dir_all(&self.workspace.root)
            .map_err(|e| format!("{}: {e}", self.workspace.root.display()))?;
        Ok(&self.workspace)
    }

    /// The contribution course folder, once its first activity is set up.
    pub fn course_dir(&self) -> Result<PathBuf, String> {
        let set_up = self
            .progress
            .lock()
            .map_err(|e| e.to_string())?
            .setup_done
            .contains_key(COURSE_START);
        let dir = self.workspace.activity_dir(course::FOLDER)?;
        if !set_up || !dir.is_dir() {
            return Err("Set up Fork tinyquery and run its tests first.".into());
        }
        Ok(dir)
    }

    /// The folder of a set-up activity.
    pub fn activity_folder(&self, activity: &Activity) -> Result<PathBuf, String> {
        let set_up = self
            .progress
            .lock()
            .map_err(|e| e.to_string())?
            .setup_done
            .contains_key(&activity.id);
        let dir = self.workspace.activity_dir(activity.folder_name())?;
        if !set_up || !dir.is_dir() {
            return Err("Set this activity up first.".into());
        }
        Ok(dir)
    }

    /// Whether `activity` may be set up quietly, without the dialog: a
    /// course part other than part 1, unlocked; the part before it is set
    /// up in the same folder, and that folder exists (computed from the
    /// workspace, never read from the stored path); and its setup only
    /// checks tools and copies starter files. The error names the rule.
    pub fn check_quiet_setup(&self, activity: &Activity) -> Result<(), String> {
        let course = activity
            .course
            .as_deref()
            .and_then(|c| self.catalog.course(c))
            .ok_or_else(|| format!("Quiet setup: {} is not a course part.", activity.title))?;
        if course.parts.first() == Some(&activity.id) {
            return Err(format!(
                "Quiet setup: {} is the first part of {}.",
                activity.title, course.title
            ));
        }
        if !self.view()?.unlocked.contains(&activity.id) {
            return Err(format!("Quiet setup: {} is locked.", activity.title));
        }
        let prev = activity
            .after
            .as_deref()
            .and_then(|id| self.catalog.get(id))
            .ok_or_else(|| format!("Quiet setup: {} has no part before it.", activity.title))?;
        let prev_set_up = self
            .progress
            .lock()
            .map_err(|e| e.to_string())?
            .setup_done
            .contains_key(&prev.id);
        if !prev_set_up {
            return Err(format!("Quiet setup: {} is not set up.", prev.title));
        }
        if prev.folder_name() != activity.folder_name() {
            return Err(format!(
                "Quiet setup: {} is set up in a different folder.",
                prev.title
            ));
        }
        let dir = self.workspace.activity_dir(activity.folder_name())?;
        if !dir.is_dir() {
            return Err(format!(
                "Quiet setup: the folder {} is missing.",
                activity.folder_name()
            ));
        }
        if activity
            .setup
            .iter()
            .any(|s| matches!(s, SetupStep::Run { .. }))
        {
            return Err(format!(
                "Quiet setup: setting up {} runs commands.",
                activity.title
            ));
        }
        Ok(())
    }
    /// An unlocked, set-up activity, its folder and step `step`'s check
    /// (1-based), from the embedded catalog.
    pub fn step_check(
        &self,
        activity_id: &str,
        step: usize,
    ) -> Result<(Activity, PathBuf, StepCheck), String> {
        let activity = self.unlocked_activity(activity_id)?;
        let check = step
            .checked_sub(1)
            .and_then(|i| activity.steps.get(i))
            .and_then(|s| s.check.clone())
            .ok_or_else(|| format!("{} step {step} has no check", activity.title))?;
        let folder = self.activity_folder(&activity)?;
        Ok((activity, folder, check))
    }

    pub fn kill_children(&self) {
        self.ptys.kill_all();
        self.setup_children.kill_all();
        self.runs.kill_all();
    }

    pub fn view(&self) -> Result<ProgressView, String> {
        let p = self.progress.lock().map_err(|e| e.to_string())?;
        Ok(progress_view(&p, &self.catalog, &self.library))
    }

    /// Apply a change to a copy, save it, then swap it in.
    pub fn update(
        &self,
        f: impl FnOnce(&mut Progress, &Catalog, &Library) -> Result<(), String>,
    ) -> Result<ProgressView, String> {
        let mut p = self.progress.lock().map_err(|e| e.to_string())?;
        let mut next = p.clone();
        f(&mut next, &self.catalog, &self.library)?;
        progress::save(&self.progress_path, &next)?;
        *p = next;
        Ok(progress_view(&p, &self.catalog, &self.library))
    }

    /// Seed books whose title is in the profile's books read show as read.
    pub fn books(&self) -> Result<BooksView, String> {
        let read: std::collections::BTreeSet<String> = self
            .settings()?
            .profile
            .books_read
            .iter()
            .map(|t| books::normalize_title(t))
            .filter(|t| !t.is_empty())
            .collect();
        let p = self.progress.lock().map_err(|e| e.to_string())?;
        let mut books = self.library.books.clone();
        for b in &mut books {
            if read.contains(&books::normalize_title(&b.title)) {
                b.already_read = true;
            }
        }
        books.extend(p.added_books.iter().cloned());
        Ok(BooksView {
            books,
            graded_readers: self.library.graded_readers.clone(),
        })
    }

    pub fn list_writing(&self) -> Result<Vec<WritingListItem>, String> {
        let entries = writing::list(&self.writing_dir())?;
        let p = self.progress.lock().map_err(|e| e.to_string())?;
        Ok(entries
            .into_iter()
            .map(|e| WritingListItem {
                finished: p.finished_writing.contains(&e.name),
                name: e.name,
                title: e.title,
                words: e.words,
            })
            .collect())
    }

    /// Delete an unfinished draft. Finished essays count for points, so
    /// they are kept.
    pub fn delete_writing(&self, name: &str) -> Result<(), String> {
        writing::validate_name(name)?;
        let finished = self
            .progress
            .lock()
            .map_err(|e| e.to_string())?
            .finished_writing
            .contains(name);
        if finished {
            return Err("Finished essays cannot be deleted.".into());
        }
        writing::delete(&self.writing_dir(), name)
    }
    pub fn set_writing_finished(&self, name: &str, finished: bool) -> Result<ProgressView, String> {
        writing::validate_name(name)?;
        if finished && !writing::exists(&self.writing_dir(), name)? {
            return Err(format!("no draft called {name:?} yet"));
        }
        let mut newly = false;
        let view = self.update(|p, _, _| {
            if finished {
                newly = p.finished_writing.insert(name.to_string());
            } else {
                p.finished_writing.remove(name);
            }
            Ok(())
        })?;
        if newly {
            let now = clock::now_ms();
            let entry = journal::essay_entry(&self.writing_dir(), name, now);
            self.journal_hook(|j| {
                let key = entry.key.clone();
                journal::upsert_built(j, entry);
                journal::record(j, Event::Writing { name: name.into() }, now);
                journal::record(j, Event::Built { key }, now);
            });
        }
        Ok(view)
    }

    /// The catalog's extra `extra` of `activity`, and its journal key.
    fn extra_def(
        &self,
        activity: &str,
        extra: &str,
    ) -> Result<(crate::catalog::ExtraDef, String), String> {
        let def = self
            .catalog
            .get(activity)
            .and_then(|a| a.extras.iter().find(|x| x.id == extra))
            .cloned()
            .ok_or_else(|| "unknown extra".to_string())?;
        Ok((def, format!("{activity}/{extra}")))
    }

    /// Reveals an extra once; a second reveal returns the stored state.
    pub fn reveal_extra(&self, activity: &str, extra: &str) -> Result<ExtraState, String> {
        let (_, key) = self.extra_def(activity, extra)?;
        let now = clock::now_ms();
        self.update_journal(|j| {
            if let Some(s) = j.extras.get(&key) {
                return Ok(s.clone());
            }
            let s = ExtraState {
                revealed: now,
                ..ExtraState::default()
            };
            j.extras.insert(key.clone(), s.clone());
            j.surprise.since = 0;
            journal::record(j, Event::Extra { key }, now);
            Ok(s)
        })
    }

    /// Marks a revealed bonus extra done or not.
    pub fn extra_done(
        &self,
        activity: &str,
        extra: &str,
        done: bool,
    ) -> Result<ExtraState, String> {
        let (def, key) = self.extra_def(activity, extra)?;
        let now = clock::now_ms();
        self.update_journal(|j| {
            let s = j
                .extras
                .get_mut(&key)
                .ok_or_else(|| "this extra is not revealed".to_string())?;
            if def.kind != ExtraKind::Bonus {
                return Err("only a bonus extra can be marked done".into());
            }
            let changed = s.done != done;
            s.done = done;
            let out = s.clone();
            if changed && done {
                journal::record(j, Event::ExtraDone { key }, now);
            } else if changed {
                journal::unrecord_extra_done(j, &key, now);
            }
            Ok(out)
        })
    }

    /// Copies a photo, resized to 1600 px JPEG by sips, into
    /// `<app data>/built/` and stores its name on the entry.
    pub fn set_built_photo(&self, key: &str, source: &Path) -> Result<BuiltEntry, String> {
        let (dest, name) = self.photo_dest(key, source)?;
        resize_photo(source, &dest)?;
        self.store_photo(key, &name)
    }

    /// Checks the entry and the file, and picks the copy's path and name.
    pub fn photo_dest(&self, key: &str, source: &Path) -> Result<(PathBuf, String), String> {
        self.built_entry(key)?;
        photo_problem(source)?;
        let dir = self.built_dir();
        std::fs::create_dir_all(&dir).map_err(|e| format!("{}: {e}", dir.display()))?;
        let name = photo_file_name(key, clock::now_ms());
        Ok((dir.join(&name), name))
    }

    /// Points the entry at its new photo, then removes the one it replaced.
    pub fn store_photo(&self, key: &str, name: &str) -> Result<BuiltEntry, String> {
        let previous = self.built_entry(key)?.photo;
        let now = clock::now_ms();
        let entry = self.update_journal(|j| journal::set_photo_file(j, key, name, now))?;
        if let Some(old) = previous.filter(|n| n != name && journal::photo_name_ok(n)) {
            let _ = std::fs::remove_file(self.built_dir().join(old));
        }
        Ok(entry)
    }

    /// The entry's photo as a JPEG data URL.
    pub fn built_photo(&self, key: &str) -> Result<String, String> {
        let entry = self.built_entry(key)?;
        let name = entry
            .photo
            .filter(|n| journal::photo_name_ok(n))
            .ok_or_else(|| "no photo".to_string())?;
        let bytes =
            std::fs::read(self.built_dir().join(name)).map_err(|_| "no photo".to_string())?;
        Ok(format!("data:image/jpeg;base64,{}", base64(&bytes)))
    }

    fn built_entry(&self, key: &str) -> Result<BuiltEntry, String> {
        self.journal
            .lock()
            .map_err(|e| e.to_string())?
            .built
            .iter()
            .find(|e| e.key == key)
            .cloned()
            .ok_or_else(|| journal::NO_ENTRY.to_string())
    }

    /// `<app data>/built/`, next to journal.json.
    pub fn built_dir(&self) -> PathBuf {
        self.journal_path
            .parent()
            .map_or_else(|| PathBuf::from("built"), |d| d.join("built"))
    }
}

pub const BAD_PHOTO: &str = "Choose a PNG, JPEG, HEIC or WebP photo up to 50 MB.";
const MAX_PHOTO_BYTES: u64 = 50 * 1024 * 1024;

/// An absolute path to a regular png/jpg/jpeg/heic/webp file of at most 50 MB.
fn photo_problem(path: &Path) -> Result<(), String> {
    let ext_ok = path.extension().and_then(|e| e.to_str()).is_some_and(|e| {
        ["png", "jpg", "jpeg", "heic", "webp"]
            .iter()
            .any(|x| e.eq_ignore_ascii_case(x))
    });
    let meta = std::fs::metadata(path).ok();
    let ok = path.is_absolute()
        && ext_ok
        && meta.is_some_and(|m| m.is_file() && m.len() <= MAX_PHOTO_BYTES);
    if ok {
        Ok(())
    } else {
        Err(BAD_PHOTO.into())
    }
}

/// `sips -Z 1600 -s format jpeg <source> --out <dest>`, run directly (no
/// shell, each argument separate).
pub fn resize_photo(source: &Path, dest: &Path) -> Result<(), String> {
    let out = std::process::Command::new("/usr/bin/sips")
        .args(["-Z", "1600", "-s", "format", "jpeg"])
        .arg(source)
        .arg("--out")
        .arg(dest)
        .output()
        .map_err(|e| format!("Couldn't use that photo: {e}"))?;
    if !out.status.success() || !dest.is_file() {
        let err = String::from_utf8_lossy(&out.stderr);
        let first = err
            .lines()
            .find(|l| !l.trim().is_empty())
            .unwrap_or("sips failed");
        let _ = std::fs::remove_file(dest);
        return Err(format!("Couldn't use that photo: {}", first.trim()));
    }
    Ok(())
}

/// 16 hex characters of the SHA-256 of the key and the time, then `.jpg`.
fn photo_file_name(key: &str, now: u64) -> String {
    use sha2::{Digest, Sha256};
    let digest = Sha256::digest(format!("{key}\n{now}").as_bytes());
    let hex: String = digest[..8].iter().map(|b| format!("{b:02x}")).collect();
    format!("{hex}.jpg")
}

/// Standard base64 with padding.
fn base64(bytes: &[u8]) -> String {
    const ABC: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for chunk in bytes.chunks(3) {
        let b = [
            chunk[0],
            *chunk.get(1).unwrap_or(&0),
            *chunk.get(2).unwrap_or(&0),
        ];
        let n = (u32::from(b[0]) << 16) | (u32::from(b[1]) << 8) | u32::from(b[2]);
        for i in 0..4 {
            if i <= chunk.len() {
                out.push(ABC[((n >> (18 - 6 * i)) & 63) as usize] as char);
            } else {
                out.push('=');
            }
        }
    }
    out
}

#[tauri::command]
pub fn get_settings(state: State<'_, AppState>) -> Result<Settings, String> {
    state.settings()
}

#[tauri::command]
pub fn save_settings(state: State<'_, AppState>, settings: Settings) -> Result<Settings, String> {
    state.save_settings(settings)
}

#[tauri::command]
pub fn get_catalog(state: State<'_, AppState>) -> Catalog {
    state.catalog.clone()
}

#[tauri::command]
pub fn get_progress(state: State<'_, AppState>) -> Result<ProgressView, String> {
    state.view()
}

#[tauri::command]
pub fn set_activity_done(
    state: State<'_, AppState>,
    id: String,
    done: bool,
) -> Result<ProgressView, String> {
    state.set_activity_done(&id, done)
}

#[tauri::command]
pub fn get_books(state: State<'_, AppState>) -> Result<BooksView, String> {
    state.books()
}

#[tauri::command]
pub fn set_book_finished(
    state: State<'_, AppState>,
    id: String,
    finished: bool,
) -> Result<ProgressView, String> {
    state.update(|p, _, l| apply_book_finished(p, l, &id, finished))
}

#[tauri::command]
pub fn set_current_graded(
    state: State<'_, AppState>,
    id: Option<String>,
) -> Result<ProgressView, String> {
    state.update(|p, _, l| apply_current_graded(p, l, id))
}

#[tauri::command]
pub fn list_writing(state: State<'_, AppState>) -> Result<Vec<WritingListItem>, String> {
    state.list_writing()
}

#[tauri::command]
pub fn load_writing(state: State<'_, AppState>, name: String) -> Result<String, String> {
    writing::load(&state.writing_dir(), &name)
}

#[tauri::command]
pub fn save_writing(state: State<'_, AppState>, name: String, text: String) -> Result<(), String> {
    writing::save(&state.writing_dir(), &name, &text)
}

#[tauri::command]
pub fn delete_writing(state: State<'_, AppState>, name: String) -> Result<(), String> {
    state.delete_writing(&name)
}
#[tauri::command]
pub fn set_writing_finished(
    state: State<'_, AppState>,
    name: String,
    finished: bool,
) -> Result<ProgressView, String> {
    state.set_writing_finished(&name, finished)
}

#[tauri::command]
pub async fn get_setup_plan(state: State<'_, AppState>, id: String) -> Result<SetupPlan, String> {
    let activity = state.unlocked_activity(&id)?;
    let ws = state.workspace.clone();
    tauri::async_runtime::spawn_blocking(move || {
        setup::plan(&activity, &ws, env_path::resolved_path())
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Runs setup off the main thread, streaming events; records the folder.
/// `quiet` (a course part opened from the one before) is accepted only
/// when `check_quiet_setup` allows it, and then never installs anything.
#[tauri::command]
pub async fn run_setup(
    state: State<'_, AppState>,
    id: String,
    on_event: Channel<SetupEvent>,
    quiet: Option<bool>,
) -> Result<ProgressView, String> {
    let quiet = quiet.unwrap_or(false);
    let activity = state.unlocked_activity(&id)?;
    if quiet {
        state.check_quiet_setup(&activity)?;
    }
    let ws = state.ensure_workspace()?.clone();
    let children = state.setup_children.clone();
    let folder = tauri::async_runtime::spawn_blocking(move || {
        let send = |e: SetupEvent| {
            let _ = on_event.send(e);
        };
        setup::run(
            &activity,
            &ws,
            env_path::resolved_path(),
            &children,
            &send,
            !quiet,
        )
    })
    .await
    .map_err(|e| e.to_string())??;
    state.update(|p, _, _| {
        p.setup_done
            .insert(id.clone(), folder.to_string_lossy().into_owned());
        Ok(())
    })
}

#[tauri::command]
pub async fn pty_spawn(
    state: State<'_, AppState>,
    cwd: String,
    cols: u16,
    rows: u16,
    on_event: Channel<PtyEvent>,
) -> Result<u32, String> {
    let dir = state.ensure_workspace()?.resolve_inside(&cwd)?;
    if !dir.is_dir() {
        return Err(format!("{cwd} is not a folder"));
    }
    let path = env_path::resolved_path();
    state.ptys.spawn(&dir, cols, rows, path, move |e| {
        let _ = on_event.send(e);
    })
}

#[tauri::command]
pub fn pty_write(state: State<'_, AppState>, id: u32, data: String) -> Result<(), String> {
    state.ptys.write(id, &data)
}

#[tauri::command]
pub fn pty_resize(state: State<'_, AppState>, id: u32, cols: u16, rows: u16) -> Result<(), String> {
    state.ptys.resize(id, cols, rows)
}

#[tauri::command]
pub fn pty_kill(state: State<'_, AppState>, id: u32) -> Result<(), String> {
    state.ptys.kill(id)
}

#[tauri::command]
pub fn ws_list_dir(state: State<'_, AppState>, path: String) -> Result<Vec<DirItem>, String> {
    fs_cmds::list_dir(state.ensure_workspace()?, &path)
}

#[tauri::command]
pub fn ws_read_file(state: State<'_, AppState>, path: String) -> Result<String, String> {
    fs_cmds::read_file(state.ensure_workspace()?, &path)
}

#[tauri::command]
pub fn ws_write_file(
    state: State<'_, AppState>,
    path: String,
    contents: String,
    base: Option<String>,
    create_new: Option<bool>,
) -> Result<(), String> {
    fs_cmds::write_file(
        state.ensure_workspace()?,
        &path,
        &contents,
        base.as_deref(),
        create_new.unwrap_or(false),
    )
}

/// `run_id` (made by the frontend) lets `ai_cancel` stop a slow clone.
#[tauri::command]
pub async fn understand_prepare(
    state: State<'_, AppState>,
    input: TargetInput,
    run_id: String,
) -> Result<Target, String> {
    procs::check_run_id(&run_id)?;
    let ws = state.ensure_workspace()?.clone();
    let runs = state.runs.clone();
    let target = tauri::async_runtime::spawn_blocking(move || {
        understand::prepare_target(&input, &ws, env_path::resolved_path(), &runs, Some(&run_id))
    })
    .await
    .map_err(|e| e.to_string())??;
    state.targets.add(target)
}

/// One teaching-mode turn, streamed; the session is resumed on later turns.
#[tauri::command]
pub async fn understand_ask(
    state: State<'_, AppState>,
    target_id: u32,
    mode: Mode,
    text: String,
    run_id: String,
    on_event: Channel<AiEvent>,
) -> Result<(), String> {
    procs::check_run_id(&run_id)?;
    let target = state.targets.get(target_id)?;
    let learner = state.learner()?;
    let mcp_tools = state.understand_mcp_tools()?;
    let env = state.claude_env()?;
    let children = state.runs.clone();
    let session = tauri::async_runtime::spawn_blocking(move || {
        let send = |e: AiEvent| {
            let _ = on_event.send(e);
        };
        understand::ask(
            &target,
            mode,
            &text,
            &learner,
            &mcp_tools,
            &env,
            &children,
            Some(&run_id),
            &send,
        )
    })
    .await
    .map_err(|e| e.to_string())??;
    if let Some(id) = session {
        state.targets.set_session(target_id, id)?;
    }
    Ok(())
}

/// Stops one run (a Claude turn, a clone or a review); other runs, such as
/// a book search, keep going.
#[tauri::command]
pub fn ai_cancel(state: State<'_, AppState>, run_id: String) {
    state.runs.cancel(&run_id);
}

/// The folder `rel` of the activity folder `folder`: inside the workspace,
/// a folder, and inside `folder` once symlinks are resolved.
pub fn check_folder(ws: &Workspace, folder: &Path, rel: &str) -> Result<PathBuf, String> {
    let dir = ws.resolve_inside(folder.join(rel))?;
    let own = folder
        .canonicalize()
        .map_err(|e| format!("{}: {e}", folder.display()))?;
    if !dir.is_dir() || !dir.starts_with(&own) {
        return Err(format!("{rel}/ is not in this activity's folder"));
    }
    Ok(dir)
}
/// Where a check runs: its `dir`, else the activity's `project_dir`, else
/// the activity folder. A missing or escaping folder is a failed result.
pub fn check_target(
    ws: &Workspace,
    activity: &Activity,
    check: &StepCheck,
    folder: PathBuf,
) -> Result<PathBuf, CheckResult> {
    let Some(rel) = check.dir.as_deref().or(activity.project_dir.as_deref()) else {
        return Ok(folder);
    };
    check_folder(ws, &folder, rel).map_err(|_| CheckResult {
        passed: false,
        items: Vec::new(),
        hint: Some(format!(
            "{rel}/ is not in this activity's folder. If you deleted it, make it again as the step says."
        )),
        output: String::new(),
        exit_code: None,
        timed_out: false,
    })
}
/// Runs step `step`'s check (1-based) in the activity folder; stopped with
/// `ai_cancel(run_id)`.
#[tauri::command]
pub async fn run_check(
    state: State<'_, AppState>,
    activity_id: String,
    step: usize,
    run_id: String,
) -> Result<CheckResult, String> {
    procs::check_run_id(&run_id)?;
    let (activity, folder, check) = state.step_check(&activity_id, step)?;
    let folder = match check_target(&state.workspace, &activity, &check, folder) {
        Ok(folder) => folder,
        Err(missing) => return Ok(missing),
    };
    let runs = state.runs.clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        checks::run(
            &check,
            &folder,
            env_path::resolved_path(),
            &runs,
            Some(&run_id),
        )
    })
    .await
    .map_err(|e| e.to_string())??;
    state.record_check(&activity_id, step, &result);
    Ok(result)
}

/// Claude's feedback on a check result, read-only in the activity folder.
/// The result is only prompt text; progress lines stream over `on_event`.
#[tauri::command]
pub async fn ai_check(
    state: State<'_, AppState>,
    activity_id: String,
    step: usize,
    result: CheckResult,
    run_id: String,
    on_event: Channel<AiEvent>,
) -> Result<Feedback, String> {
    procs::check_run_id(&run_id)?;
    let (activity, folder, _) = state.step_check(&activity_id, step)?;
    let learner = state.learner()?;
    let env = state.claude_env()?;
    let runs = state.runs.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let send = |e: AiEvent| {
            if let AiEvent::Progress { .. } = e {
                let _ = on_event.send(e);
            }
        };
        aicheck::feedback(
            &activity,
            step,
            &result,
            &folder,
            &learner,
            &env,
            &runs,
            Some(&run_id),
            &send,
        )
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Whether Claude Code is installed and signed in, so the AI features can
/// say so instead of failing.
#[tauri::command]
pub async fn claude_status(state: State<'_, AppState>) -> Result<ClaudeStatus, String> {
    let env = state.claude_env()?;
    tauri::async_runtime::spawn_blocking(move || claude::status(&env))
        .await
        .map_err(|e| e.to_string())
}

/// Stores an Anthropic API key in the Keychain and switches to it.
#[tauri::command]
pub fn claude_set_api_key(state: State<'_, AppState>, key: String) -> Result<Settings, String> {
    state.set_api_key(&key)
}

#[tauri::command]
pub fn claude_clear_api_key(state: State<'_, AppState>) -> Result<Settings, String> {
    state.clear_api_key()
}

/// Uses `path` as the claude program after checking that it is Claude
/// Code; `None` goes back to finding claude on the PATH.
#[tauri::command]
pub async fn claude_set_program(
    state: State<'_, AppState>,
    path: Option<String>,
) -> Result<Settings, String> {
    if let Some(p) = path.clone() {
        tauri::async_runtime::spawn_blocking(move || {
            claude::check_program(Path::new(&p), env_path::resolved_path())
        })
        .await
        .map_err(|e| e.to_string())??;
    }
    let mut next = state.settings()?;
    next.claude.program = path;
    state.save_settings(next)
}

/// Claude searches; every result is checked on its Goodreads page (> 4.0).
#[tauri::command]
pub async fn suggest_books(
    state: State<'_, AppState>,
    on_event: Channel<AiEvent>,
) -> Result<Vec<Suggestion>, String> {
    let listed: Vec<String> = state.books()?.books.into_iter().map(|b| b.title).collect();
    let profile = state.settings()?.profile;
    let env = state.claude_env()?;
    let runs = state.ensure_workspace()?.runs_dir().join("books");
    let children = state.runs.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let send = |e: AiEvent| {
            if let AiEvent::Progress { .. } = e {
                let _ = on_event.send(e);
            }
        };
        books::suggest(&runs, &profile, &listed, &env, &children, &send)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// A snippet-sourced score is re-checked on the book's page first; if the
/// page cannot be fetched the book keeps the snippet score and its label.
#[tauri::command]
pub async fn add_book(
    state: State<'_, AppState>,
    suggestion: Suggestion,
) -> Result<ProgressView, String> {
    let fetched = if books::is_snippet_source(&suggestion.score_source) {
        let url = suggestion.source_url.clone();
        Some(
            tauri::async_runtime::spawn_blocking(move || crate::goodreads::fetch_rating(&url))
                .await
                .map_err(|e| e.to_string())?,
        )
    } else {
        None
    };
    let suggestion = books::rescore(suggestion, fetched)?;
    state.update(|p, _, library| {
        let mut existing = library.books.clone();
        existing.extend(p.added_books.iter().cloned());
        let book = books::book_from_suggestion(&suggestion, &existing, &books::today())?;
        p.added_books.push(book);
        Ok(())
    })
}

/// Run `f` on the course folder off the main thread, holding the course lock.
async fn with_course<T: Send + 'static>(
    state: &AppState,
    f: impl FnOnce(&Path, &'static str) -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    let dir = state.course_dir()?;
    let lock = state.course_lock.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = lock.lock().map_err(|e| e.to_string())?;
        f(&dir, env_path::resolved_path())
    })
    .await
    .map_err(|e| e.to_string())?
}

/// The description the learner wrote in the course folder's PULL_REQUEST.md.
fn pr_description(dir: &Path) -> Result<String, String> {
    let file = dir.join("PULL_REQUEST.md");
    std::fs::read_to_string(&file).map_err(|e| format!("{}: {e}", file.display()))
}

/// One review round; Maya's Claude run streams over `on_event` and stops on
/// `ai_cancel(run_id)`.
fn course_review(
    dir: &Path,
    learner: &str,
    env: &ClaudeEnv,
    path: &'static str,
    children: &Children,
    run_id: &str,
    on_event: &Channel<AiEvent>,
) -> Result<CourseView, String> {
    let send = |e: AiEvent| {
        let _ = on_event.send(e);
    };
    let reviewer = |input: &maintainer::ReviewInput, cwd: &Path| {
        maintainer::review(input, learner, cwd, env, children, Some(run_id), &send)
    };
    course::review_round(dir, path, children, &reviewer)
}

/// Builds the pretend upstream on first use.
#[tauri::command]
pub async fn course_open(state: State<'_, AppState>) -> Result<CourseView, String> {
    with_course(&state, |dir, path| {
        course::ensure_upstream(dir, path)?;
        course::view(dir, path)
    })
    .await
}

#[tauri::command]
pub async fn course_fork(state: State<'_, AppState>) -> Result<CourseView, String> {
    with_course(&state, |dir, path| {
        course::fork(dir, path)?;
        course::view(dir, path)
    })
    .await
}

#[tauri::command]
pub async fn course_comment(
    state: State<'_, AppState>,
    issue: u32,
    text: String,
) -> Result<CourseView, String> {
    with_course(&state, move |dir, path| {
        course::comment(dir, issue, &text)?;
        course::view(dir, path)
    })
    .await
}

/// Opens the pull request with PULL_REQUEST.md as its description, then
/// runs the first review.
#[tauri::command]
pub async fn course_open_pr(
    state: State<'_, AppState>,
    branch: String,
    title: String,
    run_id: String,
    on_event: Channel<AiEvent>,
) -> Result<CourseView, String> {
    procs::check_run_id(&run_id)?;
    let learner = state.learner()?;
    let env = state.claude_env()?;
    let children = state.runs.clone();
    with_course(&state, move |dir, path| {
        course::open_pr(dir, path, &branch, &title, &pr_description(dir)?)?;
        course_review(dir, &learner, &env, path, &children, &run_id, &on_event)
    })
    .await
}

/// Takes any edit to PULL_REQUEST.md as the new description, then reviews.
#[tauri::command]
pub async fn course_request_review(
    state: State<'_, AppState>,
    run_id: String,
    on_event: Channel<AiEvent>,
) -> Result<CourseView, String> {
    procs::check_run_id(&run_id)?;
    let learner = state.learner()?;
    let env = state.claude_env()?;
    let children = state.runs.clone();
    with_course(&state, move |dir, path| {
        course::update_body(dir, &pr_description(dir)?)?;
        course_review(dir, &learner, &env, path, &children, &run_id, &on_event)
    })
    .await
}

/// The bundled course texts and their contents lists.
#[tauri::command]
pub fn content_index() -> Vec<content::Manifest> {
    content::index().to_vec()
}

#[tauri::command]
pub fn content_page(source: String, page: String) -> Result<String, String> {
    content::page(&source, &page)
}

#[tauri::command]
pub fn content_licence(source: String, file: String) -> Result<String, String> {
    content::licence(&source, &file)
}

#[tauri::command]
pub fn learning_get(state: State<'_, AppState>) -> Result<Learning, String> {
    Ok(state.learning.lock().map_err(|e| e.to_string())?.clone())
}

/// Merges a reading position for one bundled page ("<source>/<page>").
#[tauri::command]
pub fn learning_set_page(
    state: State<'_, AppState>,
    key: String,
    patch: PagePatch,
) -> Result<PageState, String> {
    state.learning_set_page(&key, patch)
}

/// Merges step marks, the current step and the last page of one activity.
#[tauri::command]
pub fn learning_set_activity(
    state: State<'_, AppState>,
    id: String,
    patch: ActivityPatch,
) -> Result<ActivityState, String> {
    state.learning_set_activity(&id, patch)
}

/// The one-time import of the old localStorage keys.
#[tauri::command]
pub fn learning_import(state: State<'_, AppState>, legacy: Legacy) -> Result<Learning, String> {
    let catalog = &state.catalog;
    state.update_learning(|l| {
        learning::import(l, catalog, &legacy, learning::now_ms());
        Ok(l.clone())
    })
}

/// journal.json, with whether it is being saved this session.
#[tauri::command]
pub fn journal_get(state: State<'_, AppState>) -> Result<JournalView, String> {
    state.journal_view()
}

/// One active minute, in the workbench (`activity`) or Writing (`None`).
#[tauri::command]
pub fn journal_tick(state: State<'_, AppState>, activity: Option<String>) -> Result<(), String> {
    if activity
        .as_deref()
        .is_some_and(|a| state.catalog.get(a).is_none())
    {
        return Err("unknown activity".into());
    }
    let now = clock::now_ms();
    state.update_journal(|j| {
        journal::record(j, Event::Active { activity }, now);
        Ok(())
    })
}

/// The learner's own weekly intention; 0 = no goal from that week.
#[tauri::command]
pub fn journal_set_goal(
    state: State<'_, AppState>,
    week: String,
    evenings: u8,
) -> Result<JournalView, String> {
    state.update_journal(|j| journal::set_goal(j, &week, evenings))?;
    state.journal_view()
}

#[tauri::command]
pub fn journal_reveal_extra(
    state: State<'_, AppState>,
    activity: String,
    extra: String,
) -> Result<ExtraState, String> {
    state.reveal_extra(&activity, &extra)
}

#[tauri::command]
pub fn journal_extra_done(
    state: State<'_, AppState>,
    activity: String,
    extra: String,
    done: bool,
) -> Result<ExtraState, String> {
    state.extra_done(&activity, &extra, done)
}

/// `recap` (session start), `month` ("yyyy-mm"), `evening_offer` (no key)
/// or `pause` ("<session start>:<steps>").
#[tauri::command]
pub fn journal_seen(
    state: State<'_, AppState>,
    kind: String,
    key: String,
) -> Result<JournalView, String> {
    state.update_journal(|j| journal::mark_seen(j, &kind, &key))?;
    state.journal_view()
}

/// New highest levels; merged with `max`, so a level never falls.
#[tauri::command]
pub fn journal_skill_floor(
    state: State<'_, AppState>,
    levels: BTreeMap<String, u32>,
) -> Result<JournalView, String> {
    let defs = &state.catalog.skills;
    state.update_journal(|j| journal::merge_skill_floor(j, &levels, defs))?;
    state.journal_view()
}

/// Runs sips off the main thread.
#[tauri::command]
pub async fn built_set_photo(
    state: State<'_, AppState>,
    key: String,
    path: String,
) -> Result<BuiltEntry, String> {
    let source = PathBuf::from(path);
    let (dest, name) = state.photo_dest(&key, &source)?;
    tauri::async_runtime::spawn_blocking(move || resize_photo(&source, &dest))
        .await
        .map_err(|e| e.to_string())??;
    state.store_photo(&key, &name)
}

#[tauri::command]
pub fn built_set_link(
    state: State<'_, AppState>,
    key: String,
    url: Option<String>,
) -> Result<BuiltEntry, String> {
    let now = clock::now_ms();
    state.update_journal(|j| journal::set_link(j, &key, url, now))
}

#[tauri::command]
pub fn built_set_note(
    state: State<'_, AppState>,
    key: String,
    note: String,
) -> Result<BuiltEntry, String> {
    let now = clock::now_ms();
    state.update_journal(|j| journal::set_note(j, &key, &note, now))
}

/// "Remove from Built": hidden, kept in the file.
#[tauri::command]
pub fn built_hide(state: State<'_, AppState>, key: String) -> Result<BuiltEntry, String> {
    let now = clock::now_ms();
    state.update_journal(|j| journal::hide(j, &key, now))
}

#[tauri::command]
pub fn built_photo(state: State<'_, AppState>, key: String) -> Result<String, String> {
    state.built_photo(&key)
}

/// A path with the home folder shown as `~`.
#[tauri::command]
pub fn display_path(state: State<'_, AppState>, path: String) -> String {
    display_path_in(&path, state.home())
}

/// Cheap: reads the channel's latest.json. Called at start and on focus.
#[tauri::command]
pub fn update_status(updater: State<'_, Updater>) -> UpdateStatus {
    updater.status()
}

/// Installs the pending build, then restarts into it. Terminals, setup and
/// Claude runs are stopped by the exit hook as on any close.
#[tauri::command]
pub fn update_restart(app: tauri::AppHandle, updater: State<'_, Updater>) -> Result<(), String> {
    match updater.install_pending()? {
        Some(_) => {
            app.request_restart();
            Ok(())
        }
        None => Err("No update to install.".into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{books, catalog};

    fn state(dir: &std::path::Path) -> AppState {
        AppState::new(
            catalog::load().unwrap(),
            books::load_seed().unwrap(),
            dir.join("data/progress.json"),
            dir.join("data/settings.json"),
            dir.join("data/learning.json"),
            dir.join("data/journal.json"),
            dir.join("HobbyHub"),
        )
    }

    #[test]
    fn old_data_moves_to_the_book_order_at_start() {
        let dir = tempfile::tempdir().unwrap();
        let data = dir.path().join("data");
        std::fs::create_dir_all(&data).unwrap();
        let write = |name: &str, text: &str| std::fs::write(data.join(name), text).unwrap();
        write(
            "progress.json",
            r#"{"version":1,"setup_done":{"rust-book":"/x","rust-guessing-game":"/y"}}"#,
        );
        write(
            "learning.json",
            r#"{"version":1,"activities":{"rust-book":{"current_step":3,"done_steps":[1,2],"updated":5}}}"#,
        );
        write(
            "journal.json",
            r#"{"version":1,"created":5,"outputs":{"rust-book":{"step":1,"text":"Hello from Hobby Hub!","at":3}}}"#,
        );
        let s = state(dir.path());
        let view = s.view().unwrap();
        assert!(view.unlocked.iter().any(|u| u == "rust-guessing-game"));
        assert!(!view.unlocked.iter().any(|u| u == "rust-book-ch3"));
        let l = learning::load(&data.join("learning.json")).learning;
        assert_eq!(l.version, migrate::BOOK_ORDER);
        assert_eq!(
            l.activities["rust-book"].done_steps,
            BTreeSet::from([1, 2, 3])
        );
        assert_eq!(l.activities["rust-book-ch3"].current_step, 1);
        let p = progress::load(&data.join("progress.json")).unwrap();
        assert!(p.completed.contains("rust-book"));
        assert_eq!(p.setup_done["rust-book-ch3"], "/x");
        let j = journal::load(&data.join("journal.json")).journal;
        assert_eq!(j.outputs["rust-book"].step, 2);
        assert!(j.built.iter().any(|e| e.key == "rust-book"));
        // A fresh start writes no progress or learning file.
        let empty = tempfile::tempdir().unwrap();
        drop(state(empty.path()));
        assert!(!empty.path().join("data/progress.json").exists());
        assert!(!empty.path().join("data/learning.json").exists());
    }
    #[test]
    fn learning_updates_save_and_an_unreadable_file_refuses_them() {
        let dir = tempfile::tempdir().unwrap();
        let s = state(dir.path());
        let patch = ActivityPatch {
            done_add: vec![1],
            ..ActivityPatch::default()
        };
        s.update_learning(|l| learning::set_activity(l, &s.catalog, "rust-book", patch.clone(), 1))
            .unwrap();
        let saved = learning::load(&dir.path().join("data/learning.json")).learning;
        assert_eq!(saved.activities["rust-book"].done_steps.len(), 1);
        // A failed merge changes nothing.
        assert!(s
            .update_learning(|l| learning::set_activity(l, &s.catalog, "nope", patch.clone(), 2))
            .is_err());
        assert_eq!(s.learning.lock().unwrap().activities.len(), 1);

        let other = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(other.path().join("data/learning.json")).unwrap();
        let s = state(other.path());
        let err = s
            .update_learning(|l| learning::set_activity(l, &s.catalog, "rust-book", patch, 1))
            .unwrap_err();
        assert_eq!(err, learning::NOT_WRITABLE);
    }

    #[test]
    fn locked_and_unknown_activities_cannot_be_marked_done() {
        let catalog = catalog::load().unwrap();
        let lib = books::load_seed().unwrap();
        let mut p = Progress::default();
        assert!(apply_activity_done(&mut p, &catalog, &lib, "nope", true).is_err());
        let err =
            apply_activity_done(&mut p, &catalog, &lib, "python-tool-calling", true).unwrap_err();
        assert!(err.contains("unlocks at 250"), "{err}");
        apply_activity_done(&mut p, &catalog, &lib, "rust-book", true).unwrap();
        assert!(p.completed.contains("rust-book"));
        apply_activity_done(&mut p, &catalog, &lib, "rust-book", false).unwrap();
        assert!(p.completed.is_empty());
    }

    #[test]
    fn view_lists_unlocked_ids() {
        let catalog = catalog::load().unwrap();
        let lib = books::load_seed().unwrap();
        let mut p = Progress::default();
        let v = progress_view(&p, &catalog, &lib);
        assert!(v.unlocked.contains(&"rust-book".to_string()));
        assert!(!v.unlocked.contains(&"rustlings".to_string()));
        p.completed.insert("rust-book".into());
        p.completed.insert("bandit".into());
        let v = progress_view(&p, &catalog, &lib);
        assert_eq!(v.points, 40);
        assert!(v.unlocked.contains(&"rustlings".to_string()));
    }

    #[test]
    fn books_and_graded_readers_are_validated() {
        let mut lib = books::load_seed().unwrap();
        lib.books[0].already_read = true;
        let read = lib.books[0].id.clone();
        let mut p = Progress::default();
        assert!(apply_book_finished(&mut p, &lib, "nope", true).is_err());
        apply_book_finished(&mut p, &lib, "cuckoos-egg", true).unwrap();
        assert!(p.finished_books.contains("cuckoos-egg"));
        let err = apply_book_finished(&mut p, &lib, &read, true).unwrap_err();
        assert!(err.contains("is already marked as read"), "{err}");
        assert!(!p.finished_books.contains(&read));
        assert!(apply_current_graded(&mut p, &lib, Some("nope".into())).is_err());
        apply_current_graded(&mut p, &lib, Some("es-olly-richards-beginners-2".into())).unwrap();
        apply_current_graded(&mut p, &lib, None).unwrap();
        assert_eq!(p.current_graded, None);
    }

    #[test]
    fn updates_persist_and_failed_updates_change_nothing() {
        let dir = tempfile::tempdir().unwrap();
        let s = state(dir.path());
        let v = s
            .update(|p, c, l| apply_activity_done(p, c, l, "bandit", true))
            .unwrap();
        assert_eq!(v.points, 30);
        assert!(s
            .update(|p, c, l| apply_activity_done(p, c, l, "nope", true))
            .is_err());
        let reloaded = state(dir.path());
        assert_eq!(reloaded.view().unwrap().points, 30);
    }

    #[test]
    fn setup_needs_a_known_unlocked_activity() {
        let dir = tempfile::tempdir().unwrap();
        let s = state(dir.path());
        assert!(s.unlocked_activity("nope").is_err());
        assert!(s
            .unlocked_activity("python-tool-calling")
            .unwrap_err()
            .contains("unlocks at 250"));
        assert_eq!(s.unlocked_activity("rust-book").unwrap().id, "rust-book");
        assert_eq!(s.writing_dir(), dir.path().join("HobbyHub/writing"));
    }

    #[test]
    fn the_course_needs_its_first_activity_set_up() {
        let dir = tempfile::tempdir().unwrap();
        let s = state(dir.path());
        assert!(s.course_dir().unwrap_err().contains("Fork tinyquery"));
        let folder = s.workspace.activity_dir(course::FOLDER).unwrap();
        std::fs::create_dir_all(&folder).unwrap();
        assert!(s.course_dir().is_err());
        s.update(|p, _, _| {
            p.setup_done
                .insert(COURSE_START.into(), folder.display().to_string());
            Ok(())
        })
        .unwrap();
        assert_eq!(s.course_dir().unwrap(), folder);
    }

    #[test]
    fn checks_need_a_set_up_activity_and_a_checked_step() {
        let dir = tempfile::tempdir().unwrap();
        let s = state(dir.path());
        assert!(s.step_check("nope", 1).is_err());
        assert!(s
            .step_check("rust-book", 2)
            .unwrap_err()
            .contains("Set this activity up first"));
        let folder = s.workspace.activity_dir("rust-book").unwrap();
        std::fs::create_dir_all(&folder).unwrap();
        s.update(|p, _, _| {
            p.setup_done
                .insert("rust-book".into(), folder.display().to_string());
            Ok(())
        })
        .unwrap();
        let (a, f, c) = s.step_check("rust-book", 2).unwrap();
        assert_eq!((a.id.as_str(), f), ("rust-book", folder));
        assert_eq!(c.argv, ["cargo", "run", "--quiet", "--bin", "playground"]);
        for step in [0, 1, 3, 99] {
            assert!(s
                .step_check("rust-book", step)
                .unwrap_err()
                .contains("has no check"));
        }
    }

    #[test]
    fn quiet_setup_needs_a_later_part_set_up_in_the_same_folder() {
        let dir = tempfile::tempdir().unwrap();
        let s = state(dir.path());
        let quiet = |id: &str| s.check_quiet_setup(s.catalog.get(id).unwrap());
        let complete = |ids: &[&str]| {
            s.update(|p, _, _| {
                p.completed.extend(ids.iter().map(|id| id.to_string()));
                Ok(())
            })
            .unwrap();
        };
        let err = |id: &str, want: &str| {
            let e = quiet(id).unwrap_err();
            assert!(e.contains(want), "{id}: {e}");
        };
        err("node-web-server", "is not a course part");
        err("n2t-01-logic", "is the first part of Part I: Hardware");
        err("n2t-02-arithmetic", "is locked");
        complete(&["n2t-01-logic"]);
        err("n2t-02-arithmetic", "is not set up");
        let folder = set_up(&s, "n2t-01-logic", &[]);
        assert_eq!(quiet("n2t-02-arithmetic"), Ok(()));
        // The folder is looked for, not taken from the stored path.
        std::fs::remove_dir_all(&folder).unwrap();
        err("n2t-02-arithmetic", "the folder nand2tetris is missing");
        // Chapter 2 has its own folder, so chapter 3 needs the dialog.
        complete(&["rust-book", "rust-guessing-game"]);
        set_up(&s, "rust-guessing-game", &[]);
        err("rust-book-ch3", "is set up in a different folder");
        // Chapter 4 continues in chapter 3's folder with a scaffold only.
        complete(&["rust-book-ch3"]);
        err("rust-book-ch4", "is not set up");
        set_up(&s, "rust-book-ch3", &[]);
        assert_eq!(quiet("rust-book-ch4"), Ok(()));
        // Chapter 7 makes its project with cargo new.
        complete(&["rust-book-ch4", "rust-book-ch5", "rust-book-ch6"]);
        set_up(&s, "rust-book-ch6", &[]);
        err("rust-book-ch7", "runs commands");
        // Project 7 downloads the course files with run steps.
        complete(&[
            "n2t-02-arithmetic",
            "n2t-03-memory",
            "n2t-04-machine-language",
            "n2t-05-computer",
            "n2t-06-assembler",
        ]);
        set_up(&s, "n2t-06-assembler", &[]);
        err("n2t-07-vm-stack", "runs commands");
    }
    #[test]
    fn checks_run_in_their_folder_and_never_outside_the_activity() {
        let dir = tempfile::tempdir().unwrap();
        let ws = Workspace::new(dir.path().join("HobbyHub"));
        let folder = ws.activity_dir("rust-book").unwrap();
        let sibling = ws.activity_dir("rust-guessing-game").unwrap();
        std::fs::create_dir_all(&folder).unwrap();
        std::fs::create_dir_all(sibling.join("src")).unwrap();
        let catalog = catalog::load().unwrap();
        let mut a = catalog.get("rust-book").unwrap().clone();
        let mut c = a.steps[1].check.clone().unwrap();
        // No dir and no project_dir: the activity folder.
        assert_eq!(
            check_target(&ws, &a, &c, folder.clone()),
            Ok(folder.clone())
        );
        a.project_dir = Some("minigrep".into());
        let missing = check_target(&ws, &a, &c, folder.clone()).unwrap_err();
        assert!(!missing.passed);
        assert_eq!(
            missing.hint.as_deref(),
            Some("minigrep/ is not in this activity's folder. If you deleted it, make it again as the step says.")
        );
        assert_eq!((missing.output.as_str(), missing.exit_code), ("", None));
        std::fs::create_dir_all(folder.join("minigrep")).unwrap();
        let real = folder.canonicalize().unwrap();
        assert_eq!(
            check_target(&ws, &a, &c, folder.clone()),
            Ok(real.join("minigrep"))
        );
        // The check's own dir wins over project_dir.
        c.dir = Some("adder".into());
        let e = check_target(&ws, &a, &c, folder.clone()).unwrap_err();
        assert!(e.hint.unwrap().starts_with("adder/ is not"));
        std::fs::create_dir_all(folder.join("adder")).unwrap();
        assert_eq!(
            check_target(&ws, &a, &c, folder.clone()),
            Ok(real.join("adder"))
        );
        // A symlink to a sibling activity folder is not this folder.
        std::os::unix::fs::symlink(&sibling, folder.join("other")).unwrap();
        c.dir = Some("other".into());
        let e = check_target(&ws, &a, &c, folder.clone()).unwrap_err();
        assert!(e
            .hint
            .unwrap()
            .starts_with("other/ is not in this activity's folder"));
        assert!(check_folder(&ws, &folder, "other/src").is_err());
        assert!(check_folder(&ws, &folder, "adder").is_ok());
    }
    #[test]
    fn corrupt_progress_is_moved_aside() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(dir.path().join("data")).unwrap();
        std::fs::write(dir.path().join("data/progress.json"), "{not json").unwrap();
        let s = state(dir.path());
        assert_eq!(s.view().unwrap().points, 0);
        assert!(dir.path().join("data/progress.json.corrupt").exists());
    }

    #[test]
    fn the_books_view_marks_the_profile_books_read() {
        let dir = tempfile::tempdir().unwrap();
        let s = state(dir.path());
        assert!(s.books().unwrap().books.iter().all(|b| !b.already_read));
        let mut next = s.settings().unwrap();
        next.profile.books_read = vec!["the cuckoo's egg".into(), "Not a seed book".into()];
        s.save_settings(next).unwrap();
        let read: Vec<String> = s
            .books()
            .unwrap()
            .books
            .into_iter()
            .filter(|b| b.already_read)
            .map(|b| b.id)
            .collect();
        assert_eq!(read, ["cuckoos-egg"]);
    }

    #[test]
    fn settings_are_validated_saved_and_reloaded() {
        let dir = tempfile::tempdir().unwrap();
        let s = state(dir.path());
        assert!(!s.settings().unwrap().onboarded);
        let mut next = s.settings().unwrap();
        next.local.browser_only_hosts = vec!["Not A Host".into()];
        assert!(s.save_settings(next.clone()).is_err());
        assert!(!dir.path().join("data/settings.json").exists());
        next.local.browser_only_hosts = vec!["example.com".into()];
        next.onboarded = true;
        s.save_settings(next.clone()).unwrap();
        assert_eq!(state(dir.path()).settings().unwrap(), next);
    }

    #[test]
    fn api_keys_go_to_the_secret_store_only() {
        let dir = tempfile::tempdir().unwrap();
        let mut s = state(dir.path());
        s.secrets = Arc::new(keychain::MemoryStore::default());
        let key = format!("{}{}", keychain::KEY_PREFIX, "k".repeat(40));
        assert!(s.set_api_key("not-a-key").is_err());
        assert_eq!(s.settings().unwrap().claude.mode, ClaudeMode::ClaudeCode);
        let saved = s.set_api_key(&format!("  {key}\n")).unwrap();
        assert_eq!(saved.claude.mode, ClaudeMode::ApiKey);
        assert!(!serde_json::to_string(&saved).unwrap().contains(&key));
        let file = std::fs::read_to_string(dir.path().join("data/settings.json")).unwrap();
        assert!(!file.contains(&key), "{file}");
        let env = s.claude_env().unwrap();
        assert_eq!(env.api_key.as_deref(), Some(key.as_str()));
        assert!(!format!("{env:?}").contains(&key));
        let cleared = s.clear_api_key().unwrap();
        assert_eq!(cleared.claude.mode, ClaudeMode::ClaudeCode);
        assert_eq!(s.secrets.get().unwrap(), None);
        assert_eq!(s.claude_env().unwrap().api_key, None);
    }

    #[test]
    fn the_key_is_not_read_in_claude_code_mode_and_bad_mcp_names_are_dropped() {
        let dir = tempfile::tempdir().unwrap();
        let mut s = state(dir.path());
        let store = Arc::new(keychain::MemoryStore::default());
        store.set("left-over-key").unwrap();
        s.secrets = store;
        assert_eq!(s.claude_env().unwrap().api_key, None);
        let mut next = s.settings().unwrap();
        next.local.understand_mcp_tools = vec!["mcp__docs__SearchDocs".into()];
        s.save_settings(next).unwrap();
        s.settings
            .lock()
            .unwrap()
            .local
            .understand_mcp_tools
            .push("mcp__fs__WriteFile".into());
        assert_eq!(s.understand_mcp_tools().unwrap(), ["mcp__docs__SearchDocs"]);
    }

    #[test]
    fn writing_finished_needs_an_existing_draft_and_scores() {
        let dir = tempfile::tempdir().unwrap();
        let s = state(dir.path());
        assert!(s.set_writing_finished("on-cities", true).is_err());
        assert!(s.set_writing_finished("../x", false).is_err());
        writing::save(&s.writing_dir(), "on-cities", "# On Cities\n\nwords").unwrap();
        let v = s.set_writing_finished("on-cities", true).unwrap();
        assert_eq!(v.points, 10);
        let list = s.list_writing().unwrap();
        assert!(list[0].finished);
    }
    #[test]
    fn delete_writing_removes_only_unfinished_drafts() {
        let dir = tempfile::tempdir().unwrap();
        let s = state(dir.path());
        writing::save(&s.writing_dir(), "on-cities", "# On Cities\n\nwords").unwrap();
        writing::save(&s.writing_dir(), "on-pubs", "# On Pubs\n\nwords").unwrap();
        s.set_writing_finished("on-cities", true).unwrap();
        assert!(s.delete_writing("on-cities").is_err());
        assert!(s.delete_writing("../x").is_err());
        s.delete_writing("on-pubs").unwrap();
        let names: Vec<String> = s
            .list_writing()
            .unwrap()
            .into_iter()
            .map(|w| w.name)
            .collect();
        assert_eq!(names, vec!["on-cities".to_string()]);
        assert!(s.delete_writing("on-pubs").is_err());
    }

    const PNG_1X1: [u8; 70] = [
        0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44,
        0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1f,
        0x15, 0xc4, 0x89, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x44, 0x41, 0x54, 0x78, 0xda, 0x63, 0x64,
        0x60, 0xf8, 0x5f, 0x0f, 0x00, 0x02, 0x87, 0x01, 0x80, 0xeb, 0x47, 0xba, 0x92, 0x00, 0x00,
        0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
    ];

    fn passed(output: &str) -> CheckResult {
        CheckResult {
            passed: true,
            items: Vec::new(),
            hint: None,
            output: output.into(),
            exit_code: Some(0),
            timed_out: false,
        }
    }

    fn read_patch() -> PagePatch {
        PagePatch {
            pos: 1.0,
            anchor: None,
            anchor_offset: 0.0,
            max: 1.0,
            read: true,
        }
    }
    const PAGE: &str = "rust-book/ch01-03-hello-cargo";

    /// Sets an activity up with a folder holding `files`.
    fn set_up(s: &AppState, id: &str, files: &[(&str, &str)]) -> PathBuf {
        let a = s.catalog.get(id).unwrap().clone();
        let folder = s.workspace.activity_dir(a.folder_name()).unwrap();
        for (rel, text) in files {
            let p = folder.join(rel);
            std::fs::create_dir_all(p.parent().unwrap()).unwrap();
            std::fs::write(p, text).unwrap();
        }
        std::fs::create_dir_all(&folder).unwrap();
        s.update(|p, _, _| {
            p.setup_done.insert(id.into(), folder.display().to_string());
            Ok(())
        })
        .unwrap();
        folder
    }

    fn done_patch(steps: Vec<u32>) -> ActivityPatch {
        ActivityPatch {
            done_add: steps,
            ..ActivityPatch::default()
        }
    }

    #[test]
    fn each_hook_records_exactly_once() {
        let dir = tempfile::tempdir().unwrap();
        let s = state(dir.path());
        set_up(&s, "rust-book", &[("src/main.rs", "fn main() {}\n")]);
        s.record_check("rust-book", 1, &passed("Hello, world!\n"));
        s.record_check(
            "rust-book",
            1,
            &CheckResult {
                passed: false,
                ..passed("nope")
            },
        );
        for _ in 0..2 {
            s.learning_set_activity("rust-book", done_patch(vec![1, 2]))
                .unwrap();
            s.learning_set_page(PAGE, read_patch()).unwrap();
            s.set_activity_done("rust-book", true).unwrap();
        }
        writing::save(&s.writing_dir(), "on-cities", "# On Cities\n\nThey hum.\n").unwrap();
        s.set_writing_finished("on-cities", true).unwrap();
        s.set_writing_finished("on-cities", true).unwrap();
        let j = s.journal_view().unwrap().journal;
        assert_eq!(j.sessions.len(), 1);
        let session = &j.sessions[0];
        assert_eq!(session.checks, 1);
        assert_eq!(session.steps["rust-book"], 2);
        assert_eq!(session.pages, [PAGE]);
        assert_eq!(session.finished, ["rust-book"]);
        assert_eq!(session.writing, ["on-cities"]);
        assert_eq!(session.built, ["rust-book", "writing:on-cities"]);
        let keys: Vec<&str> = j.built.iter().map(|e| e.key.as_str()).collect();
        assert_eq!(keys, ["rust-book", "writing:on-cities"]);
        let book = &j.built[0];
        assert_eq!(book.kind, "program");
        assert_eq!(book.title, "Hello, Cargo");
        assert!(!book.backfilled);
        assert_eq!(book.code.as_ref().unwrap().text, "fn main() {}\n");
        assert_eq!(book.output.as_deref(), Some("Hello, world!"));
        assert_eq!(j.outputs["rust-book"].step, 1);
        assert_eq!(j.built[1].kind, "essay");
        // Removing a mark lowers this session's count; un-finishing keeps the entry.
        let removed = ActivityPatch {
            done_remove: vec![1],
            ..ActivityPatch::default()
        };
        s.learning_set_activity("rust-book", removed).unwrap();
        s.set_activity_done("rust-book", false).unwrap();
        let j = s.journal_view().unwrap().journal;
        assert_eq!(j.sessions[0].steps["rust-book"], 1);
        assert_eq!(j.built.len(), 2);
        // Saved to disk.
        let saved = journal::load(&dir.path().join("data/journal.json")).journal;
        assert_eq!(saved, j);
    }

    #[test]
    fn finishing_preparation_adds_nothing_to_built() {
        let dir = tempfile::tempdir().unwrap();
        let s = state(dir.path());
        s.set_activity_done("repair-01-safety", true).unwrap();
        let j = s.journal_view().unwrap().journal;
        assert!(j.built.is_empty());
        assert_eq!(j.sessions[0].finished, ["repair-01-safety"]);
        assert!(j.sessions[0].built.is_empty());
    }
    #[test]
    fn a_step_with_built_makes_its_entry_when_it_passes() {
        let dir = tempfile::tempdir().unwrap();
        let mut s = state(dir.path());
        s.catalog
            .activities
            .iter_mut()
            .find(|a| a.id == "rust-book-ch3")
            .unwrap()
            .steps[3]
            .built = Some(crate::catalog::BuiltSpec {
            title: Some("Square numbers".into()),
            kind: Some(crate::catalog::BuiltKind::Program),
            capture: Some(crate::catalog::Capture {
                file: Some("src/main.rs".into()),
                output: true,
                ..Default::default()
            }),
            ..Default::default()
        });
        set_up(
            &s,
            "rust-book-ch3",
            &[("src/main.rs", "fn main() { /* squares */ }\n")],
        );
        s.record_check("rust-book-ch3", 4, &passed("1\n4\n9\n"));
        let j = s.journal_view().unwrap().journal;
        assert_eq!(j.built.len(), 1);
        let e = &j.built[0];
        assert_eq!(
            (e.key.as_str(), e.title.as_str()),
            ("rust-book-ch3#4", "Square numbers")
        );
        assert_eq!(e.output.as_deref(), Some("1\n4\n9"));
        assert!(e.code.as_ref().unwrap().text.contains("squares"));
        assert_eq!(j.sessions[0].built, ["rust-book-ch3#4"]);
    }

    #[test]
    fn commands_succeed_when_the_journal_is_unreadable_or_cannot_be_saved() {
        let run = |s: &AppState| {
            set_up(s, "rust-book", &[]);
            s.record_check("rust-book", 1, &passed("ok"));
            let a = s
                .learning_set_activity("rust-book", done_patch(vec![1]))
                .unwrap();
            assert!(a.done_steps.contains(&1));
            assert!(s.learning_set_page(PAGE, read_patch()).unwrap().read);
            assert!(s
                .set_activity_done("rust-book", true)
                .unwrap()
                .progress
                .completed
                .contains("rust-book"));
            writing::save(&s.writing_dir(), "on-cities", "# On Cities\n\nx\n").unwrap();
            assert_eq!(
                s.set_writing_finished("on-cities", true).unwrap().points,
                20
            );
        };
        // Unreadable: a folder where the file should be.
        let dir = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(dir.path().join("data/journal.json")).unwrap();
        let s = state(dir.path());
        assert!(!s.journal_writable);
        run(&s);
        let view = s.journal_view().unwrap();
        assert!(!view.writable && view.journal.sessions.is_empty());
        assert_eq!(
            s.update_journal(|_| Ok(())).unwrap_err(),
            journal::NOT_WRITABLE
        );
        // Writable, but every save fails: logged once, kept for the frontend.
        let dir = tempfile::tempdir().unwrap();
        let mut s = state(dir.path());
        std::fs::write(dir.path().join("blocker"), "a file").unwrap();
        s.journal_path = dir.path().join("blocker/journal.json");
        run(&s);
        let view = s.journal_view().unwrap();
        assert!(view.writable);
        assert!(view.journal.sessions.is_empty());
        assert!(view.save_error.is_some());
        assert!(s.journal_error_reported.load(Ordering::SeqCst));
    }

    #[test]
    fn hooks_on_two_threads_never_deadlock() {
        let dir = tempfile::tempdir().unwrap();
        let s = state(dir.path());
        set_up(&s, "rust-book", &[("src/main.rs", "fn main() {}\n")]);
        std::thread::scope(|scope| {
            for t in 0..2u32 {
                let s = &s;
                scope.spawn(move || {
                    for i in 0..15u32 {
                        let step = (i + t) % 4 + 1;
                        s.learning_set_activity("rust-book", done_patch(vec![step]))
                            .unwrap();
                        s.learning_set_page(PAGE, read_patch()).unwrap();
                        s.set_activity_done("rust-book", i % 2 == 0).unwrap();
                        s.record_check("rust-book", 1, &passed("ok"));
                        s.journal_view().unwrap();
                        s.view().unwrap();
                    }
                });
            }
        });
        let j = s.journal_view().unwrap().journal;
        assert_eq!(j.sessions[0].checks, 30);
    }

    #[test]
    fn the_journal_changes_no_points() {
        let dir = tempfile::tempdir().unwrap();
        let s = state(dir.path());
        s.set_activity_done("bandit", true).unwrap();
        let before = s.view().unwrap();
        s.update_journal(|j| {
            for i in 0..500u64 {
                let at = 1_800_000_000_000 + i * 3_600_000;
                journal::record(
                    j,
                    Event::Finished {
                        activity: "rust-book".into(),
                    },
                    at,
                );
                journal::record(
                    j,
                    Event::Step {
                        activity: "rustlings".into(),
                        added: 6,
                    },
                    at,
                );
                journal::record(j, Event::Check, at);
            }
            j.skill_floor.insert("rust".into(), 5);
            Ok(())
        })
        .unwrap();
        let after = s.view().unwrap();
        assert_eq!(after.points, before.points);
        assert_eq!(after.unlocked, before.unlocked);
        assert_eq!(after.progress, before.progress);
    }

    #[test]
    fn a_new_journal_is_backfilled_once_from_existing_progress() {
        let dir = tempfile::tempdir().unwrap();
        let mut p = Progress::default();
        p.completed.insert("bandit".into());
        progress::save(&dir.path().join("data/progress.json"), &p).unwrap();
        let s = state(dir.path());
        let j = s.journal_view().unwrap().journal;
        assert!(j.created > 0 && j.backfill_label.starts_with("Before "));
        assert_eq!(j.built.len(), 1);
        assert!(j.built[0].backfilled && j.built[0].key == "bandit");
        assert!(j.sessions.is_empty());
        // The next start reads it back unchanged.
        let again = state(dir.path()).journal_view().unwrap().journal;
        assert_eq!(again, j);
    }

    #[test]
    fn extras_are_revealed_once_and_only_bonus_ones_are_done() {
        let dir = tempfile::tempdir().unwrap();
        let mut s = state(dir.path());
        let book = s
            .catalog
            .activities
            .iter_mut()
            .find(|a| a.id == "rust-book")
            .unwrap();
        for (id, kind) in [("count", ExtraKind::Bonus), ("idea", ExtraKind::Idea)] {
            book.extras.push(crate::catalog::ExtraDef {
                id: id.into(),
                after_step: 1,
                kind,
                title: "x".into(),
                text: "x".into(),
                read: None,
                activity: None,
            });
        }
        assert_eq!(
            s.reveal_extra("rust-book", "nope").unwrap_err(),
            "unknown extra"
        );
        assert_eq!(
            s.reveal_extra("nope", "count").unwrap_err(),
            "unknown extra"
        );
        assert_eq!(
            s.extra_done("rust-book", "count", true).unwrap_err(),
            "this extra is not revealed"
        );
        s.update_journal(|j| {
            j.surprise.since = 4;
            Ok(())
        })
        .unwrap();
        let first = s.reveal_extra("rust-book", "count").unwrap();
        assert!(first.revealed > 0 && !first.done);
        let second = s.reveal_extra("rust-book", "count").unwrap();
        assert_eq!(first, second);
        let j = s.journal_view().unwrap().journal;
        assert_eq!(j.surprise.since, 0);
        assert_eq!(j.sessions[0].extras, ["rust-book/count"]);
        assert!(s.extra_done("rust-book", "count", true).unwrap().done);
        s.extra_done("rust-book", "count", true).unwrap();
        let j = s.journal_view().unwrap().journal;
        assert_eq!(j.sessions[0].extras_done, ["rust-book/count"]);
        assert!(!s.extra_done("rust-book", "count", false).unwrap().done);
        assert!(s.journal_view().unwrap().journal.sessions[0]
            .extras_done
            .is_empty());
        s.reveal_extra("rust-book", "idea").unwrap();
        assert!(s.extra_done("rust-book", "idea", true).is_err());
    }

    #[test]
    fn seen_keys_go_through_the_journal() {
        let dir = tempfile::tempdir().unwrap();
        let s = state(dir.path());
        s.update_journal(|j| journal::mark_seen(j, "pause", "1800000000000:4"))
            .unwrap();
        assert_eq!(
            s.update_journal(|j| journal::mark_seen(j, "pause", "soon"))
                .unwrap_err(),
            "bad seen key"
        );
        let j = state(dir.path()).journal_view().unwrap().journal;
        assert_eq!(j.seen.pause_answered.as_deref(), Some("1800000000000:4"));
    }

    #[test]
    fn photos_are_checked_resized_and_returned_as_data_urls() {
        let dir = tempfile::tempdir().unwrap();
        let s = state(dir.path());
        s.set_activity_done("bandit", true).unwrap();
        let png = dir.path().join("photo.PNG");
        std::fs::write(&png, PNG_1X1).unwrap();
        let txt = dir.path().join("photo.txt");
        std::fs::write(&txt, "x").unwrap();
        assert_eq!(
            s.set_built_photo("nope", &png).unwrap_err(),
            journal::NO_ENTRY
        );
        for bad in [
            txt.clone(),
            PathBuf::from("photo.png"),
            dir.path().join("missing.png"),
            dir.path().to_path_buf(),
        ] {
            assert_eq!(
                s.set_built_photo("bandit", &bad).unwrap_err(),
                BAD_PHOTO,
                "{bad:?}"
            );
        }
        assert_eq!(s.built_photo("bandit").unwrap_err(), "no photo");
        if !Path::new("/usr/bin/sips").exists() {
            return;
        }
        let e = s.set_built_photo("bandit", &png).unwrap();
        let name = e.photo.unwrap();
        assert!(journal::photo_name_ok(&name), "{name}");
        assert!(dir.path().join("data/built").join(&name).is_file());
        let url = s.built_photo("bandit").unwrap();
        assert!(
            url.starts_with("data:image/jpeg;base64,/9j/"),
            "{}",
            &url[..40]
        );
        // A replaced photo's file goes.
        std::thread::sleep(std::time::Duration::from_millis(3));
        let second = s.set_built_photo("bandit", &png).unwrap().photo.unwrap();
        assert_ne!(second, name);
        assert!(dir.path().join("data/built").join(&second).is_file());
        assert!(!dir.path().join("data/built").join(&name).exists());
        // A file sips cannot read says so.
        let fake = dir.path().join("fake.jpg");
        std::fs::write(&fake, "not an image").unwrap();
        assert!(s
            .set_built_photo("bandit", &fake)
            .unwrap_err()
            .starts_with("Couldn't use that photo"));
    }

    #[test]
    fn base64_matches_the_standard() {
        for (input, want) in [
            ("", ""),
            ("f", "Zg=="),
            ("fo", "Zm8="),
            ("foo", "Zm9v"),
            ("foob", "Zm9vYg=="),
            ("fooba", "Zm9vYmE="),
            ("foobar", "Zm9vYmFy"),
        ] {
            assert_eq!(base64(input.as_bytes()), want);
        }
    }

    #[test]
    fn display_path_shows_home_as_a_tilde() {
        let home = Path::new("/home/me");
        assert_eq!(
            display_path_in("/home/me/HobbyHub/activities/x", home),
            "~/HobbyHub/activities/x"
        );
        assert_eq!(display_path_in("/home/me", home), "~");
        assert_eq!(display_path_in("/home/me2/x", home), "/home/me2/x");
        assert_eq!(display_path_in("/srv/HobbyHub", home), "/srv/HobbyHub");
        assert_eq!(display_path_in("relative/x", home), "relative/x");
        let dir = tempfile::tempdir().unwrap();
        let s = state(dir.path());
        assert_eq!(s.home(), dir.path());
        let inside = dir.path().join("HobbyHub/activities/rust-book");
        assert_eq!(
            display_path_in(&inside.display().to_string(), s.home()),
            "~/HobbyHub/activities/rust-book"
        );
    }
}
