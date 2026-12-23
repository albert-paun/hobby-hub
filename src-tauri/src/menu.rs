//! The app's menu bar: Tauri's default menu, except that Undo, Redo and
//! Select All are custom items. Both webviews are child views that decline
//! `performKeyEquivalent:`, so the menu acts on Cmd+Z, Cmd+Shift+Z and Cmd+A
//! before the page sees the key. The custom items send the command to the
//! page, which routes it to the focused code editor or terminal, or hands it
//! back through `edit_native` to the native first responder, which is what
//! the predefined items did. Cut, Copy and Paste stay predefined, and there
//! is no Find item, so Cmd+F keeps reaching the page.

use tauri::menu::{AboutMetadata, IsMenuItem, Menu, MenuItem, PredefinedMenuItem, Submenu};
use tauri::{AppHandle, Emitter, Manager, Wry};

const UNDO: &str = "edit.undo";
const REDO: &str = "edit.redo";
const SELECT_ALL: &str = "edit.select_all";
/// Quit is custom so the page can save first (see `quit.rs`).
pub const QUIT: &str = "app.quit";

/// One entry of the Edit submenu.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum EditEntry {
    Custom {
        id: &'static str,
        label: &'static str,
        accelerator: &'static str,
    },
    Separator,
    Cut,
    Copy,
    Paste,
}

const EDIT_ENTRIES: &[EditEntry] = &[
    EditEntry::Custom {
        id: UNDO,
        label: "Undo",
        accelerator: "CmdOrCtrl+Z",
    },
    EditEntry::Custom {
        id: REDO,
        label: "Redo",
        accelerator: "CmdOrCtrl+Shift+Z",
    },
    EditEntry::Separator,
    EditEntry::Cut,
    EditEntry::Copy,
    EditEntry::Paste,
    EditEntry::Custom {
        id: SELECT_ALL,
        label: "Select All",
        accelerator: "CmdOrCtrl+A",
    },
];

/// The page's edit command for a menu item id.
pub fn edit_command_for(id: &str) -> Option<&'static str> {
    match id {
        UNDO => Some("undo"),
        REDO => Some("redo"),
        SELECT_ALL => Some("selectAll"),
        _ => None,
    }
}

/// Accepts only the three commands the native fallback knows.
pub fn parse_edit(cmd: &str) -> Result<&'static str, String> {
    match cmd {
        "undo" => Ok("undo"),
        "redo" => Ok("redo"),
        "selectAll" => Ok("selectAll"),
        _ => Err("unknown edit command".into()),
    }
}

fn edit_submenu(app: &AppHandle) -> tauri::Result<Submenu<Wry>> {
    let edit = Submenu::new(app, "Edit", true)?;
    for entry in EDIT_ENTRIES {
        match *entry {
            EditEntry::Custom {
                id,
                label,
                accelerator,
            } => edit.append(&MenuItem::with_id(app, id, label, true, Some(accelerator))?)?,
            EditEntry::Separator => edit.append(&PredefinedMenuItem::separator(app)?)?,
            EditEntry::Cut => edit.append(&PredefinedMenuItem::cut(app, None)?)?,
            EditEntry::Copy => edit.append(&PredefinedMenuItem::copy(app, None)?)?,
            EditEntry::Paste => edit.append(&PredefinedMenuItem::paste(app, None)?)?,
        }
    }
    Ok(edit)
}

fn quit_item(app: &AppHandle, name: &str) -> tauri::Result<MenuItem<Wry>> {
    MenuItem::with_id(app, QUIT, format!("Quit {name}"), true, Some("CmdOrCtrl+Q"))
}

/// Tauri's default menu (tauri 2.13 `Menu::default`) with the Edit submenu
/// above and a custom Quit item.
pub fn build(app: &AppHandle) -> tauri::Result<Menu<Wry>> {
    let pkg_info = app.package_info();
    let config = app.config();
    let about_metadata = AboutMetadata {
        name: Some(pkg_info.name.clone()),
        version: Some(pkg_info.version.to_string()),
        copyright: config.bundle.copyright.clone(),
        authors: config.bundle.publisher.clone().map(|p| vec![p]),
        ..Default::default()
    };
    let window_menu = Submenu::with_items(
        app,
        "Window",
        true,
        &[
            &PredefinedMenuItem::minimize(app, None)?,
            &PredefinedMenuItem::maximize(app, None)?,
            #[cfg(target_os = "macos")]
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::close_window(app, None)?,
        ],
    )?;
    let help_menu = Submenu::with_items(
        app,
        "Help",
        true,
        &[
            #[cfg(not(target_os = "macos"))]
            &PredefinedMenuItem::about(app, None, Some(about_metadata.clone()))?,
        ] as &[&dyn IsMenuItem<Wry>],
    )?;
    Menu::with_items(
        app,
        &[
            #[cfg(target_os = "macos")]
            &Submenu::with_items(
                app,
                pkg_info.name.clone(),
                true,
                &[
                    &PredefinedMenuItem::about(app, None, Some(about_metadata))?,
                    &PredefinedMenuItem::separator(app)?,
                    &PredefinedMenuItem::services(app, None)?,
                    &PredefinedMenuItem::separator(app)?,
                    &PredefinedMenuItem::hide(app, None)?,
                    &PredefinedMenuItem::hide_others(app, None)?,
                    &PredefinedMenuItem::separator(app)?,
                    &quit_item(app, &pkg_info.name)?,
                ],
            )?,
            &Submenu::with_items(
                app,
                "File",
                true,
                &[
                    &PredefinedMenuItem::close_window(app, None)?,
                    #[cfg(not(target_os = "macos"))]
                    &quit_item(app, &pkg_info.name)?,
                ],
            )?,
            &edit_submenu(app)?,
            #[cfg(target_os = "macos")]
            &Submenu::with_items(
                app,
                "View",
                true,
                &[&PredefinedMenuItem::fullscreen(app, None)?],
            )?,
            &window_menu,
            &help_menu,
        ],
    )
}

/// Menu events: Quit asks the page to save first; edit items go to the
/// page, or with no page straight to the native first responder. Unknown ids
/// are ignored.
pub fn handle(app: &AppHandle, id: &str) {
    if id == QUIT {
        crate::quit::request(app);
        return;
    }
    let Some(cmd) = edit_command_for(id) else {
        return;
    };
    let sent =
        app.get_webview("main").is_some() && app.emit_to("main", "edit-command", cmd).is_ok();
    if !sent {
        send_native(cmd);
    }
}

/// The page hands a command it does not own back to the native first
/// responder: the docs webview, or a focused input or textarea.
#[tauri::command]
pub fn edit_native(app: AppHandle, cmd: String) -> Result<bool, String> {
    let cmd = parse_edit(&cmd)?;
    app.run_on_main_thread(move || send_native(cmd))
        .map_err(|e| e.to_string())?;
    Ok(true)
}

/// Sends the action to the key window's first responder, as the predefined
/// menu item does.
#[cfg(target_os = "macos")]
fn send_native(cmd: &str) {
    use objc2::{sel, MainThreadMarker};
    use objc2_app_kit::NSApplication;
    let Some(mtm) = MainThreadMarker::new() else {
        return;
    };
    let action = match cmd {
        "undo" => sel!(undo:),
        "redo" => sel!(redo:),
        "selectAll" => sel!(selectAll:),
        _ => return,
    };
    let app = NSApplication::sharedApplication(mtm);
    // SAFETY: on the main thread (checked by MainThreadMarker); a nil target
    // sends the action along the responder chain and a nil sender is allowed,
    // as for -[NSApplication sendAction:to:from:] from a menu item.
    unsafe { app.sendAction_to_from(action, None, None) };
}

#[cfg(not(target_os = "macos"))]
fn send_native(_cmd: &str) {}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn edit_items_map_to_page_commands() {
        assert_eq!(edit_command_for("edit.undo"), Some("undo"));
        assert_eq!(edit_command_for("edit.redo"), Some("redo"));
        assert_eq!(edit_command_for("edit.select_all"), Some("selectAll"));
    }

    #[test]
    fn other_ids_map_to_none() {
        for id in [
            "",
            "edit.find",
            "edit.copy",
            "app.quit",
            "undo",
            "EDIT.UNDO",
        ] {
            assert_eq!(edit_command_for(id), None, "{id}");
        }
    }

    #[test]
    fn edit_native_accepts_only_the_three_commands() {
        assert_eq!(parse_edit("undo"), Ok("undo"));
        assert_eq!(parse_edit("redo"), Ok("redo"));
        assert_eq!(parse_edit("selectAll"), Ok("selectAll"));
        for cmd in ["find", "copy", "paste", "cut", "", "selectall", "undo:"] {
            assert_eq!(
                parse_edit(cmd),
                Err("unknown edit command".to_string()),
                "{cmd}"
            );
        }
    }

    #[test]
    fn edit_menu_has_no_find_and_keeps_clipboard_items_predefined() {
        let labels: Vec<&str> = EDIT_ENTRIES
            .iter()
            .filter_map(|e| match e {
                EditEntry::Custom { label, .. } => Some(*label),
                _ => None,
            })
            .collect();
        assert_eq!(labels, ["Undo", "Redo", "Select All"]);
        assert!(!labels.iter().any(|l| l.to_lowercase().contains("find")));
        for predefined in [EditEntry::Cut, EditEntry::Copy, EditEntry::Paste] {
            assert!(EDIT_ENTRIES.contains(&predefined), "{predefined:?}");
        }
        // Every custom item is routed to the page.
        for entry in EDIT_ENTRIES {
            if let EditEntry::Custom { id, .. } = entry {
                assert!(edit_command_for(id).is_some(), "{id}");
            }
        }
    }

    #[test]
    fn edit_accelerators_are_the_standard_keys() {
        let accels: Vec<(&str, &str)> = EDIT_ENTRIES
            .iter()
            .filter_map(|e| match e {
                EditEntry::Custom {
                    id, accelerator, ..
                } => Some((*id, *accelerator)),
                _ => None,
            })
            .collect();
        assert_eq!(
            accels,
            [
                ("edit.undo", "CmdOrCtrl+Z"),
                ("edit.redo", "CmdOrCtrl+Shift+Z"),
                ("edit.select_all", "CmdOrCtrl+A"),
            ]
        );
    }
}
