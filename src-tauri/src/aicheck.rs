//! The AI check: after a step's check, Claude Code reads the learner's
//! folder with read-only tools and gives short feedback with one hint. It
//! never writes code for them: a reply with code is asked for once more,
//! then any code left is removed before they see it.
use std::path::Path;

use serde::Serialize;

use crate::catalog::Activity;
use crate::checks::CheckResult;
use crate::claude::{self, AiChildren, AiEvent, AiRequest, ClaudeEnv};
use crate::maintainer::{contains_code, strip_code};
use crate::understand::TEACHING_PREFIX;

/// Output lines of the check that go into the prompt.
pub const OUTPUT_LINES: usize = 60;
/// The result comes from the frontend: only this much of it is used.
const MAX_ITEMS: usize = 20;
const MAX_FIELD_CHARS: usize = 300;

pub const RULES: &str = "Reply in at most 120 words: what works, what is wrong or missing, and one hint or guiding question. Do not state the fix: never say which symbol, value, keyword or change would make it work, and do not list other ways to fix it; point them to where to look and let them find it. Start with what you found, not with praise or stock phrases such as \"You're almost there\" or \"Great job\". Never write code for them: no code blocks, no corrected lines; name files, functions and line numbers only. Put no code in backticks, not even Python or SQL for a comparison: describe it in words.";

const RETRY_NOTE: &str = "Your last answer contained code. Answer again in at most 120 words with no code at all: no code blocks, no code spans with statements, no corrected lines and no replacement text. Describe the problem in words and name files, functions and line numbers only.";

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Feedback {
    pub text: String,
    /// True when code-like text was removed before showing it.
    pub code_removed: bool,
}

/// One line: multi-line values (a list of printed lines) are joined with " / ".
fn cut(text: &str) -> String {
    let joined = text
        .lines()
        .map(str::trim)
        .filter(|l| !l.is_empty())
        .collect::<Vec<_>>()
        .join(" / ");
    let t = joined.as_str();
    let short: String = t.chars().take(MAX_FIELD_CHARS).collect();
    if short.len() < t.len() {
        format!("{short}…")
    } else {
        short
    }
}

pub fn prompt(
    activity: &Activity,
    step_text: &str,
    result: &CheckResult,
    open_file: &str,
    learner: &str,
) -> String {
    let mut p = format!(
        "{TEACHING_PREFIX}\n\n{learner}\n\nThey are doing the Hobby Hub activity \"{}\". The step they are on:\n{}\n\nHobby Hub ran the step's check and it {}.\n",
        activity.title,
        step_text.trim(),
        if result.passed { "passed" } else { "did not pass yet" }
    );
    for item in result.items.iter().take(MAX_ITEMS) {
        let state = if item.passed { "passed" } else { "failed" };
        // A check.py report item has no expected value, only what is wrong.
        let line = match (
            item.expected.trim().is_empty(),
            item.actual.trim().is_empty(),
        ) {
            (true, true) => format!("- {} ({state})\n", cut(&item.label)),
            (true, false) => format!(
                "- {} ({state}): what is wrong: {}\n",
                cut(&item.label),
                cut(&item.actual)
            ),
            _ => format!(
                "- {} ({state}): expected {}; they got {}\n",
                cut(&item.label),
                cut(&item.expected),
                cut(&item.actual)
            ),
        };
        p.push_str(&line);
    }
    if let Some(hint) = result.hint.as_deref().filter(|h| !h.trim().is_empty()) {
        p.push_str(&format!(
            "\nHobby Hub already showed them this hint: \"{}\". Do not repeat it, and do not say more about the fix than it does.\n",
            cut(hint)
        ));
    }
    let lines: Vec<String> = result.output.lines().map(cut).collect();
    let tail = &lines[lines.len().saturating_sub(OUTPUT_LINES)..];
    if !tail.is_empty() {
        p.push_str(&format!("\nThe end of the output:\n{}\n", tail.join("\n")));
    }
    p.push_str(&format!(
        "\nThe current folder is their project; read the files that matter, starting with {open_file}. {RULES}"
    ));
    p
}

/// Feedback on one check result, from Claude reading `folder` read-only.
#[allow(clippy::too_many_arguments)]
pub fn feedback(
    activity: &Activity,
    step: usize,
    result: &CheckResult,
    folder: &Path,
    learner: &str,
    env: &ClaudeEnv,
    children: &AiChildren,
    run_id: Option<&str>,
    on_event: &(dyn Fn(AiEvent) + Sync),
) -> Result<Feedback, String> {
    let step_text = step
        .checked_sub(1)
        .and_then(|i| activity.steps.get(i))
        .map(|s| s.text.as_str())
        .ok_or_else(|| format!("{} has no step {step}", activity.title))?;
    let open_file = activity.open_file.as_deref().unwrap_or("README.md");
    let base = prompt(activity, step_text, result, open_file, learner);
    let mut last = String::new();
    for attempt in 1..=2 {
        let text = if attempt == 1 {
            base.clone()
        } else {
            format!("{base}\n\n{RETRY_NOTE}")
        };
        let mut req = AiRequest::new(folder, text, claude::READ_TOOLS);
        req.run_id = run_id.map(String::from);
        let out = claude::run(&req, env, children, on_event)?;
        if !out.ok {
            return Err(out.error(&env.signed_out));
        }
        let answer = out.result.trim().to_string();
        if !answer.is_empty() && !contains_code(&answer) {
            return Ok(Feedback {
                text: answer,
                code_removed: false,
            });
        }
        if !answer.is_empty() {
            last = answer;
        }
    }
    let text = strip_code(&last);
    if text.is_empty() {
        return Err("Claude's feedback could not be shown. Ask again.".into());
    }
    Ok(Feedback {
        text,
        code_removed: true,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::catalog;
    use crate::checks::CheckItem;
    use std::os::unix::fs::PermissionsExt;
    use std::sync::Mutex;

    fn result() -> CheckResult {
        CheckResult {
            passed: false,
            items: vec![CheckItem {
                label: "Prints exactly these lines".into(),
                passed: false,
                expected: "10 lines: 1, 4, 9, 16, 25, 36, 49, 64, 81, 100".into(),
                actual: "line 2: 2 (expected 4)".into(),
            }],
            hint: Some("Use a for loop.".into()),
            output: (1..=100).map(|n| format!("out {n}\n")).collect(),
            exit_code: Some(0),
            timed_out: false,
        }
    }

    const LEARNER: &str = "About the learner: they are advanced in Go.";

    fn rust_book() -> Activity {
        catalog::load()
            .unwrap()
            .get("rust-book-ch3")
            .unwrap()
            .clone()
    }

    #[test]
    fn prompt_teaches_and_forbids_code() {
        let a = rust_book();
        let p = prompt(&a, &a.steps[3].text, &result(), "src/main.rs", LEARNER);
        assert!(p.starts_with(TEACHING_PREFIX));
        assert!(p.contains(&format!("\n\n{LEARNER}\n\nThey are doing")));
        assert!(p.contains("\"The Rust Book, chapter 3: Common Programming Concepts\""));
        assert!(p.contains(&a.steps[3].text));
        assert!(p.contains("it did not pass yet"));
        assert!(p.contains("- Prints exactly these lines (failed): expected 10 lines: 1, 4, 9, 16, 25, 36, 49, 64, 81, 100; they got line 2: 2 (expected 4)"));
        assert!(p.contains("starting with src/main.rs"));
        assert!(p.contains(
            "Hobby Hub already showed them this hint: \"Use a for loop.\". Do not repeat it"
        ));
        assert!(p.contains("Do not state the fix"));
        assert!(p.contains("not with praise or stock phrases such as \"You're almost there\""));
        assert!(p.contains("Never write code for them: no code blocks, no corrected lines"));
        assert!(p.contains("\nout 41\n") && !p.contains("\nout 40\n"));
        assert!(p.ends_with(RULES));
        let mut lines = result();
        lines.items[0].expected = "1\n4\n9".into();
        lines.items[0].actual = "1\n2\n\nLine 2 is \"2\", expected \"4\"".into();
        lines.items.push(CheckItem {
            label: "No merge in progress".into(),
            passed: false,
            expected: String::new(),
            actual: "finish the merge".into(),
        });
        lines.items.push(CheckItem {
            label: "main is checked out".into(),
            passed: true,
            expected: String::new(),
            actual: String::new(),
        });
        lines.hint = None;
        let p = prompt(&a, "step", &lines, "src/main.rs", LEARNER);
        assert!(
            p.contains("expected 1 / 4 / 9; they got 1 / 2 / Line 2 is \"2\", expected \"4\"\n")
        );
        assert!(p.contains("- No merge in progress (failed): what is wrong: finish the merge\n"));
        assert!(p.contains("- main is checked out (passed)\n"));
        assert!(!p.contains("already showed them"));
        let mut huge = result();
        huge.items[0].actual = "x".repeat(5000);
        huge.items = vec![huge.items[0].clone(); 50];
        let p = prompt(&a, "step", &huge, "src/main.rs", LEARNER);
        assert_eq!(p.matches("- Prints exactly").count(), MAX_ITEMS);
        assert!(p.len() < 20_000);
    }

    /// A fake `claude` that answers `first` on its first run and `second`
    /// after that, recording each prompt.
    fn fake_claude(first: &str, second: &str) -> tempfile::TempDir {
        let dir = tempfile::tempdir().unwrap();
        let d = dir.path().display();
        let line = |text: &str| {
            serde_json::json!({"type":"result","subtype":"success","is_error":false,"result":text,"session_id":"s"}).to_string()
        };
        std::fs::write(dir.path().join("first.jsonl"), line(first)).unwrap();
        std::fs::write(dir.path().join("second.jsonl"), line(second)).unwrap();
        let script = format!(
            "#!/bin/sh\nn=$(ls '{d}' | grep -c '^prompt')\ncat > '{d}/prompt'$n\nif [ \"$n\" = 0 ]; then cat '{d}/first.jsonl'; else cat '{d}/second.jsonl'; fi\n"
        );
        let bin = dir.path().join("claude");
        std::fs::write(&bin, script).unwrap();
        std::fs::set_permissions(&bin, std::fs::Permissions::from_mode(0o755)).unwrap();
        dir
    }

    fn ask(dir: &tempfile::TempDir) -> Result<Feedback, String> {
        let path = format!("{}:/usr/bin:/bin", dir.path().display());
        let events = Mutex::new(Vec::new());
        feedback(
            &rust_book(),
            4,
            &result(),
            dir.path(),
            LEARNER,
            &ClaudeEnv::from_path(&path),
            &AiChildren::default(),
            None,
            &|e| events.lock().unwrap().push(e),
        )
    }

    fn prompts(dir: &tempfile::TempDir) -> Vec<String> {
        (0..3)
            .filter_map(|n| std::fs::read_to_string(dir.path().join(format!("prompt{n}"))).ok())
            .collect()
    }

    #[test]
    fn plain_feedback_is_returned_after_one_run() {
        let dir = fake_claude(
            "Line 3 of src/main.rs prints n, not n times n. What should each line show?",
            "unused",
        );
        let f = ask(&dir).unwrap();
        assert_eq!(
            f.text,
            "Line 3 of src/main.rs prints n, not n times n. What should each line show?"
        );
        assert!(!f.code_removed);
        let p = prompts(&dir);
        assert_eq!(p.len(), 1);
        assert!(p[0].contains(RULES));
    }

    #[test]
    fn code_is_asked_for_again_then_stripped() {
        let code = "Close! Change it to:\n```rust\nprintln!(\"{}\", n * n);\n```\nThen run it.";
        let dir = fake_claude(code, "Better: use `println!(\"{}\", n * n)` on line 3.");
        let f = ask(&dir).unwrap();
        assert!(f.code_removed);
        assert!(!contains_code(&f.text), "{}", f.text);
        assert!(f.text.contains("on line 3"), "{}", f.text);
        let p = prompts(&dir);
        assert_eq!(p.len(), 2);
        assert!(!p[0].contains(RETRY_NOTE));
        assert!(p[1].ends_with(RETRY_NOTE));
        let fixed = fake_claude(code, "Line 3 prints n. Multiply first.");
        let f = ask(&fixed).unwrap();
        assert_eq!(f.text, "Line 3 prints n. Multiply first.");
        assert!(!f.code_removed);
    }

    #[test]
    fn a_signed_out_run_gives_the_sign_in_message() {
        let dir = tempfile::tempdir().unwrap();
        let line = r#"{"type":"result","subtype":"success","is_error":true,"result":"API Error: Could not load credentials"}"#;
        std::fs::write(dir.path().join("out.jsonl"), line).unwrap();
        let script = format!(
            "#!/bin/sh\ncat > /dev/null\ncat '{}/out.jsonl'\necho 'HTTP 401: please sign in again' >&2\nexit 1\n",
            dir.path().display()
        );
        let bin = dir.path().join("claude");
        std::fs::write(&bin, script).unwrap();
        std::fs::set_permissions(&bin, std::fs::Permissions::from_mode(0o755)).unwrap();
        assert_eq!(ask(&dir).unwrap_err(), claude::SIGNED_OUT);
        assert!(ask(&tempfile::tempdir().unwrap())
            .unwrap_err()
            .contains("could not start claude"));
    }
}
