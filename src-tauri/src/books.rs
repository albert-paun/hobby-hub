//! Seed reading list and graded readers, embedded from `data/books.json`.
//! Every score was fetched from the book's Goodreads page; only books
//! strictly above 4.0 are kept.

use serde::{Deserialize, Serialize};

use crate::settings::Profile;

const BOOKS_JSON: &str = include_str!("../data/books.json");

/// The user's rule: any book must score higher than this on Goodreads.
pub const MIN_GOODREADS_AVG: f64 = 4.0;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Book {
    pub id: String,
    pub title: String,
    pub author: String,
    pub goodreads_avg: f64,
    pub goodreads_url: String,
    #[serde(default)]
    pub verified_on: String,
    #[serde(default)]
    pub why: String,
    /// Read before Hobby Hub (the profile's books read); shown as read and
    /// never worth points.
    #[serde(default)]
    pub already_read: bool,
    /// Empty when the score came from the book's Goodreads page, else
    /// `SCORE_FROM_SNIPPET`.
    #[serde(default)]
    pub score_source: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct GradedReader {
    pub id: String,
    /// Language code, such as `fr` or `es`.
    pub language: String,
    pub level: String,
    pub title: String,
    pub author: String,
    pub goodreads_avg: f64,
    pub goodreads_url: String,
    pub verified_on: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Library {
    pub books: Vec<Book>,
    pub graded_readers: Vec<GradedReader>,
}

impl Library {
    pub fn has_book(&self, id: &str) -> bool {
        self.books.iter().any(|b| b.id == id)
    }

    /// A seed book read before Hobby Hub.
    pub fn is_already_read(&self, id: &str) -> bool {
        self.books.iter().any(|b| b.id == id && b.already_read)
    }

    pub fn has_graded(&self, id: &str) -> bool {
        self.graded_readers.iter().any(|g| g.id == id)
    }
}

pub fn load_seed() -> Result<Library, String> {
    serde_json::from_str(BOOKS_JSON).map_err(|e| format!("books.json: {e}"))
}

/// Used when the profile says nothing about what to read.
pub const DEFAULT_INTERESTS: &str = "well-reviewed non-fiction";

/// Titles never suggested: what the profile lists as read or enjoyed, then
/// everything already on the list.
pub fn excluded_titles(profile: &Profile, listed_titles: &[String]) -> Vec<String> {
    profile
        .books_read
        .iter()
        .chain(&profile.books_enjoyed)
        .chain(listed_titles)
        .map(|t| t.trim().to_string())
        .filter(|t| !t.is_empty())
        .collect()
}

pub const SCORE_FROM_PAGE: &str = "goodreads page";
pub const SCORE_FROM_SNIPPET: &str = "web search snippet";

/// True for a score taken from a web search snippet.
pub fn is_snippet_source(s: &str) -> bool {
    s == SCORE_FROM_SNIPPET
}

/// One book as Claude returned it.
#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct Candidate {
    pub title: String,
    pub author: String,
    pub goodreads_url: String,
    #[serde(default, deserialize_with = "number_or_text")]
    pub goodreads_avg: Option<f64>,
    #[serde(default)]
    pub evidence: Option<String>,
    #[serde(default)]
    pub why: String,
}

/// Claude sometimes writes the score as text ("4.27").
fn number_or_text<'de, D: serde::Deserializer<'de>>(d: D) -> Result<Option<f64>, D::Error> {
    Ok(match serde_json::Value::deserialize(d)? {
        serde_json::Value::Number(n) => n.as_f64(),
        serde_json::Value::String(s) => s.trim().parse().ok(),
        _ => None,
    })
}

/// A candidate whose score passed the check.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Suggestion {
    pub title: String,
    pub author: String,
    pub score: f64,
    pub source_url: String,
    /// `goodreads page` or `web search snippet`.
    pub score_source: String,
    pub why: String,
}

/// Lowercase, subtitle cut at `:` or ` - `, leading "the " dropped, only
/// `[a-z0-9]` kept: "Bad Blood: Secrets and Lies..." -> "badblood".
pub fn normalize_title(title: &str) -> String {
    let lower = title.to_lowercase();
    let cut = [lower.find(':'), lower.find(" - ")]
        .into_iter()
        .flatten()
        .min()
        .unwrap_or(lower.len());
    let main = lower[..cut].trim();
    let main = main.strip_prefix("the ").unwrap_or(main);
    main.chars()
        .filter(|c| c.is_ascii_lowercase() || c.is_ascii_digit())
        .collect()
}

fn and_list(items: &[String]) -> String {
    match items {
        [] => String::new(),
        [one] => one.clone(),
        [rest @ .., last] => format!("{} and {last}", rest.join(", ")),
    }
}

pub fn suggest_prompt(profile: &Profile, listed_titles: &[String]) -> String {
    let excluded = excluded_titles(profile, listed_titles);
    let interests = profile.reading_interests.trim();
    let interests = if interests.is_empty() {
        DEFAULT_INTERESTS
    } else {
        interests.trim_end_matches('.')
    };
    let enjoyed: Vec<String> = profile
        .books_enjoyed
        .iter()
        .map(|t| t.trim().to_string())
        .filter(|t| !t.is_empty())
        .collect();
    let mut intro = format!("Suggest books for me. I like {interests}.");
    if !enjoyed.is_empty() {
        intro.push_str(&format!(
            " The ones I enjoyed most were {}.",
            and_list(&enjoyed)
        ));
    }
    if !excluded.is_empty() {
        intro.push_str(&format!(
            " I have already read or am reading, or already have on my list, these titles, so do not suggest any of them: {}.",
            excluded.join("; ")
        ));
    }
    let why = match enjoyed.first() {
        Some(first) => format!(
            "one plain sentence: what the book covers and which book I enjoyed it is closest to, \
for example \"The 2008 crash told through the people inside the banks; closest to {first}.\""
        ),
        None => "one plain sentence: what the book covers, for example \
\"The 2008 crash told through the people inside the banks.\""
            .to_string(),
    };
    format!(
        "{intro}\n\n\
Rule: only books whose Goodreads average rating is above 4.0. Use web search and web fetch to find each book's \
Goodreads page. Scores must come from a goodreads.com page or search snippet you actually retrieved in this \
conversation, never from memory. Skip a book if you could not retrieve its score.\n\n\
Output ONLY a JSON array of 12 objects {{\"title\", \"author\", \"goodreads_url\" (https://www.goodreads.com/book/show/...), \
\"goodreads_avg\" (number), \"evidence\" (the exact text you retrieved that contains the rating), \"why\" ({why} \
Do not address me and do not say I will like it)}}."
    )
}

/// The last balanced top-level `[...]` that parses as a JSON array. Claude
/// prints a line of prose before the JSON, sometimes a fenced block.
pub fn extract_json_array(stdout: &str) -> Option<Vec<serde_json::Value>> {
    let bytes = stdout.as_bytes();
    let mut found = None;
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] != b'[' {
            i += 1;
            continue;
        }
        match balanced_end(&bytes[i..]) {
            Some(len) => {
                if let Ok(serde_json::Value::Array(items)) =
                    serde_json::from_str(&stdout[i..i + len])
                {
                    found = Some(items);
                    i += len;
                    continue;
                }
                i += 1;
            }
            None => i += 1,
        }
    }
    found
}

/// The last top-level JSON object in `stdout`, skipping prose around it.
pub(crate) fn extract_json_object(stdout: &str) -> Option<serde_json::Value> {
    let bytes = stdout.as_bytes();
    let mut found = None;
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] != b'{' {
            i += 1;
            continue;
        }
        match balanced_end(&bytes[i..]) {
            Some(len) => {
                if let Ok(value @ serde_json::Value::Object(_)) =
                    serde_json::from_str(&stdout[i..i + len])
                {
                    found = Some(value);
                    i += len;
                    continue;
                }
                i += 1;
            }
            None => i += 1,
        }
    }
    found
}

/// Length of the bracketed span starting at `s[0] == b'['` (or `{`),
/// skipping strings.
fn balanced_end(s: &[u8]) -> Option<usize> {
    let (mut depth, mut in_str, mut escaped) = (0usize, false, false);
    for (i, &b) in s.iter().enumerate() {
        if in_str {
            match (escaped, b) {
                (true, _) => escaped = false,
                (false, b'\\') => escaped = true,
                (false, b'"') => in_str = false,
                _ => {}
            }
            continue;
        }
        match b {
            b'"' => in_str = true,
            b'[' | b'{' => depth += 1,
            b']' | b'}' => {
                depth = depth.checked_sub(1)?;
                if depth == 0 {
                    return Some(i + 1);
                }
            }
            _ => {}
        }
    }
    None
}

/// Elements that are not well-formed candidates are skipped.
pub fn candidates(values: Vec<serde_json::Value>) -> Vec<Candidate> {
    values
        .into_iter()
        .filter_map(|v| serde_json::from_value(v).ok())
        .collect()
}

fn format_score(v: f64) -> String {
    format!("{v}")
}

/// Drops read/listed titles and duplicates, requires a Goodreads book URL,
/// and keeps only scores above 4.0 fetched from that page. When the page
/// cannot be fetched, Claude's score counts only if its evidence text contains
/// that number.
pub fn filter_and_verify(
    cands: Vec<Candidate>,
    exclude_titles: &[String],
    fetch: impl Fn(&str) -> Result<f64, String>,
) -> Vec<Suggestion> {
    let mut seen: std::collections::BTreeSet<String> =
        exclude_titles.iter().map(|t| normalize_title(t)).collect();
    let mut urls = std::collections::BTreeSet::new();
    let mut out = Vec::new();
    for c in cands {
        let key = normalize_title(&c.title);
        let url = crate::goodreads::canonical_book_url(c.goodreads_url.trim());
        if key.is_empty() || seen.contains(&key) || !crate::goodreads::is_book_url(&url) {
            continue;
        }
        if urls.contains(&url) {
            continue;
        }
        let (score, source) = match fetch(&url) {
            Ok(score) => (score, SCORE_FROM_PAGE),
            Err(_) => match (c.goodreads_avg, &c.evidence) {
                (Some(avg), Some(ev)) if ev.contains(&format_score(avg)) => {
                    (avg, SCORE_FROM_SNIPPET)
                }
                _ => continue,
            },
        };
        if score <= MIN_GOODREADS_AVG {
            continue;
        }
        seen.insert(key);
        urls.insert(url.clone());
        out.push(Suggestion {
            title: c.title,
            author: c.author,
            score,
            source_url: url,
            score_source: source.to_string(),
            why: c.why,
        });
    }
    out
}

/// Ask Claude (in `runs_dir`) for candidate books. It may only search and
/// fetch web pages, and loads no MCP servers.
pub fn claude_candidates(
    runs_dir: &std::path::Path,
    profile: &Profile,
    listed_titles: &[String],
    env: &crate::claude::ClaudeEnv,
    children: &crate::claude::AiChildren,
    on_event: &(dyn Fn(crate::claude::AiEvent) + Sync),
) -> Result<Vec<Candidate>, String> {
    use crate::claude::{self, AiRequest};
    std::fs::create_dir_all(runs_dir).map_err(|e| format!("{}: {e}", runs_dir.display()))?;
    let req = AiRequest::new(
        runs_dir,
        suggest_prompt(profile, listed_titles),
        claude::BOOKS_TOOLS,
    );
    let out = claude::run(&req, env, children, on_event)?;
    if !out.ok {
        return Err(out.error(&env.signed_out));
    }
    let values = extract_json_array(&out.result).ok_or_else(|| {
        let chars: Vec<char> = out.result.chars().collect();
        let tail: String = chars[chars.len().saturating_sub(400)..].iter().collect();
        format!("Claude did not return a list of books. It said:\n{tail}")
    })?;
    Ok(candidates(values))
}

/// Check each candidate on its Goodreads page, reporting progress.
pub fn verify(
    cands: Vec<Candidate>,
    profile: &Profile,
    listed_titles: &[String],
    on_event: &(dyn Fn(crate::claude::AiEvent) + Sync),
) -> Vec<Suggestion> {
    let exclude = excluded_titles(profile, listed_titles);
    filter_and_verify(cands, &exclude, |url| {
        on_event(crate::claude::AiEvent::Progress {
            line: format!("Checking {url} on Goodreads"),
        });
        crate::goodreads::fetch_rating(url)
    })
}

/// Claude searches, then every result is checked on Goodreads (> 4.0).
pub fn suggest(
    runs_dir: &std::path::Path,
    profile: &Profile,
    listed_titles: &[String],
    env: &crate::claude::ClaudeEnv,
    children: &crate::claude::AiChildren,
    on_event: &(dyn Fn(crate::claude::AiEvent) + Sync),
) -> Result<Vec<Suggestion>, String> {
    let cands = claude_candidates(runs_dir, profile, listed_titles, env, children, on_event)?;
    Ok(verify(cands, profile, listed_titles, on_event))
}

/// Today's date as YYYY-MM-DD (UTC), from days since the Unix epoch.
pub fn today() -> String {
    let secs = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or_default();
    civil_date((secs / 86_400) as i64)
}

/// Howard Hinnant's days-to-civil algorithm.
fn civil_date(days: i64) -> String {
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + i64::from(m <= 2);
    format!("{y:04}-{m:02}-{d:02}")
}

/// A suggestion as a list entry; the > 4.0 rule and the URL are re-checked
/// and books already on the list are refused.
pub fn book_from_suggestion(
    s: &Suggestion,
    existing: &[Book],
    today: &str,
) -> Result<Book, String> {
    if s.score <= MIN_GOODREADS_AVG {
        return Err(format!(
            "{} scores {:.2} on Goodreads, not above 4.0",
            s.title, s.score
        ));
    }
    if !crate::goodreads::is_book_url(&s.source_url) {
        return Err(format!("{} has no Goodreads book page", s.title));
    }
    let id = crate::writing::slugify(&s.title)?;
    let key = normalize_title(&s.title);
    if existing
        .iter()
        .any(|b| b.id == id || normalize_title(&b.title) == key)
    {
        return Err(format!("{} is already on your list", s.title));
    }
    Ok(Book {
        id,
        title: s.title.clone(),
        author: s.author.clone(),
        goodreads_avg: s.score,
        goodreads_url: s.source_url.clone(),
        verified_on: today.to_string(),
        why: s.why.clone(),
        already_read: false,
        score_source: if is_snippet_source(&s.score_source) {
            SCORE_FROM_SNIPPET.to_string()
        } else {
            String::new()
        },
    })
}

/// A snippet-sourced suggestion re-checked on its Goodreads page before it is
/// added. `fetched` is `None` when the score already came from the page.
/// A page score replaces the snippet one (and must still be above 4.0); a
/// failed fetch keeps the snippet score and its label.
pub fn rescore(s: Suggestion, fetched: Option<Result<f64, String>>) -> Result<Suggestion, String> {
    match fetched {
        Some(Ok(score)) => {
            if score <= MIN_GOODREADS_AVG {
                return Err(format!(
                    "{} scores {score:.2} on its Goodreads page, not above 4.0",
                    s.title
                ));
            }
            Ok(Suggestion {
                score,
                score_source: SCORE_FROM_PAGE.to_string(),
                ..s
            })
        }
        None | Some(Err(_)) => Ok(s),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::BTreeSet;

    const BOOK_URL: &str = "https://www.goodreads.com/book/show/";

    #[test]
    fn seed_scores_are_above_four_with_goodreads_urls() {
        let lib = load_seed().unwrap();
        assert_eq!(lib.books.len(), 9);
        for b in &lib.books {
            assert!(b.goodreads_avg > MIN_GOODREADS_AVG, "{}", b.title);
            assert!(b.goodreads_url.starts_with(BOOK_URL), "{}", b.title);
        }
        for g in &lib.graded_readers {
            assert!(g.goodreads_avg > MIN_GOODREADS_AVG, "{}", g.title);
            assert!(g.goodreads_url.starts_with(BOOK_URL), "{}", g.title);
        }
    }

    #[test]
    fn graded_readers_cover_several_languages() {
        let lib = load_seed().unwrap();
        for lang in ["fr", "ru", "es", "de", "it"] {
            assert!(
                lib.graded_readers.iter().any(|g| g.language == lang),
                "no {lang} reader"
            );
        }
        let codes = regex::Regex::new("^[a-z]{2,3}$").unwrap();
        assert!(lib
            .graded_readers
            .iter()
            .all(|g| codes.is_match(&g.language)));
    }

    fn cand(title: &str, url: &str, avg: Option<f64>, evidence: Option<&str>) -> Candidate {
        Candidate {
            title: title.into(),
            author: "A".into(),
            goodreads_url: url.into(),
            goodreads_avg: avg,
            evidence: evidence.map(String::from),
            why: "fun".into(),
        }
    }

    fn profile() -> Profile {
        Profile {
            reading_interests: "narrative history.".into(),
            books_enjoyed: vec!["The Wager".into(), "Moneyball".into()],
            books_read: vec!["Flash Boys".into()],
            ..Profile::default()
        }
    }

    fn read() -> Vec<String> {
        excluded_titles(&profile(), &[])
    }

    #[test]
    fn titles_normalize() {
        assert_eq!(
            normalize_title("Bad Blood: Secrets and Lies in a Silicon Valley Startup"),
            normalize_title("Bad Blood")
        );
        assert_eq!(
            normalize_title("Guns, Germs and Steel"),
            "gunsgermsandsteel"
        );
        assert_eq!(normalize_title("The Big Short"), "bigshort");
        assert_eq!(
            normalize_title("Liar's Poker - Rising Through the Wreckage"),
            "liarspoker"
        );
    }

    #[test]
    fn filter_keeps_only_fetched_scores_above_four() {
        let scores = |url: &str| match url {
            "https://www.goodreads.com/book/show/1" => Ok(4.31),
            "https://www.goodreads.com/book/show/2" => Ok(4.0),
            "https://www.goodreads.com/book/show/3" => Ok(3.9),
            "https://www.goodreads.com/book/show/4" => Ok(4.6),
            _ => Err("offline".to_string()),
        };
        let cands = vec![
            cand(
                "Good One",
                "https://www.goodreads.com/book/show/1",
                Some(4.9),
                None,
            ),
            cand(
                "Exactly Four",
                "https://www.goodreads.com/book/show/2",
                Some(4.2),
                None,
            ),
            cand(
                "Three Nine",
                "https://www.goodreads.com/book/show/3",
                Some(4.5),
                None,
            ),
            cand(
                "The Wager: A Tale of Shipwreck, Mutiny and Murder",
                "https://www.goodreads.com/book/show/4",
                Some(4.6),
                None,
            ),
            cand(
                "Shop Link",
                "https://shop.example.com/dp/5",
                Some(4.5),
                Some("4.5"),
            ),
            cand(
                "Good One (again)",
                "https://goodreads.com/book/show/1",
                None,
                None,
            ),
            cand(
                "Good One",
                "https://www.goodreads.com/book/show/1",
                None,
                None,
            ),
        ];
        let out = filter_and_verify(cands, &read(), scores);
        assert_eq!(out.len(), 1, "{out:?}");
        assert_eq!(out[0].title, "Good One");
        assert_eq!(out[0].score, 4.31);
        assert_eq!(out[0].score_source, SCORE_FROM_PAGE);
        assert_eq!(out[0].source_url, "https://www.goodreads.com/book/show/1");
    }

    #[test]
    fn snippet_fallback_needs_the_number_in_evidence() {
        let offline = |_: &str| Err::<f64, _>("offline".to_string());
        let cands = vec![
            cand(
                "Backed",
                "https://www.goodreads.com/book/show/10",
                Some(4.27),
                Some("4.27 avg rating — 51,201 ratings"),
            ),
            cand(
                "Unbacked",
                "https://www.goodreads.com/book/show/11",
                Some(4.27),
                Some("a great read"),
            ),
            cand(
                "No evidence",
                "https://www.goodreads.com/book/show/12",
                Some(4.5),
                None,
            ),
            cand(
                "Too low",
                "https://www.goodreads.com/book/show/13",
                Some(4.0),
                Some("rated 4 stars"),
            ),
        ];
        let out = filter_and_verify(cands, &read(), offline);
        assert_eq!(out.len(), 1, "{out:?}");
        assert_eq!(out[0].title, "Backed");
        assert_eq!(out[0].score_source, SCORE_FROM_SNIPPET);
    }

    #[test]
    fn json_array_is_found_after_prose() {
        let stdout = "I found these books on Goodreads [with care]:\n```json\n[{\"title\":\"A [b]\",\"author\":\"X\",\"goodreads_url\":\"https://www.goodreads.com/book/show/1\",\"goodreads_avg\":4.3,\"evidence\":\"4.3\",\"why\":\"y\"},{\"bad\":1}]\n```\n";
        let values = extract_json_array(stdout).unwrap();
        assert_eq!(values.len(), 2);
        let c = candidates(values);
        assert_eq!(c.len(), 1);
        assert_eq!(c[0].title, "A [b]");
        assert!(extract_json_array("no json here [oops").is_none());
        let text_score = serde_json::json!([{"title": "T", "author": "A",
            "goodreads_url": "https://www.goodreads.com/book/show/1", "goodreads_avg": "4.27"}]);
        let c = candidates(text_score.as_array().unwrap().clone());
        assert_eq!(c[0].goodreads_avg, Some(4.27));
    }

    #[test]
    fn prompt_names_the_rule_and_exclusions() {
        let p = suggest_prompt(&profile(), &["Say Nothing".to_string()]);
        for needle in [
            "Suggest books for me. I like narrative history. The ones I enjoyed most were The Wager and Moneyball.",
            "do not suggest any of them: Flash Boys; The Wager; Moneyball; Say Nothing.",
            "above 4.0",
            "never from memory",
            "ONLY a JSON array of 12",
            "https://www.goodreads.com/book/show/",
            "closest to The Wager.",
            "Do not address me",
        ] {
            assert!(p.contains(needle), "{needle}\n{p}");
        }
        let empty = suggest_prompt(&Profile::default(), &[]);
        assert!(
            empty.starts_with("Suggest books for me. I like well-reviewed non-fiction.\n\nRule:")
        );
        assert!(!empty.contains("closest to"), "{empty}");
        assert!(!empty.contains("do not suggest any"), "{empty}");
    }

    #[test]
    fn adding_rechecks_score_and_duplicates() {
        let lib = load_seed().unwrap();
        let s = Suggestion {
            title: "Bad Blood: Secrets and Lies".into(),
            author: "John Carreyrou".into(),
            score: 4.4,
            source_url: "https://www.goodreads.com/book/show/37976541".into(),
            score_source: SCORE_FROM_PAGE.into(),
            why: "w".into(),
        };
        assert!(book_from_suggestion(&s, &lib.books, "2026-12-18")
            .unwrap_err()
            .contains("already on your list"));
        let new = Suggestion {
            title: "The Man Who Solved the Market".into(),
            ..s.clone()
        };
        let b = book_from_suggestion(&new, &lib.books, "2026-12-18").unwrap();
        assert_eq!(b.id, "the-man-who-solved-the-market");
        assert_eq!(b.verified_on, "2026-12-18");
        let low = Suggestion {
            score: 4.0,
            ..new.clone()
        };
        assert!(book_from_suggestion(&low, &lib.books, "x").is_err());
        let off = Suggestion {
            source_url: "https://example.com/book/show/1".into(),
            ..new
        };
        assert!(book_from_suggestion(&off, &lib.books, "x").is_err());
    }

    #[test]
    fn no_seed_book_is_already_read() {
        let lib = load_seed().unwrap();
        assert!(!lib.is_already_read("say-nothing"));
        assert!(lib.books.iter().all(|b| !b.already_read));
        assert!(lib.books.iter().all(|b| b.score_source.is_empty()));
    }

    fn snippet_suggestion() -> Suggestion {
        Suggestion {
            title: "The Man Who Solved the Market".into(),
            author: "Gregory Zuckerman".into(),
            score: 4.18,
            source_url: "https://www.goodreads.com/book/show/43889703".into(),
            score_source: SCORE_FROM_SNIPPET.into(),
            why: "w".into(),
        }
    }

    #[test]
    fn rescore_cases() {
        let page = Suggestion {
            score_source: SCORE_FROM_PAGE.into(),
            ..snippet_suggestion()
        };
        assert_eq!(rescore(page.clone(), None).unwrap(), page);
        let fetched = rescore(snippet_suggestion(), Some(Ok(4.21))).unwrap();
        assert_eq!(fetched.score, 4.21);
        assert_eq!(fetched.score_source, SCORE_FROM_PAGE);
        assert!(rescore(snippet_suggestion(), Some(Ok(4.0)))
            .unwrap_err()
            .contains("not above 4.0"));
        let offline = rescore(snippet_suggestion(), Some(Err("HTTP 202".into()))).unwrap();
        assert_eq!(offline, snippet_suggestion());
    }

    #[test]
    fn book_from_suggestion_keeps_the_snippet_label() {
        let lib = load_seed().unwrap();
        let b = book_from_suggestion(&snippet_suggestion(), &lib.books, "x").unwrap();
        assert_eq!(b.score_source, SCORE_FROM_SNIPPET);
        assert!(!b.already_read);
        let page = Suggestion {
            score_source: SCORE_FROM_PAGE.into(),
            ..snippet_suggestion()
        };
        let b = book_from_suggestion(&page, &lib.books, "x").unwrap();
        assert_eq!(b.score_source, "");
    }

    #[test]
    fn snippet_sources() {
        assert!(is_snippet_source(SCORE_FROM_SNIPPET));
        assert!(!is_snippet_source(SCORE_FROM_PAGE));
        assert!(!is_snippet_source(""));
    }

    #[test]
    fn civil_dates() {
        assert_eq!(civil_date(0), "1970-01-01");
        assert_eq!(civil_date(20_440), "2025-12-18");
        assert_eq!(civil_date(11_016), "2000-02-29");
    }

    #[test]
    fn ids_are_unique() {
        let lib = load_seed().unwrap();
        let ids: BTreeSet<_> = lib
            .books
            .iter()
            .map(|b| &b.id)
            .chain(lib.graded_readers.iter().map(|g| &g.id))
            .collect();
        assert_eq!(ids.len(), lib.books.len() + lib.graded_readers.len());
    }
}
