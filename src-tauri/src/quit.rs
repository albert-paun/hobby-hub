//! Save before quitting. Cmd+Q (the custom Quit item) and the window's close
//! button ask the page to save first by emitting `app-quit-requested`. The
//! page answers with `quit_ready` (everything saved, or the learner chose to
//! quit without saving) or `quit_cancel` (a save failed and the learner is
//! asked). With no answer in 5 s the app quits anyway.
//!
//! Dock Quit and logout send `terminate:`, which tao does not let the app
//! delay, so they are not covered here.

use std::sync::Mutex;
use std::time::Duration;

use tauri::{AppHandle, Emitter, Manager};

const ANSWER_TIMEOUT: Duration = Duration::from_secs(5);

#[derive(Debug, Default)]
pub struct QuitState {
    pending: bool,
    generation: u64,
}

impl QuitState {
    /// Starts a quit request. `None` when one is already pending; otherwise
    /// the generation the timeout must still see to quit.
    pub fn begin(&mut self) -> Option<u64> {
        if self.pending {
            return None;
        }
        self.pending = true;
        self.generation += 1;
        Some(self.generation)
    }

    /// The page answered "not yet": a later request starts afresh and the
    /// running timeout no longer quits.
    pub fn cancel(&mut self) {
        self.pending = false;
        self.generation += 1;
    }

    /// Whether the timeout started at `generation` should quit.
    pub fn timed_out(&self, generation: u64) -> bool {
        self.pending && self.generation == generation
    }
}

pub type SharedQuitState = Mutex<QuitState>;

/// Asks the page to save, then quits on its answer or after 5 s.
pub fn request(app: &AppHandle) {
    let Some(state) = app.try_state::<SharedQuitState>() else {
        app.exit(0);
        return;
    };
    let Some(generation) = state.lock().unwrap_or_else(|e| e.into_inner()).begin() else {
        return;
    };
    let sent =
        app.get_webview("main").is_some() && app.emit_to("main", "app-quit-requested", ()).is_ok();
    if !sent {
        app.exit(0);
        return;
    }
    let app = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(ANSWER_TIMEOUT);
        let quit = app
            .try_state::<SharedQuitState>()
            .map(|s| {
                s.lock()
                    .unwrap_or_else(|e| e.into_inner())
                    .timed_out(generation)
            })
            .unwrap_or(true);
        if quit {
            app.exit(0);
        }
    });
}

#[tauri::command]
pub fn quit_ready(app: AppHandle) {
    app.exit(0);
}

#[tauri::command]
pub fn quit_cancel(state: tauri::State<'_, SharedQuitState>) {
    state.lock().unwrap_or_else(|e| e.into_inner()).cancel();
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_second_request_while_pending_is_ignored() {
        let mut q = QuitState::default();
        let g = q.begin().unwrap();
        assert_eq!(q.begin(), None);
        assert!(q.timed_out(g));
    }

    #[test]
    fn cancel_stops_the_running_timeout() {
        let mut q = QuitState::default();
        let g = q.begin().unwrap();
        q.cancel();
        assert!(!q.timed_out(g));
        // A new request gets a new generation; the old timeout stays inert.
        let g2 = q.begin().unwrap();
        assert_ne!(g, g2);
        assert!(!q.timed_out(g));
        assert!(q.timed_out(g2));
    }

    #[test]
    fn nothing_times_out_without_a_request() {
        let q = QuitState::default();
        assert!(!q.timed_out(0));
    }
}
