//! Goodreads scores come from the book's own page: its raw HTML carries a
//! JSON-LD `"ratingValue":4.53`. Search pages are blocked (HTTP 202), so only
//! `/book/show/<id>` URLs are accepted.
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

use regex::Regex;

pub const USER_AGENT: &str = "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15";
const TIMEOUT: Duration = Duration::from_secs(15);
/// Goodreads' firewall starts asking for a browser check after a quick burst
/// of requests, so page fetches are spaced out.
const MIN_GAP: Duration = Duration::from_secs(4);

/// Sleep until at least `MIN_GAP` has passed since the previous fetch.
fn wait_turn() {
    static LAST: Mutex<Option<Instant>> = Mutex::new(None);
    let mut last = LAST.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(prev) = *last {
        if let Some(rest) = MIN_GAP.checked_sub(prev.elapsed()) {
            std::thread::sleep(rest);
        }
    }
    *last = Some(Instant::now());
}

/// `https://(www.)goodreads.com/book/show/<something>`.
pub fn is_book_url(url: &str) -> bool {
    let Some(rest) = url.strip_prefix("https://") else {
        return false;
    };
    let (host, path) = rest.split_once('/').unwrap_or((rest, ""));
    matches!(host, "www.goodreads.com" | "goodreads.com")
        && path
            .strip_prefix("book/show/")
            .is_some_and(|id| !id.is_empty())
}

/// The `www.` spelling of a Goodreads URL, so both spellings link and dedupe alike.
pub fn canonical_book_url(url: &str) -> String {
    match url.strip_prefix("https://goodreads.com/") {
        Some(rest) => format!("https://www.goodreads.com/{rest}"),
        None => url.to_string(),
    }
}

pub fn parse_rating(html: &str) -> Option<f64> {
    static RE: OnceLock<Regex> = OnceLock::new();
    let re = RE.get_or_init(|| {
        Regex::new(r#""ratingValue"\s*:\s*"?([0-9]+(?:\.[0-9]+)?)"#).expect("valid regex")
    });
    re.captures(html)?.get(1)?.as_str().parse().ok()
}

pub fn fetch_rating(url: &str) -> Result<f64, String> {
    if !is_book_url(url) {
        return Err(format!("{url} is not a Goodreads book page"));
    }
    // Goodreads' origin answers a passing 503 "page unavailable" now and then,
    // sometimes twice in a row, so server errors are retried with a growing
    // pause.
    let mut result = fetch_once(url);
    for attempt in 1..SERVER_ERROR_ATTEMPTS {
        if !matches!(result, Err(Fetch::ServerError(_))) {
            break;
        }
        std::thread::sleep(MIN_GAP * attempt);
        result = fetch_once(url);
    }
    result.map_err(|e| match e {
        Fetch::ServerError(msg) | Fetch::Other(msg) => msg,
    })
}

/// Tries per page when Goodreads answers HTTP 5xx.
const SERVER_ERROR_ATTEMPTS: u32 = 4;

enum Fetch {
    ServerError(String),
    Other(String),
}

fn fetch_once(url: &str) -> Result<f64, Fetch> {
    wait_turn();
    let agent: ureq::Agent = ureq::Agent::config_builder()
        .timeout_global(Some(TIMEOUT))
        .build()
        .into();
    let mut response = agent
        .get(url)
        .header("User-Agent", USER_AGENT)
        .header(
            "Accept",
            "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        )
        .header("Accept-Language", "en-US,en;q=0.9")
        .call()
        .map_err(|e| match e {
            ureq::Error::StatusCode(code) if code >= 500 => {
                Fetch::ServerError(format!("{url}: Goodreads answered HTTP {code}"))
            }
            e => Fetch::Other(format!("{url}: {e}")),
        })?;
    // Goodreads' firewall answers 202 with an empty body when it wants a
    // browser check (after many requests in a short time).
    if response.status().as_u16() == 202 {
        return Err(Fetch::Other(format!(
            "{url}: Goodreads asked for a browser check (HTTP 202); try again later"
        )));
    }
    let html = response
        .body_mut()
        .read_to_string()
        .map_err(|e| Fetch::Other(format!("{url}: {e}")))?;
    parse_rating(&html).ok_or_else(|| Fetch::Other(format!("{url}: no rating on the page")))
}

#[cfg(test)]
mod tests {
    use super::*;

    const FIXTURE: &str = include_str!("../tests/fixtures/goodreads_book.html");

    #[test]
    fn book_urls_only() {
        for ok in [
            "https://www.goodreads.com/book/show/40163119",
            "https://goodreads.com/book/show/40163119-say-nothing",
        ] {
            assert!(is_book_url(ok), "{ok}");
            assert!(canonical_book_url(ok).starts_with("https://www.goodreads.com/book/show/"));
        }
        for bad in [
            "http://www.goodreads.com/book/show/1",
            "https://www.goodreads.com/search?q=x",
            "https://www.goodreads.com/book/show/",
            "https://evil.com/www.goodreads.com/book/show/1",
            "https://www.goodreads.com.evil.com/book/show/1",
            "https://user@www.goodreads.com/book/show/1",
            "https://shop.example.com/dp/1",
        ] {
            assert!(!is_book_url(bad), "{bad}");
        }
    }

    #[test]
    fn parses_json_ld_rating() {
        assert_eq!(parse_rating(FIXTURE), Some(4.47));
        assert_eq!(parse_rating(r#"{"ratingValue": "4.2"}"#), Some(4.2));
        assert_eq!(parse_rating("<html>no score</html>"), None);
    }

    #[test]
    fn refuses_non_book_urls_without_fetching() {
        assert!(fetch_rating("https://example.com/").is_err());
    }
}
