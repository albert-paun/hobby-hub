//! Essays stored as `<slug>.md` in `<workspace>/writing/`. The first line may
//! be a `# Title` heading; the rest is the body. Names are slugs only, so no
//! path can leave the writing folder.

use std::fs;
use std::path::{Path, PathBuf};

use serde::Serialize;

pub const MAX_SLUG_LEN: usize = 80;

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct WritingEntry {
    pub name: String,
    pub title: String,
    pub words: usize,
}

/// Turn a title into a slug: lowercase ASCII letters/digits joined by dashes.
pub fn slugify(title: &str) -> Result<String, String> {
    let mut slug = String::new();
    for c in title.chars().flat_map(char::to_lowercase) {
        if c.is_ascii_alphanumeric() {
            slug.push(c);
        } else if !slug.is_empty() && !slug.ends_with('-') {
            slug.push('-');
        }
    }
    slug.truncate(MAX_SLUG_LEN);
    let slug = slug.trim_matches('-').to_string();
    if slug.is_empty() {
        return Err("give it a title with at least one letter or number".into());
    }
    Ok(slug)
}

/// A name from the frontend must already be a valid slug.
pub fn validate_name(name: &str) -> Result<(), String> {
    let ok = !name.is_empty()
        && name.len() <= MAX_SLUG_LEN
        && !name.starts_with('-')
        && !name.ends_with('-')
        && name
            .chars()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-');
    if ok {
        Ok(())
    } else {
        Err(format!("invalid writing name {name:?}"))
    }
}

/// Path of `<name>.md`, checked to stay directly inside `dir`.
pub fn path_for(dir: &Path, name: &str) -> Result<PathBuf, String> {
    validate_name(name)?;
    let path = dir.join(format!("{name}.md"));
    if path.parent() != Some(dir) {
        return Err(format!("{name:?} is outside the writing folder"));
    }
    if let (Ok(real_dir), Ok(real_path)) = (dir.canonicalize(), path.canonicalize()) {
        if real_path.parent() != Some(real_dir.as_path()) {
            return Err(format!("{name:?} is outside the writing folder"));
        }
    }
    Ok(path)
}

pub fn count_words(text: &str) -> usize {
    text.split_whitespace().count()
}

fn split_title(text: &str) -> (Option<&str>, &str) {
    match text.strip_prefix("# ") {
        Some(rest) => match rest.split_once('\n') {
            Some((title, body)) => (Some(title.trim()), body),
            None => (Some(rest.trim()), ""),
        },
        None => (None, text),
    }
}

pub fn list(dir: &Path) -> Result<Vec<WritingEntry>, String> {
    let entries = match fs::read_dir(dir) {
        Ok(e) => e,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => return Err(format!("{}: {e}", dir.display())),
    };
    let mut out = Vec::new();
    for entry in entries.flatten() {
        let path = entry.path();
        let Some(name) = path
            .file_name()
            .and_then(|n| n.to_str())
            .and_then(|n| n.strip_suffix(".md"))
        else {
            continue;
        };
        if validate_name(name).is_err() || !entry.file_type().map(|t| t.is_file()).unwrap_or(false)
        {
            continue;
        }
        let text = fs::read_to_string(&path).unwrap_or_default();
        let (title, body) = split_title(&text);
        out.push(WritingEntry {
            name: name.to_string(),
            title: title.unwrap_or(name).to_string(),
            words: count_words(body),
        });
    }
    out.sort_by(|a, b| a.name.cmp(&b.name));
    Ok(out)
}

pub fn load(dir: &Path, name: &str) -> Result<String, String> {
    let path = path_for(dir, name)?;
    fs::read_to_string(&path).map_err(|e| format!("{name}: {e}"))
}

pub fn save(dir: &Path, name: &str, text: &str) -> Result<(), String> {
    fs::create_dir_all(dir).map_err(|e| format!("{}: {e}", dir.display()))?;
    let path = path_for(dir, name)?;
    let tmp = dir.join(format!(".{name}.md.tmp"));
    fs::write(&tmp, text).map_err(|e| format!("{name}: {e}"))?;
    fs::rename(&tmp, &path).map_err(|e| format!("{name}: {e}"))
}

pub fn delete(dir: &Path, name: &str) -> Result<(), String> {
    let path = path_for(dir, name)?;
    fs::remove_file(&path).map_err(|e| format!("{name}: {e}"))
}
pub fn exists(dir: &Path, name: &str) -> Result<bool, String> {
    Ok(path_for(dir, name)?.is_file())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn slugify_titles() {
        assert_eq!(
            slugify("Why Cats Purr (Loudly)!").unwrap(),
            "why-cats-purr-loudly"
        );
        assert_eq!(slugify("  ../x  ").unwrap(), "x");
        assert_eq!(slugify("Café au lait").unwrap(), "caf-au-lait");
        assert!(slugify("!!!").is_err());
        assert!(slugify("").is_err());
        let long = "a".repeat(200);
        assert_eq!(slugify(&long).unwrap().len(), MAX_SLUG_LEN);
    }

    #[test]
    fn names_that_escape_are_rejected() {
        let dir = tempfile::tempdir().unwrap();
        for bad in ["../x", "a/b", "..", "", "-x", "X", "a.md", "/etc/passwd"] {
            assert!(path_for(dir.path(), bad).is_err(), "{bad:?} accepted");
            assert!(save(dir.path(), bad, "nope").is_err(), "{bad:?} saved");
        }
        assert!(!dir.path().parent().unwrap().join("x.md").exists());
    }

    #[test]
    fn save_list_load_round_trip() {
        let dir = tempfile::tempdir().unwrap();
        let writing = dir.path().join("writing");
        assert!(list(&writing).unwrap().is_empty());
        save(
            &writing,
            "on-cities",
            "# On Cities\n\nCities are big and loud.",
        )
        .unwrap();
        save(&writing, "untitled", "just words here").unwrap();
        assert_eq!(
            load(&writing, "on-cities").unwrap(),
            "# On Cities\n\nCities are big and loud."
        );
        let entries = list(&writing).unwrap();
        assert_eq!(
            entries,
            vec![
                WritingEntry {
                    name: "on-cities".into(),
                    title: "On Cities".into(),
                    words: 5
                },
                WritingEntry {
                    name: "untitled".into(),
                    title: "untitled".into(),
                    words: 3
                },
            ]
        );
        assert!(exists(&writing, "on-cities").unwrap());
        assert!(!exists(&writing, "nope").unwrap());
    }

    #[test]
    fn word_count() {
        assert_eq!(count_words(""), 0);
        assert_eq!(count_words("  one two\nthree\t four "), 4);
    }
}
