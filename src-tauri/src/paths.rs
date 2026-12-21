//! The Hobby Hub workspace (`~/HobbyHub` in the app, a tempdir in tests).
//! Every path the frontend sends goes through `resolve_inside`, so nothing
//! can read or write outside the workspace.
use std::fs;
use std::path::{Component, Path, PathBuf};

#[derive(Debug, Clone)]
pub struct Workspace {
    pub root: PathBuf,
}

/// Ids and slugs are `^[a-z0-9-]+$`, so they are always one plain folder name.
pub fn is_id(id: &str) -> bool {
    !id.is_empty()
        && id
            .chars()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
}

impl Workspace {
    pub fn new(root: impl Into<PathBuf>) -> Self {
        Workspace { root: root.into() }
    }

    pub fn activity_dir(&self, id: &str) -> Result<PathBuf, String> {
        if !is_id(id) {
            return Err(format!("invalid activity id {id:?}"));
        }
        Ok(self.root.join("activities").join(id))
    }

    pub fn understand_dir(&self, slug: &str) -> Result<PathBuf, String> {
        if !is_id(slug) {
            return Err(format!("invalid name {slug:?}"));
        }
        Ok(self.root.join("understand").join(slug))
    }

    pub fn writing_dir(&self) -> PathBuf {
        self.root.join("writing")
    }

    pub fn runs_dir(&self) -> PathBuf {
        self.root.join(".runs")
    }

    /// Resolve `path` (relative to the root, or absolute) to a real path
    /// inside the workspace. The deepest existing ancestor is canonicalized,
    /// so `..` and symlinks that point outside are rejected. The part that
    /// does not exist yet may not contain `..`.
    pub fn resolve_inside(&self, path: impl AsRef<Path>) -> Result<PathBuf, String> {
        let path = path.as_ref();
        let root = self
            .root
            .canonicalize()
            .map_err(|e| format!("workspace {}: {e}", self.root.display()))?;
        let joined = if path.is_absolute() {
            path.to_path_buf()
        } else {
            self.root.join(path)
        };
        let outside = || format!("{} is outside the Hobby Hub folder", path.display());

        let mut existing = joined.as_path();
        let mut tail: Vec<&std::ffi::OsStr> = Vec::new();
        // symlink_metadata so a dangling symlink counts as existing and then
        // fails to canonicalize, instead of being written through.
        while fs::symlink_metadata(existing).is_err() {
            match (existing.parent(), existing.components().next_back()) {
                (Some(parent), Some(Component::Normal(name))) => {
                    tail.push(name);
                    existing = parent;
                }
                _ => return Err(outside()),
            }
        }
        let mut real = existing.canonicalize().map_err(|_| outside())?;
        for name in tail.iter().rev() {
            real.push(name);
        }
        if real.starts_with(&root) {
            Ok(real)
        } else {
            Err(outside())
        }
    }

    /// `real` (from `resolve_inside`) as a path relative to the root.
    pub fn relative(&self, real: &Path) -> Result<String, String> {
        let root = self.root.canonicalize().map_err(|e| e.to_string())?;
        let rel = real
            .strip_prefix(&root)
            .map_err(|_| format!("{} is outside the Hobby Hub folder", real.display()))?;
        Ok(rel.to_string_lossy().into_owned())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ws() -> (tempfile::TempDir, Workspace) {
        let dir = tempfile::tempdir().unwrap();
        let ws = Workspace::new(dir.path().join("HobbyHub"));
        fs::create_dir_all(ws.root.join("activities/rust-book/src")).unwrap();
        (dir, ws)
    }

    #[test]
    fn folders_are_built_from_valid_ids_only() {
        let ws = Workspace::new("/x");
        assert_eq!(
            ws.activity_dir("rust-book").unwrap(),
            Path::new("/x/activities/rust-book")
        );
        assert_eq!(ws.runs_dir(), Path::new("/x/.runs"));
        assert_eq!(ws.writing_dir(), Path::new("/x/writing"));
        for bad in ["", "..", "a/b", "A", "a.b", "../x"] {
            assert!(ws.activity_dir(bad).is_err(), "{bad:?}");
            assert!(ws.understand_dir(bad).is_err(), "{bad:?}");
        }
    }

    #[test]
    fn resolves_existing_and_new_paths_inside() {
        let (_d, ws) = ws();
        let root = ws.root.canonicalize().unwrap();
        assert_eq!(
            ws.resolve_inside("activities/rust-book/src").unwrap(),
            root.join("activities/rust-book/src")
        );
        assert_eq!(
            ws.resolve_inside("activities/rust-book/src/new/main.rs")
                .unwrap(),
            root.join("activities/rust-book/src/new/main.rs")
        );
        assert_eq!(ws.resolve_inside("").unwrap(), root);
        let abs = ws.root.join("activities/rust-book");
        assert_eq!(
            ws.resolve_inside(&abs).unwrap(),
            root.join("activities/rust-book")
        );
        assert_eq!(
            ws.relative(&root.join("activities/rust-book")).unwrap(),
            "activities/rust-book"
        );
    }

    #[test]
    fn rejects_dot_dot_escapes() {
        let (_d, ws) = ws();
        for bad in [
            "../outside.txt",
            "activities/../../outside.txt",
            "activities/rust-book/../../../x",
            "activities/missing/../../../x",
            "/etc/passwd",
            "/tmp",
        ] {
            assert!(ws.resolve_inside(bad).is_err(), "{bad:?} accepted");
        }
        // `..` that stays inside is fine.
        assert!(ws
            .resolve_inside("activities/rust-book/../rust-book")
            .is_ok());
    }

    #[test]
    fn rejects_symlink_escapes() {
        let (dir, ws) = ws();
        let outside = dir.path().join("outside");
        fs::create_dir_all(&outside).unwrap();
        std::os::unix::fs::symlink(&outside, ws.root.join("activities/link")).unwrap();
        std::os::unix::fs::symlink("/tmp", ws.root.join("activities/tmp")).unwrap();
        std::os::unix::fs::symlink(outside.join("nope"), ws.root.join("dangling")).unwrap();
        for bad in [
            "activities/link",
            "activities/link/new.txt",
            "activities/tmp",
            "activities/tmp/x",
            "dangling",
        ] {
            assert!(ws.resolve_inside(bad).is_err(), "{bad:?} accepted");
        }
    }

    #[test]
    fn missing_root_is_an_error() {
        let ws = Workspace::new("/definitely/not/here/HobbyHub");
        assert!(ws.resolve_inside("x").is_err());
    }
}
