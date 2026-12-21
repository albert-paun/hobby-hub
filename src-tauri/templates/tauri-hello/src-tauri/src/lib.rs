/// `#[tauri::command]` makes this function callable from the page with
/// `invoke("greet", { name })`.
#[tauri::command]
fn greet(name: &str) -> String {
    format!("Hello, {name}! This text came from Rust.")
}

// TODO: add your own #[tauri::command] functions here.

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    println!("Hello from Hobby Hub!");
    tauri::Builder::default()
        // Only commands listed here can be called from the page.
        .invoke_handler(tauri::generate_handler![greet])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
