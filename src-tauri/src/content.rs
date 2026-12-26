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
    /// Words on the page (tags stripped), counted when the index is built;
    /// Tonight's reading estimate uses it.
    #[serde(default)]
    pub words: u32,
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
        for m in &mut all {
            for t in &mut m.toc {
                let path = format!("{}/pages/{}.md", m.id, t.page);
                t.words = CONTENT
                    .get_file(&path)
                    .and_then(|f| std::str::from_utf8(f.contents()).ok())
                    .map_or(0, count_words);
            }
        }
        all
    })
}

/// Whitespace-separated words of `text` with `<...>` tags removed.
pub fn count_words(text: &str) -> u32 {
    let mut plain = String::with_capacity(text.len());
    let mut in_tag = false;
    let mut chars = text.chars().peekable();
    while let Some(c) = chars.next() {
        let opens = c == '<'
            && chars
                .peek()
                .is_some_and(|n| n.is_ascii_alphabetic() || *n == '/' || *n == '!');
        match c {
            _ if opens && !in_tag => {
                in_tag = true;
                plain.push(' ');
            }
            '>' if in_tag => in_tag = false,
            _ if !in_tag => plain.push(c),
            _ => {}
        }
    }
    plain.split_whitespace().count() as u32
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

/// The bundled (source, page) a URL points at, or None when it is not
/// bundled. Mirrors `resolveCourseUrl` in src/courseUrls.ts: the
/// `#fragment` and `?query` are ignored, the source's base URL must be a
/// prefix, "" and "index.html" are its index page, "html" sources need
/// `<page>.html` and "dir" sources take `<page>`, `<page>/` or
/// `<page>/index.html`, and the page must be in the contents.
pub fn resolve(url: &str) -> Option<(String, String)> {
    resolve_in(index(), url)
}

fn resolve_in(index: &[Manifest], url: &str) -> Option<(String, String)> {
    let bare = origin_and_path(url)?;
    for m in index {
        let Some(rest) = bare.strip_prefix(m.base_url.as_str()) else {
            continue;
        };
        let page = if rest.is_empty() || rest == "index.html" {
            m.index_page.clone()
        } else if m.url_style == "html" {
            rest.strip_suffix(".html")?.to_string()
        } else {
            rest.strip_suffix("/index.html")
                .or_else(|| rest.strip_suffix('/'))
                .unwrap_or(rest)
                .to_string()
        };
        return m
            .toc
            .iter()
            .any(|t| t.page == page)
            .then(|| (m.id.clone(), page));
    }
    None
}

/// `URL.origin + URL.pathname` for the plain https and http addresses the
/// catalog uses, or None for anything that is not one. The scheme and
/// host are lower-cased, a default port is dropped, and an empty path
/// becomes "/", as a browser's URL parser does.
fn origin_and_path(url: &str) -> Option<String> {
    let url = url.trim();
    let (scheme, rest) = url.split_once("://")?;
    let scheme = scheme.to_ascii_lowercase();
    let default_port = match scheme.as_str() {
        "https" => ":443",
        "http" => ":80",
        _ => return None,
    };
    let end = rest.find(['/', '?', '#']).unwrap_or(rest.len());
    let mut host = rest[..end].to_ascii_lowercase();
    if host.is_empty()
        || host.contains('@')
        || host.contains(char::is_whitespace)
        || host.starts_with(':')
    {
        return None;
    }
    if let Some(h) = host.strip_suffix(default_port) {
        host = h.to_string();
    }
    let tail = &rest[end..];
    let path_end = tail.find(['?', '#']).unwrap_or(tail.len());
    let path = &tail[..path_end];
    if path.contains(char::is_whitespace) {
        return None;
    }
    let path = if path.is_empty() { "/" } else { path };
    Some(format!("{scheme}://{host}{path}"))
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
    use std::collections::BTreeSet;

    #[test]
    fn every_manifest_parses_with_the_five_sources() {
        let ids: Vec<&str> = index().iter().map(|m| m.id.as_str()).collect();
        assert_eq!(
            ids,
            [
                "bandit",
                "opensource-guide",
                "rust-book",
                "rust-by-example",
                "rust-wasm-book"
            ]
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
    fn every_rust_book_page_has_a_word_count() {
        let book = manifest("rust-book").unwrap();
        for t in &book.toc {
            assert!(t.words > 0, "{}", t.page);
        }
        let ch = book
            .toc
            .iter()
            .find(|t| t.page == "ch03-01-variables-and-mutability")
            .unwrap();
        assert!(ch.words > 500, "{}", ch.words);
        assert_eq!(
            count_words("<p class=\"x\">two words</p>\n<br/>and three"),
            4
        );
        assert_eq!(count_words(""), 0);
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
    fn listings_keep_every_region_of_a_repeated_anchor() {
        // Listing 2-4 shows its start, "// --snip--", then its end, using two
        // regions with the same anchor name. Both must be in the page.
        let game = page("rust-book", "ch02-00-guessing-game-tutorial").unwrap();
        let at = game.find("**Listing 2-4**").unwrap();
        let listing = &game[..at];
        let code = &listing[listing.rfind("```rust").unwrap()..];
        assert!(code.contains("use std::cmp::Ordering;"), "{code}");
        assert!(code.contains("// --snip--"), "{code}");
        assert!(
            code.contains("Ordering::Equal => println!(\"You win!\")"),
            "{code}"
        );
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

    fn fixture(name: &str) -> std::path::PathBuf {
        std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../src/__tests__/fixtures")
            .join(name)
    }

    /// `[{ "url": …, "expect": [source, page] | null }]`.
    fn read_cases(name: &str) -> Vec<(String, Option<(String, String)>)> {
        let text = std::fs::read_to_string(fixture(name)).unwrap();
        let cases: Vec<serde_json::Value> = serde_json::from_str(&text).unwrap();
        cases
            .iter()
            .map(|c| {
                let expect = c["expect"].as_array().map(|pair| {
                    (
                        pair[0].as_str().unwrap().to_string(),
                        pair[1].as_str().unwrap().to_string(),
                    )
                });
                (c["url"].as_str().unwrap().to_string(), expect)
            })
            .collect()
    }

    #[test]
    fn resolve_matches_the_hand_written_cases() {
        let cases = read_cases("resolve-expected.json");
        assert!(cases.len() >= 20);
        for (url, expect) in cases {
            assert_eq!(resolve(&url), expect, "{url}");
        }
    }

    /// Every catalog read and Docs link URL resolves as resolve-catalog.json
    /// says, which the TypeScript resolver is held to too. With
    /// HH_WRITE_RESOLVE=1 the file is written instead, to be read by hand.
    #[test]
    fn resolve_matches_the_catalog_fixture() {
        let catalog = crate::catalog::load().unwrap();
        let urls: BTreeSet<&str> = catalog
            .activities
            .iter()
            .flat_map(|a| {
                a.steps
                    .iter()
                    .filter_map(|s| s.read.as_deref())
                    .chain(a.links.iter().map(|l| l.url.as_str()))
            })
            .collect();
        let got: Vec<(String, Option<(String, String)>)> =
            urls.iter().map(|u| (u.to_string(), resolve(u))).collect();
        if std::env::var("HH_WRITE_RESOLVE").as_deref() == Ok("1") {
            let lines: Vec<String> = got
                .iter()
                .map(|(url, expect)| {
                    let expect = match expect {
                        Some((s, p)) => serde_json::json!([s, p]),
                        None => serde_json::Value::Null,
                    };
                    format!(
                        "{{ \"url\": {}, \"expect\": {expect} }}",
                        serde_json::Value::from(url.as_str())
                    )
                })
                .collect();
            std::fs::write(
                fixture("resolve-catalog.json"),
                format!("[\n  {}\n]\n", lines.join(",\n  ")),
            )
            .unwrap();
        }
        assert_eq!(got, read_cases("resolve-catalog.json"));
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
