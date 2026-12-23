pub mod aicheck;
pub mod books;
pub mod catalog;
pub mod checks;
pub mod claude;
pub mod clock;
pub mod commands;
pub mod content;
pub mod course;
pub mod env_path;
pub mod fs_cmds;
pub mod goodreads;
pub mod journal;
pub mod keychain;
pub mod learning;
pub mod maintainer;
pub mod menu;
pub mod migrate;
pub mod notify;
pub mod paths;
pub mod procs;
pub mod progress;
pub mod pty;
pub mod quit;
pub mod settings;
pub mod setup;
pub mod skills;
pub mod understand;
pub mod update;
pub mod webpane;
pub mod writing;

use tauri::{Manager, RunEvent, WindowEvent};

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .manage(webpane::WebPane::default())
        .menu(|app| {
            menu::build(app).or_else(|e| {
                eprintln!("Hobby Hub menu: {e}");
                tauri::menu::Menu::default(app)
            })
        })
        .on_menu_event(|app, e| menu::handle(app, e.id().as_ref()))
        .manage(quit::SharedQuitState::default())
        .manage(notify::Notify(notify::system_notifier()))
        // The close button and Cmd+W save first, like Cmd+Q.
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                quit::request(window.app_handle());
            }
        })
        .setup(|app| {
            let data_dir = app.path().app_data_dir()?;
            std::fs::create_dir_all(&data_dir)?;
            let home = dirs::home_dir().ok_or("could not find the home folder")?;
            let state = commands::AppState::new(
                catalog::load()?,
                books::load_seed()?,
                data_dir.join("progress.json"),
                data_dir.join("settings.json"),
                data_dir.join("learning.json"),
                data_dir.join("journal.json"),
                home.join("HobbyHub"),
            );
            app.manage(state);
            let exe = std::env::current_exe()?;
            app.manage(update::Updater::new(
                data_dir.join("updates"),
                update::managed_app(&exe, &home),
                update::current_build(),
            ));
            // Resolve the login-shell PATH early so the first terminal or
            // setup does not wait for it.
            std::thread::spawn(|| {
                env_path::resolved_path();
            });
            notify::clear_at_start(app.handle());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::get_settings,
            commands::save_settings,
            commands::get_catalog,
            commands::get_progress,
            commands::set_activity_done,
            commands::get_books,
            commands::set_book_finished,
            commands::set_current_graded,
            commands::list_writing,
            commands::load_writing,
            commands::save_writing,
            commands::delete_writing,
            commands::set_writing_finished,
            commands::get_setup_plan,
            commands::run_setup,
            commands::pty_spawn,
            commands::pty_write,
            commands::pty_resize,
            commands::pty_kill,
            commands::ws_list_dir,
            commands::ws_read_file,
            commands::ws_write_file,
            commands::understand_prepare,
            commands::understand_ask,
            commands::ai_cancel,
            commands::claude_status,
            commands::claude_set_api_key,
            commands::claude_clear_api_key,
            commands::claude_set_program,
            commands::run_check,
            commands::ai_check,
            commands::course_open,
            commands::course_fork,
            commands::course_comment,
            commands::course_open_pr,
            commands::course_request_review,
            commands::suggest_books,
            commands::add_book,
            commands::content_index,
            commands::content_page,
            commands::content_licence,
            commands::learning_get,
            commands::learning_set_page,
            commands::learning_set_activity,
            commands::learning_import,
            commands::journal_get,
            commands::journal_tick,
            commands::journal_set_goal,
            commands::journal_reveal_extra,
            commands::journal_extra_done,
            commands::journal_seen,
            commands::journal_skill_floor,
            commands::built_set_photo,
            commands::built_set_link,
            commands::built_set_note,
            commands::built_hide,
            commands::built_photo,
            commands::display_path,
            webpane::web_pane_open,
            webpane::web_pane_bounds,
            webpane::web_pane_show,
            webpane::web_pane_hide,
            webpane::web_pane_back,
            webpane::web_pane_reload,
            webpane::web_pane_close,
            menu::edit_native,
            quit::quit_ready,
            quit::quit_cancel,
            notify::notify_status,
            notify::notify_authorize,
            notify::notify_schedule,
            notify::notify_clear,
            notify::dock_badge_set,
            commands::update_status,
            commands::update_restart,
        ])
        .build(tauri::generate_context!())
        .expect("error while building Hobby Hub")
        // Nothing keeps running after the window closes: terminals, setup
        // steps and Claude runs are killed here. A published update is
        // installed on the way out, so the next start runs it.
        .run(|app, event| {
            if let RunEvent::Exit = event {
                if let Some(state) = app.try_state::<commands::AppState>() {
                    state.kill_children();
                }
                if let Some(updater) = app.try_state::<update::Updater>() {
                    if let Err(e) = updater.install_pending() {
                        eprintln!("Hobby Hub update not installed: {e}");
                    }
                }
            }
        });
}
