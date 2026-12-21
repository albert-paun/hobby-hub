//! File access for the workbench editor, always inside the workspace.
use std::fs;

use serde::Serialize;

use crate::paths::Workspace;

pub const MAX_FILE_BYTES: u64 = 2 * 1024 * 1024;
const HIDDEN: &[&str] = &[
    ".git",
    "target",
    "node_modules",
    ".venv",
    ".DS_Store",
    ".hobbyhub",
];

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct DirItem {
    pub name: String,
    /// Relative to the workspace root.
    pub path: String,
    pub is_dir: bool,
}

/// Folders first, then files, each alphabetical; build and dependency
/// folders are hidden.
pub fn list_dir(ws: &Workspace, path: &str) -> Result<Vec<DirItem>, String> {
    let dir = ws.resolve_inside(path)?;
    let entries = fs::read_dir(&dir).map_err(|e| format!("{path}: {e}"))?;
    let mut items = Vec::new();
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().into_owned();
        if HIDDEN.contains(&name.as_str()) {
            continue;
        }
        let real = dir.join(&name);
        // Symlinks that leave the workspace are not listed.
        let Ok(real) = ws.resolve_inside(&real) else {
            continue;
        };
        items.push(DirItem {
            is_dir: real.is_dir(),
            path: ws.relative(&dir.join(&name))?,
            name,
        });
    }
    items.sort_by(|a, b| b.is_dir.cmp(&a.is_dir).then_with(|| a.name.cmp(&b.name)));
    Ok(items)
}

pub fn read_file(ws: &Workspace, path: &str) -> Result<String, String> {
    let file = ws.resolve_inside(path)?;
    let meta = fs::metadata(&file).map_err(|e| format!("{path}: {e}"))?;
    if !meta.is_file() {
        return Err(format!("{path} is not a file"));
    }
    if meta.len() > MAX_FILE_BYTES {
        return Err(format!("{path} is over 2 MB, open it in another editor"));
    }
    let bytes = fs::read(&file).map_err(|e| format!("{path}: {e}"))?;
    String::from_utf8(bytes).map_err(|_| format!("{path} is not a text file"))
}

pub fn write_file(ws: &Workspace, path: &str, contents: &str) -> Result<(), String> {
    let file = ws.resolve_inside(path)?;
    if file.is_dir() {
        return Err(format!("{path} is a folder"));
    }
    if let Some(parent) = file.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("{path}: {e}"))?;
    }
    fs::write(&file, contents).map_err(|e| format!("{path}: {e}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ws() -> (tempfile::TempDir, Workspace) {
        let dir = tempfile::tempdir().unwrap();
        let ws = Workspace::new(dir.path().join("HobbyHub"));
        let a = ws.root.join("activities/rust-book");
        for d in [
            "src",
            "target/debug",
            ".git",
            "node_modules/x",
            ".hobbyhub/upstream.git",
        ] {
            fs::create_dir_all(a.join(d)).unwrap();
        }
        fs::write(a.join("Cargo.toml"), "[package]").unwrap();
        fs::write(a.join("src/main.rs"), "fn main() {}").unwrap();
        fs::write(a.join(".DS_Store"), "x").unwrap();
        fs::write(a.join(".gitignore"), "target/").unwrap();
        (dir, ws)
    }

    #[test]
    fn lists_folders_first_and_hides_noise() {
        let (_d, ws) = ws();
        let items = list_dir(&ws, "activities/rust-book").unwrap();
        let names: Vec<_> = items.iter().map(|i| i.name.as_str()).collect();
        assert_eq!(names, vec!["src", ".gitignore", "Cargo.toml"]);
        assert_eq!(items[0].path, "activities/rust-book/src");
        assert!(items[0].is_dir && !items[2].is_dir);
    }

    #[test]
    fn read_write_round_trip_and_limits() {
        let (_d, ws) = ws();
        let p = "activities/rust-book/src/main.rs";
        write_file(&ws, p, "fn main() { println!(\"é\"); }").unwrap();
        assert_eq!(read_file(&ws, p).unwrap(), "fn main() { println!(\"é\"); }");
        write_file(&ws, "activities/rust-book/src/new/mod.rs", "// new").unwrap();
        assert!(read_file(&ws, "activities/rust-book/src").is_err());
        assert!(write_file(&ws, "activities/rust-book/src", "x").is_err());
        let bin = ws.root.join("activities/rust-book/bin.dat");
        fs::write(&bin, [0xff, 0xfe, 0x00]).unwrap();
        assert!(read_file(&ws, "activities/rust-book/bin.dat")
            .unwrap_err()
            .contains("not a text file"));
        let big = ws.root.join("activities/rust-book/big.txt");
        fs::write(&big, vec![b'a'; MAX_FILE_BYTES as usize + 1]).unwrap();
        assert!(read_file(&ws, "activities/rust-book/big.txt").is_err());
    }

    #[test]
    fn nothing_outside_the_workspace() {
        let (dir, ws) = ws();
        fs::write(dir.path().join("secret.txt"), "s").unwrap();
        std::os::unix::fs::symlink(dir.path(), ws.root.join("activities/out")).unwrap();
        assert!(read_file(&ws, "../secret.txt").is_err());
        assert!(read_file(&ws, "activities/out/secret.txt").is_err());
        assert!(write_file(&ws, "../evil.txt", "x").is_err());
        assert!(write_file(&ws, "activities/out/evil.txt", "x").is_err());
        assert!(list_dir(&ws, "..").is_err());
        assert!(!dir.path().join("evil.txt").exists());
        let names: Vec<_> = list_dir(&ws, "activities")
            .unwrap()
            .into_iter()
            .map(|i| i.name)
            .collect();
        assert_eq!(names, vec!["rust-book"]);
    }
}
