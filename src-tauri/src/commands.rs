//! Tauri commands and the shared app state. The `apply_*` functions hold the
//! rules so they can be tested without a running app.

use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use serde::Serialize;
use tauri::ipc::Channel;
use tauri::State;

use crate::aicheck::{self, Feedback};
use crate::books::{self, Book, GradedReader, Library, Suggestion};
use crate::catalog::{Activity, Catalog, StepCheck};
use crate::checks::{self, CheckResult};
use crate::claude::{self, AiEvent, ClaudeEnv, ClaudeStatus};
use crate::course::{self, CourseView};
use crate::fs_cmds::{self, DirItem};
use crate::keychain::{self, KeychainStore, SecretStore};
use crate::paths::Workspace;
use crate::procs::{self, Children};
use crate::progress::{self, Progress};
use crate::pty::{PtyEvent, PtyManager};
use crate::settings::{self, ClaudeMode, Settings};
use crate::setup::{self, ChildRegistry, SetupEvent, SetupPlan};
use crate::understand::{self, Mode, Target, TargetInput, Targets};
use crate::update::{UpdateStatus, Updater};
use crate::{content, env_path, maintainer, writing};

/// The first course activity; its setup makes the course folder.
const COURSE_START: &str = "course-01-fork";

pub struct AppState {
    pub catalog: Catalog,
    pub library: Library,
    pub progress_path: PathBuf,
    pub progress: Mutex<Progress>,
    pub settings_path: PathBuf,
    pub settings: Mutex<Settings>,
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
        workspace_root: PathBuf,
    ) -> Self {
        let progress = match progress::load(&progress_path) {
            Ok(p) => p,
            Err(e) => {
                let mut backup = progress_path.as_os_str().to_owned();
                backup.push(".corrupt");
                eprintln!("hobby-hub: could not read progress ({e}); moved it aside");
                let _ = std::fs::rename(&progress_path, PathBuf::from(backup));
                Progress::default()
            }
        };
        AppState {
            catalog,
            library,
            progress_path,
            progress: Mutex::new(progress),
            settings: Mutex::new(settings::load_or_move_aside(&settings_path)),
            settings_path,
            secrets: Arc::new(KeychainStore::default()),
            workspace: Workspace::new(workspace_root),
            ptys: PtyManager::default(),
            setup_children: ChildRegistry::default(),
            runs: Children::default(),
            targets: Targets::default(),
            course_lock: Arc::default(),
        }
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
        self.update(|p, _, _| {
            if finished {
                p.finished_writing.insert(name.to_string());
            } else {
                p.finished_writing.remove(name);
            }
            Ok(())
        })
    }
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
    state.update(|p, c, l| apply_activity_done(p, c, l, &id, done))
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
#[tauri::command]
pub async fn run_setup(
    state: State<'_, AppState>,
    id: String,
    on_event: Channel<SetupEvent>,
) -> Result<ProgressView, String> {
    let activity = state.unlocked_activity(&id)?;
    let ws = state.ensure_workspace()?.clone();
    let children = state.setup_children.clone();
    let folder = tauri::async_runtime::spawn_blocking(move || {
        let send = |e: SetupEvent| {
            let _ = on_event.send(e);
        };
        setup::run(&activity, &ws, env_path::resolved_path(), &children, &send)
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
) -> Result<(), String> {
    fs_cmds::write_file(state.ensure_workspace()?, &path, &contents)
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
    let (_, folder, check) = state.step_check(&activity_id, step)?;
    let runs = state.runs.clone();
    tauri::async_runtime::spawn_blocking(move || {
        checks::run(
            &check,
            &folder,
            env_path::resolved_path(),
            &runs,
            Some(&run_id),
        )
    })
    .await
    .map_err(|e| e.to_string())?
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
            dir.join("HobbyHub"),
        )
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
        assert_eq!(v.points, 60);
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
            .step_check("rust-book", 1)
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
        let (a, f, c) = s.step_check("rust-book", 1).unwrap();
        assert_eq!((a.id.as_str(), f), ("rust-book", folder));
        assert_eq!(c.argv, ["cargo", "run", "--quiet"]);
        for step in [0, 2, 99] {
            assert!(s
                .step_check("rust-book", step)
                .unwrap_err()
                .contains("has no check"));
        }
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
}
