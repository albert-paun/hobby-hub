# Tauri hello
A working Tauri v2 desktop app with one Rust command, `greet`.
- `src/index.html` and `src/main.js`: the page shown in the window.
- `src-tauri/src/lib.rs`: the Rust side. Functions marked
  `#[tauri::command]` can be called from the page with `invoke()`.
- `src-tauri/tauri.conf.json`: window size, title and app settings.
- `src-tauri/capabilities/default.json`: what the page is allowed to call.
1. `npm run tauri dev` builds the app (the first build takes a few minutes),
   prints `Hello from Hobby Hub!` and opens the window.
2. Edit a file: a moment after you stop typing, Tauri reloads the page or
   rebuilds the Rust side.
Docs: https://v2.tauri.app/develop/calling-rust/
