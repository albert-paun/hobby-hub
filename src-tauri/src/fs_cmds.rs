//! File access for the workbench editor, always inside the workspace.
use std::fs;
use std::io::Write;

use serde::Serialize;
use sha2::{Digest, Sha256};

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

/// Writes `contents` in place (watchers rely on in-place writes).
///
/// With `base` (the SHA-256 of the text the editor last read or wrote), the
/// file is written only if it still has that hash, so a change made on disk
/// is never overwritten. With `create_new`, an existing file is never touched.
pub fn write_file(
    ws: &Workspace,
    path: &str,
    contents: &str,
    base: Option<&str>,
    create_new: bool,
) -> Result<(), String> {
    if let Some(base) = base {
        if base.len() != 64 || !base.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f')) {
            return Err("bad base".into());
        }
        if create_new {
            return Err("bad write request".into());
        }
    }
    let file = ws.resolve_inside(path)?;
    if file.is_dir() {
        return Err(format!("{path} is a folder"));
    }
    if let Some(base) = base {
        let bytes = match fs::read(&file) {
            Ok(bytes) => bytes,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                return Err("deleted on disk".into())
            }
            Err(e) => return Err(format!("{path}: {e}")),
        };
        if sha256_hex(&bytes) != base {
            return Err("changed on disk".into());
        }
    }
    if let Some(parent) = file.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("{path}: {e}"))?;
    }
    if create_new {
        let name = file
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_else(|| path.to_string());
        let mut f = fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&file)
            .map_err(|e| match e.kind() {
                std::io::ErrorKind::AlreadyExists => format!("{name} already exists"),
                _ => format!("{path}: {e}"),
            })?;
        return f
            .write_all(contents.as_bytes())
            .map_err(|e| format!("{path}: {e}"));
    }
    fs::write(&file, contents).map_err(|e| format!("{path}: {e}"))
}

fn sha256_hex(bytes: &[u8]) -> String {
    Sha256::digest(bytes)
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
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
        write_file(&ws, p, "fn main() { println!(\"é\"); }", None, false).unwrap();
        assert_eq!(read_file(&ws, p).unwrap(), "fn main() { println!(\"é\"); }");
        write_file(
            &ws,
            "activities/rust-book/src/new/mod.rs",
            "// new",
            None,
            false,
        )
        .unwrap();
        assert!(read_file(&ws, "activities/rust-book/src").is_err());
        assert!(write_file(&ws, "activities/rust-book/src", "x", None, false).is_err());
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
        assert!(write_file(&ws, "../evil.txt", "x", None, false).is_err());
        assert!(write_file(&ws, "activities/out/evil.txt", "x", None, false).is_err());
        assert!(list_dir(&ws, "..").is_err());
        assert!(!dir.path().join("evil.txt").exists());
        let names: Vec<_> = list_dir(&ws, "activities")
            .unwrap()
            .into_iter()
            .map(|i| i.name)
            .collect();
        assert_eq!(names, vec!["rust-book"]);
    }

    #[test]
    fn base_guards_against_changes_on_disk() {
        let (_d, ws) = ws();
        let p = "activities/rust-book/src/main.rs";
        let file = ws.root.join(p);
        let base = sha256_hex(b"fn main() {}");
        write_file(&ws, p, "fn main() { 1; }", Some(&base), false).unwrap();
        assert_eq!(fs::read_to_string(&file).unwrap(), "fn main() { 1; }");
        // The base is now stale: nothing is written.
        assert_eq!(
            write_file(&ws, p, "stale", Some(&base), false).unwrap_err(),
            "changed on disk"
        );
        assert_eq!(fs::read_to_string(&file).unwrap(), "fn main() { 1; }");
        fs::remove_file(&file).unwrap();
        assert_eq!(
            write_file(&ws, p, "gone", Some(&base), false).unwrap_err(),
            "deleted on disk"
        );
        assert!(!file.exists());
    }

    #[test]
    fn bad_base_and_bad_requests_are_rejected() {
        let (_d, ws) = ws();
        let p = "activities/rust-book/src/main.rs";
        let upper = sha256_hex(b"fn main() {}").to_uppercase();
        for base in ["", "abc", upper.as_str(), &"g".repeat(64)] {
            assert_eq!(
                write_file(&ws, p, "x", Some(base), false).unwrap_err(),
                "bad base"
            );
        }
        let base = sha256_hex(b"fn main() {}");
        assert_eq!(
            write_file(&ws, p, "x", Some(&base), true).unwrap_err(),
            "bad write request"
        );
        assert_eq!(read_file(&ws, p).unwrap(), "fn main() {}");
    }

    #[test]
    fn create_new_never_touches_an_existing_file() {
        let (_d, ws) = ws();
        let p = "activities/rust-book/src/main.rs";
        assert_eq!(
            write_file(&ws, p, "", None, true).unwrap_err(),
            "main.rs already exists"
        );
        assert_eq!(read_file(&ws, p).unwrap(), "fn main() {}");
        let q = "activities/rust-book/src/lib.rs";
        write_file(&ws, q, "", None, true).unwrap();
        assert_eq!(read_file(&ws, q).unwrap(), "");
    }
}
