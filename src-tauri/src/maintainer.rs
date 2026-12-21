//! Maya Chen, tinyquery's pretend maintainer: Claude Code with read-only tools
//! reviews the learner's pull request and answers with one JSON object. She
//! never writes code for them; a review that contains code is asked for
//! again once, and anything still code-like is removed before they see it.
use std::path::Path;
use std::sync::LazyLock;

use regex::Regex;
use serde::{Deserialize, Serialize};

use crate::books;
use crate::claude::{self, AiChildren, AiEvent, AiRequest, ClaudeEnv};

/// Most comments one review may hold.
pub const MAX_COMMENTS: usize = 5;
/// Inline code longer than this counts as code even if it looks like a name.
const MAX_NAME_SPAN: usize = 40;

const RETRY_NOTE: &str = "Your last answer broke the format or contained code. Answer again with only the JSON object described above. Describe every change in words, and name files, functions and line numbers only: no code blocks, no corrected lines, no replacement text and no example tests.";

/// Everything Maya sees about one review round.
#[derive(Debug, Clone, Default)]
pub struct ReviewInput {
    /// 1 for the first review, 2 and up for re-reviews.
    pub round: usize,
    pub issue_title: String,
    pub issue_body: String,
    pub contributing: String,
    pub pr_title: String,
    pub pr_body: String,
    pub diff: String,
    pub checks_summary: String,
    /// What she said in earlier rounds, one entry per comment or note.
    pub earlier_comments: Vec<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Verdict {
    Approve,
    RequestChanges,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ReviewComment {
    pub file: String,
    pub line: Option<u32>,
    pub body: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Review {
    pub verdict: Verdict,
    pub summary: String,
    pub comments: Vec<ReviewComment>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct ReviewOutcome {
    pub review: Review,
    /// Claude runs it took: 1, or 2 when the first answer was unusable.
    pub attempts: u32,
    /// True when code-like text was removed before showing it.
    pub code_removed: bool,
}

/// `learner` is `settings::learner_profile` of the user.
pub fn review_prompt(input: &ReviewInput, learner: &str) -> String {
    let mut p = format!(
        "You are Maya Chen, maintainer of tinyquery, a small open source Python and SQL tool. You are reviewing a pull request from a first-time contributor. The current folder is a checkout of their branch; you may read files in it.\n\n{learner}\n\nHow to review:\n- Be kind, specific and brief, like a real maintainer.\n- Check that the pull request fixes the issue, adds a test that would fail without the fix, follows CONTRIBUTING (a line under Unreleased in CHANGELOG.md, 'Fixes #3' in the description, and how it was tested) and passes the checks.\n- Write at most {MAX_COMMENTS} comments.\n- NEVER write code for them: no code blocks, no corrected lines, no replacement text, no diffs and no example tests. Describe what to change and why, and name files, functions and line numbers only.\n"
    );
    if input.round >= 2 {
        p.push_str("- This is review round ");
        p.push_str(&input.round.to_string());
        p.push_str(". Check each of your earlier comments below. Approve when they are addressed and the checks pass, and do not add new minor requests.\n");
    }
    p.push_str(&format!(
        "\nAnswer with only one JSON object and nothing else:\n{{\"verdict\":\"approve\"|\"request_changes\",\"summary\":\"...\",\"comments\":[{{\"file\":\"...\",\"line\":12,\"body\":\"...\"}}]}}\n\nThe issue (#3): {}\n{}\n\nCONTRIBUTING.md:\n{}\n\nPull request #5: {}\nDescription:\n{}\n\nChecks:\n{}\n",
        input.issue_title,
        input.issue_body,
        input.contributing.trim(),
        input.pr_title,
        input.pr_body.trim(),
        input.checks_summary.trim()
    ));
    if input.round >= 2 && !input.earlier_comments.is_empty() {
        p.push_str("\nYour earlier comments:\n");
        for c in &input.earlier_comments {
            p.push_str("- ");
            p.push_str(c);
            p.push('\n');
        }
    }
    p.push_str("\nThe diff against main:\n");
    p.push_str(&input.diff);
    p
}

/// Terminal colour and cursor codes.
pub(crate) static ANSI: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"\x1b\[[0-9;?]*[A-Za-z]").unwrap());
static NAME: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^[A-Za-z0-9_./:#@-]+(\(\))?$").unwrap());

fn text(v: &serde_json::Value) -> String {
    v.as_str().unwrap_or_default().trim().to_string()
}

/// The last JSON object in Claude's answer, read as a review.
pub fn parse_review(stdout: &str) -> Option<Review> {
    let clean = ANSI.replace_all(stdout, "");
    let v = books::extract_json_object(&clean)?;
    let verdict = match v["verdict"].as_str()?.trim().to_lowercase().as_str() {
        "approve" => Verdict::Approve,
        "request_changes" => Verdict::RequestChanges,
        _ => return None,
    };
    let comments = v["comments"]
        .as_array()
        .map(|items| {
            items
                .iter()
                .filter_map(|c| {
                    let body = text(&c["body"]);
                    if body.is_empty() {
                        return None;
                    }
                    let line = c["line"]
                        .as_u64()
                        .or_else(|| c["line"].as_str().and_then(|s| s.trim().parse().ok()))
                        .and_then(|n| u32::try_from(n).ok())
                        .filter(|&n| n > 0);
                    Some(ReviewComment {
                        file: text(&c["file"]),
                        line,
                        body,
                    })
                })
                .collect()
        })
        .unwrap_or_default();
    Some(Review {
        verdict,
        summary: text(&v["summary"]),
        comments,
    })
}

fn indented_code(line: &str) -> bool {
    (line.starts_with("    ") || line.starts_with('\t')) && !line.trim().is_empty()
}

fn code_span(span: &str) -> bool {
    span.chars().count() > MAX_NAME_SPAN || !NAME.is_match(span)
}

/// True for fenced blocks, indented code lines, and inline `code` that is
/// more than a file, function or issue name.
///
/// Known gap, accepted on purpose: code in plain prose or in quotes (a
/// corrected line in 'single quotes') is not caught. Maya quotes short
/// fragments to describe what is wrong, and telling those apart from a
/// replacement line would reject honest reviews. The prompt's rule is the
/// guard there; this filter only catches code laid out as code.
pub fn contains_code(text: &str) -> bool {
    if text.contains("```") || text.contains("~~~") {
        return true;
    }
    if text.lines().any(indented_code) {
        return true;
    }
    text.split('`')
        .enumerate()
        .any(|(i, part)| i % 2 == 1 && code_span(part))
}

fn review_has_code(r: &Review) -> bool {
    contains_code(&r.summary) || r.comments.iter().any(|c| contains_code(&c.body))
}

/// The summary without fenced blocks, indented lines or code spans.
pub fn strip_code(text: &str) -> String {
    let mut out = Vec::new();
    let mut in_fence = false;
    for line in text.lines() {
        let t = line.trim_start();
        if t.starts_with("```") || t.starts_with("~~~") {
            in_fence = !in_fence;
            continue;
        }
        if in_fence || indented_code(line) {
            continue;
        }
        let parts: Vec<&str> = line.split('`').collect();
        let mut kept = String::new();
        for (i, part) in parts.iter().enumerate() {
            if i % 2 == 0 {
                kept.push_str(part);
            } else if i + 1 < parts.len() && !code_span(part) {
                kept.push('`');
                kept.push_str(part);
                kept.push('`');
            } else if i + 1 < parts.len() {
                kept.push_str("(code removed)");
            } else {
                kept.push_str(part);
            }
        }
        out.push(kept);
    }
    out.join("\n").trim().to_string()
}

/// Drop comments that contain code and strip code from the summary.
/// The flag says whether anything was removed.
pub fn sanitize(review: Review) -> (Review, bool) {
    let mut removed = false;
    let comments = review
        .comments
        .into_iter()
        .filter(|c| {
            let bad = contains_code(&c.body);
            removed |= bad;
            !bad
        })
        .take(MAX_COMMENTS)
        .collect();
    let summary = if contains_code(&review.summary) {
        removed = true;
        strip_code(&review.summary)
    } else {
        review.summary
    };
    (
        Review {
            verdict: review.verdict,
            summary,
            comments,
        },
        removed,
    )
}

/// One review: Claude reads the checkout in `cwd`. An answer that cannot be
/// read or contains code is asked for once more; then code is removed.
pub fn review(
    input: &ReviewInput,
    learner: &str,
    cwd: &Path,
    env: &ClaudeEnv,
    children: &AiChildren,
    run_id: Option<&str>,
    on_event: &(dyn Fn(AiEvent) + Sync),
) -> Result<ReviewOutcome, String> {
    let prompt = review_prompt(input, learner);
    let mut last = None;
    for attempts in 1..=2 {
        let text = if attempts == 1 {
            prompt.clone()
        } else {
            format!("{prompt}\n\n{RETRY_NOTE}")
        };
        let mut req = AiRequest::new(cwd, text, claude::READ_TOOLS);
        req.run_id = run_id.map(String::from);
        let out = claude::run(&req, env, children, on_event)?;
        if !out.ok {
            return Err(out.error(&env.signed_out));
        }
        match parse_review(&out.result) {
            Some(r) if !review_has_code(&r) && r.comments.len() <= MAX_COMMENTS => {
                return Ok(ReviewOutcome {
                    review: r,
                    attempts,
                    code_removed: false,
                })
            }
            Some(r) => last = Some(r),
            None => {}
        }
    }
    match last {
        Some(r) => {
            let (review, code_removed) = sanitize(r);
            Ok(ReviewOutcome {
                review,
                attempts: 2,
                code_removed,
            })
        }
        None => Err("Maya's review could not be read. Ask for review again.".into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn input(round: usize) -> ReviewInput {
        ReviewInput {
            round,
            issue_title: "top shows one more customer than asked for".into(),
            issue_body: "Run top with 3 and count 4 rows.".into(),
            contributing: "Every bug fix needs a test.".into(),
            pr_title: "Fix top".into(),
            pr_body: "Fixes #3".into(),
            diff: "diff --git a/queries/top_customers.sql".into(),
            checks_summary: "Tests: passed\nLint: passed".into(),
            earlier_comments: vec!["tests/test_report.py:20: add a test for the count".into()],
        }
    }

    #[test]
    fn prompt_has_the_rules_the_format_and_the_profile() {
        let p = review_prompt(&input(1), "About the learner: they are advanced in Go.");
        assert!(p.contains("NEVER write code for them"));
        assert!(p.contains("no code blocks, no corrected lines, no replacement text"));
        assert!(p.contains(r#"{"verdict":"approve"|"request_changes""#));
        assert!(p.contains("\n\nAbout the learner: they are advanced in Go.\n\nHow to review"));
        assert!(p.contains("Maya Chen"));
        assert!(p.contains("diff --git a/queries/top_customers.sql"));
        assert!(!p.contains("add a test for the count"));
        let p2 = review_prompt(&input(2), "L");
        assert!(p2.contains("Your earlier comments:\n- tests/test_report.py:20: add a test"));
        assert!(p2.contains("do not add new minor requests"));
    }

    #[test]
    fn parse_takes_the_last_object_after_prose() {
        let out = "\x1b[32mHere is an example {\"verdict\":\"approve\"}\x1b[0m\nAnd my review:\n{\"verdict\":\"request_changes\",\"summary\":\"Close {almost}.\",\"comments\":[{\"file\":\"tests/test_report.py\",\"line\":\"21\",\"body\":\"Add a test.\"},{\"file\":\"x\",\"body\":\" \"}]}\nThanks";
        let r = parse_review(out).unwrap();
        assert_eq!(r.verdict, Verdict::RequestChanges);
        assert_eq!(r.summary, "Close {almost}.");
        assert_eq!(
            r.comments,
            vec![ReviewComment {
                file: "tests/test_report.py".into(),
                line: Some(21),
                body: "Add a test.".into()
            }]
        );
        assert!(parse_review("no json here").is_none());
        assert!(parse_review(r#"{"verdict":"maybe"}"#).is_none());
    }

    #[test]
    fn code_is_detected() {
        for code in [
            "Try this:\n```sql\nLIMIT :n;\n```",
            "~~~\nx\n~~~",
            "Change it to:\n    LIMIT :n;",
            "Change it to:\n\tLIMIT :n;",
            "Use `LIMIT :n` instead.",
            "Add `self.assertEqual(len(rows), 3)` to the test.",
            "See `a_very_long_name_that_goes_on_and_on_for_ever.sql`.",
        ] {
            assert!(contains_code(code), "{code:?}");
        }
        for fine in [
            "Look at `queries/top_customers.sql` line 5.",
            "This fixes #3.",
            "The `#3` issue and `top_customers()` in `tinyquery/queries.py`.",
            "A list:\n- one\n  - two",
        ] {
            assert!(!contains_code(fine), "{fine:?}");
        }
    }

    #[test]
    fn sanitize_drops_code_comments_and_blocks() {
        let review = Review {
            verdict: Verdict::RequestChanges,
            summary: "Nearly there.\n```\nLIMIT :n;\n```\nSee `queries/top_customers.sql` and `LIMIT :n`.".into(),
            comments: vec![
                ReviewComment {
                    file: "tests/test_report.py".into(),
                    line: Some(20),
                    body: "Add `self.assertEqual(len(rows), 3)`.".into(),
                },
                ReviewComment {
                    file: "CHANGELOG.md".into(),
                    line: None,
                    body: "Add a line under Unreleased.".into(),
                },
            ],
        };
        let (clean, removed) = sanitize(review);
        assert!(removed);
        assert_eq!(clean.comments.len(), 1);
        assert_eq!(clean.comments[0].file, "CHANGELOG.md");
        assert!(!contains_code(&clean.summary), "{}", clean.summary);
        assert!(clean.summary.starts_with("Nearly there."));
        assert!(clean.summary.contains("`queries/top_customers.sql`"));
        let fine = Review {
            verdict: Verdict::Approve,
            summary: "Thanks!".into(),
            comments: Vec::new(),
        };
        assert_eq!(sanitize(fine.clone()), (fine, false));
    }
}
