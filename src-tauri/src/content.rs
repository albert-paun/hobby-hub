//! Course text bundled into the app (src-tauri/content, made by
//! scripts/fetch-course-content.py). Only pages listed in a manifest's toc
//! and files listed in its licence_files can be read, so a page name from
//! the frontend never reaches any other file.
use std::sync::OnceLock;

use include_dir::{include_dir, Dir};
use serde::{Deserialize, Serialize};

static CONTENT: Dir<'static> = include_dir!("$CARGO_MANIFEST_DIR/content");

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct TocEntry {
    pub page: String,
    pub title: String,
    pub depth: u32,
    /// Chapter number for numbered mdBook chapters, e.g. "3.1".
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub number: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Manifest {
    pub id: String,
    pub title: String,
    pub short_title: String,
    pub attribution: String,
    pub licence: String,
    pub licence_files: Vec<String>,
    pub changes: String,
    pub repo: String,
    pub commit: String,
    pub base_url: String,
    /// "html": pages are `<base>page.html`; "dir": pages are `<base>page/`.
    pub url_style: String,
    pub index_page: String,
    pub toc: Vec<TocEntry>,
}

/// Every bundled source, parsed once.
pub fn index() -> &'static [Manifest] {
    static INDEX: OnceLock<Vec<Manifest>> = OnceLock::new();
    INDEX.get_or_init(|| {
        let mut all: Vec<Manifest> = CONTENT
            .dirs()
            .filter_map(|d| d.get_file(d.path().join("manifest.json")))
            .map(|f| {
                serde_json::from_slice(f.contents())
                    .unwrap_or_else(|e| panic!("{}: {e}", f.path().display()))
            })
            .collect();
        all.sort_by(|a, b| a.id.cmp(&b.id));
        all
    })
}

fn manifest(source: &str) -> Result<&'static Manifest, String> {
    index()
        .iter()
        .find(|m| m.id == source)
        .ok_or_else(|| format!("no bundled course called {source}"))
}

fn file_text(path: &str) -> Result<String, String> {
    let file = CONTENT
        .get_file(path)
        .ok_or_else(|| format!("{path} is missing from the app"))?;
    std::str::from_utf8(file.contents())
        .map(str::to_string)
        .map_err(|e| format!("{path}: {e}"))
}

/// The Markdown of one page; only pages in the source's contents.
pub fn page(source: &str, page: &str) -> Result<String, String> {
    let m = manifest(source)?;
    if !m.toc.iter().any(|t| t.page == page) {
        return Err(format!("{} has no page called {page}", m.short_title));
    }
    file_text(&format!("{source}/pages/{page}.md"))
}

/// One of the source's licence files, as shipped.
pub fn licence(source: &str, file: &str) -> Result<String, String> {
    let m = manifest(source)?;
    if !m.licence_files.iter().any(|f| f == file) {
        return Err(format!(
            "{} has no licence file called {file}",
            m.short_title
        ));
    }
    file_text(&format!("{source}/{file}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_manifest_parses_with_the_four_sources() {
        let ids: Vec<&str> = index().iter().map(|m| m.id.as_str()).collect();
        assert_eq!(
            ids,
            ["bandit", "opensource-guide", "rust-book", "rust-by-example"]
        );
        for m in index() {
            assert!(m.base_url.starts_with("https://") && m.base_url.ends_with('/'));
            assert!(m.url_style == "html" || m.url_style == "dir", "{}", m.id);
            assert!(m.toc.iter().any(|t| t.page == m.index_page), "{}", m.id);
            assert_eq!(m.commit.len(), 40, "{}", m.id);
        }
    }

    #[test]
    fn every_toc_page_exists_and_has_text() {
        for m in index() {
            for t in &m.toc {
                let text = page(&m.id, &t.page).unwrap();
                assert!(!text.trim().is_empty(), "{}/{}", m.id, t.page);
            }
        }
    }

    #[test]
    fn expected_pages_are_bundled() {
        let hello = page("rust-book", "ch01-03-hello-cargo").unwrap();
        assert!(hello.contains("Hello, Cargo!"));
        page("rust-book", "ch03-01-variables-and-mutability").unwrap();
        page("rust-book", "ch02-00-guessing-game-tutorial").unwrap();
        page("rust-by-example", "variable_bindings/mut").unwrap();
        page("opensource-guide", "how-to-contribute").unwrap();
        assert!(page("bandit", "bandit0").unwrap().contains("Level 0"));
        let book = manifest("rust-book").unwrap();
        let ch = book
            .toc
            .iter()
            .find(|t| t.page == "ch03-01-variables-and-mutability")
            .unwrap();
        assert_eq!(ch.number.as_deref(), Some("3.1"));
    }

    #[test]
    fn paths_outside_the_contents_are_refused() {
        for bad in [
            "../Cargo",
            "../../Cargo.toml",
            "../manifest",
            "../LICENSE-MIT",
            "/etc/passwd",
            "ch03-01-variables-and-mutability.md",
            "",
        ] {
            assert!(page("rust-book", bad).is_err(), "{bad}");
        }
        assert!(page("nope", "index").is_err());
        assert!(page("../rust-book", "title-page").is_err());
        assert!(licence("rust-book", "manifest.json").is_err());
        assert!(licence("rust-book", "../SOURCES.md").is_err());
        assert!(licence("rust-book", "pages/foreword.md").is_err());
    }

    #[test]
    fn licence_files_are_there() {
        for m in index() {
            assert!(!m.licence_files.is_empty(), "{}", m.id);
            for f in &m.licence_files {
                assert!(
                    !licence(&m.id, f).unwrap().trim().is_empty(),
                    "{}/{f}",
                    m.id
                );
            }
        }
        assert!(licence("rust-book", "LICENSE-MIT")
            .unwrap()
            .contains("Permission is hereby granted"));
        assert!(licence("opensource-guide", "LICENSE")
            .unwrap()
            .contains("Attribution 4.0 International"));
    }
}
