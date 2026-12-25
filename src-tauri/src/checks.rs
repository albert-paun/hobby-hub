//! Step checks: run a step's check (an argv from the embedded catalog) in
//! the activity folder, then judge its output against what the step
//! expects. Every expectation becomes one item with what was expected and
//! what the learner got, so a failing check says exactly what is missing.
use std::io::{Read, Write};
use std::path::Path;
use std::process::{Command, Stdio};
use std::time::Duration;

use regex::Regex;
use serde::{Deserialize, Serialize};

use crate::catalog::{ExitExpect, StepCheck};
use crate::maintainer::ANSI;
use crate::procs::{self, Children, Ended};

/// How long a check may run when the catalog does not say.
pub const DEFAULT_TIMEOUT_SECS: u64 = 60;
/// Stdout and stderr are each kept up to this size; the rest is read and dropped.
pub const MAX_CAPTURE: usize = 256 * 1024;
/// Lines of output kept for "Show output".
pub const OUTPUT_LINES: usize = 80;
/// Longest piece of the learner's output quoted in an item.
const QUOTE_CHARS: usize = 200;

/// One expectation and how it went.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct CheckItem {
    pub label: String,
    pub passed: bool,
    pub expected: String,
    pub actual: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct CheckResult {
    pub passed: bool,
    pub items: Vec<CheckItem>,
    /// Only when the check failed.
    pub hint: Option<String>,
    /// The last lines of stdout, then stderr.
    pub output: String,
    pub exit_code: Option<i32>,
    pub timed_out: bool,
}

/// Run `check` in `folder` and judge it. Stopped with `children.cancel(run_id)`.
pub fn run(
    check: &StepCheck,
    folder: &Path,
    path: &str,
    children: &Children,
    run_id: Option<&str>,
) -> Result<CheckResult, String> {
    let (program, args) = check
        .argv
        .split_first()
        .ok_or("This check has nothing to run.")?;
    let mut cmd = Command::new(program);
    cmd.args(args)
        .current_dir(folder)
        .env("PATH", path)
        .env("NO_COLOR", "1")
        .env("CARGO_TERM_COLOR", "never")
        .env("TERM", "dumb")
        .env("PYTHONUNBUFFERED", "1")
        .stdin(if check.stdin.is_some() {
            Stdio::piped()
        } else {
            Stdio::null()
        })
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    let mut child = procs::own_group(&mut cmd)
        .spawn()
        .map_err(|e| format!("could not start {program}: {e}"))?;
    let stdin = child.stdin.take();
    let stdout = child.stdout.take();
    let stderr = child.stderr.take();
    let key = children.insert(run_id, child)?;
    let timeout = check.timeout_secs.unwrap_or(DEFAULT_TIMEOUT_SECS);
    let (ended, out, err) = std::thread::scope(|s| {
        s.spawn(|| {
            if let (Some(mut w), Some(text)) = (stdin, check.stdin.as_deref()) {
                // A program that exits without reading it all closes the pipe.
                let _ = w.write_all(text.as_bytes());
            }
        });
        let out = s.spawn(|| capture(stdout));
        let err = s.spawn(|| capture(stderr));
        let ended = children.wait(&key, Some(Duration::from_secs(timeout)));
        (
            ended,
            out.join().unwrap_or_default(),
            err.join().unwrap_or_default(),
        )
    });
    match ended? {
        Ended::Exited(status) => Ok(judge(check, &out, &err, status.code(), false)),
        Ended::TimedOut => Ok(judge(check, &out, &err, None, true)),
        Ended::Stopped => Err("stopped".into()),
    }
}

/// Read a pipe to its end, keeping the first `MAX_CAPTURE` bytes, without
/// colour codes or carriage returns.
fn capture(pipe: Option<impl Read>) -> String {
    let Some(mut pipe) = pipe else {
        return String::new();
    };
    let mut kept = Vec::new();
    let mut buf = [0u8; 8192];
    loop {
        match pipe.read(&mut buf) {
            Ok(0) | Err(_) => break,
            Ok(n) => {
                let room = MAX_CAPTURE.saturating_sub(kept.len());
                kept.extend_from_slice(&buf[..n.min(room)]);
            }
        }
    }
    let text = String::from_utf8_lossy(&kept);
    ANSI.replace_all(&text, "").replace("\r\n", "\n")
}

fn quote(text: &str) -> String {
    let t = text.trim();
    let short: String = t.chars().take(QUOTE_CHARS).collect();
    if short.len() < t.len() {
        format!("\"{short}…\"")
    } else {
        format!("\"{short}\"")
    }
}

fn last_line(text: &str) -> Option<&str> {
    text.lines().rev().find(|l| !l.trim().is_empty())
}

const NOT_PRINTED: &str = "not printed";
const NOT_IN_OUTPUT: &str = "not in the output";
const LAST_LINE: &str = "; the last line was ";

/// What the learner got when a string was not found.
fn not_found(text: &str) -> String {
    match last_line(text) {
        None => "nothing was printed".into(),
        Some(line) => format!("{NOT_PRINTED}{LAST_LINE}{}", quote(line)),
    }
}

/// Several missing strings would each repeat the same "the last line was"
/// quote: only the first failed item that quotes a line keeps it.
fn say_last_line_once(items: &mut [CheckItem]) {
    let mut said: Vec<String> = Vec::new();
    for item in items.iter_mut().filter(|i| !i.passed) {
        for short in [NOT_PRINTED, NOT_IN_OUTPUT] {
            let Some(line) = item.actual.strip_prefix(&format!("{short}{LAST_LINE}")) else {
                continue;
            };
            if said.iter().any(|s| s == line) {
                item.actual = short.to_string();
            } else {
                said.push(line.to_string());
            }
            break;
        }
    }
}

fn line_with<'a>(text: &'a str, needle: &str) -> Option<&'a str> {
    text.lines().find(|l| l.contains(needle))
}

/// The line that says what went wrong: a Python exception, a Rust panic
/// message or the first `error` line.
fn error_line(stdout: &str, stderr: &str) -> Option<String> {
    if stderr.contains("Traceback") {
        return last_line(stderr).map(|l| l.trim().to_string());
    }
    let lines: Vec<&str> = stderr.lines().chain(stdout.lines()).collect();
    for (i, line) in lines.iter().enumerate() {
        let t = line.trim();
        if t.contains("panicked at") {
            let next = lines.get(i + 1).map(|l| l.trim()).unwrap_or_default();
            return Some(if t.ends_with(':') && !next.is_empty() {
                format!("{t} {next}")
            } else {
                t.to_string()
            });
        }
        if t.starts_with("error") || t.starts_with("Error") {
            return Some(t.to_string());
        }
    }
    None
}

/// Lines without trailing spaces, and without blank lines at either end.
fn trimmed_lines(text: &str) -> Vec<&str> {
    let lines: Vec<&str> = text.lines().map(str::trim_end).collect();
    let start = lines
        .iter()
        .position(|l| !l.is_empty())
        .unwrap_or(lines.len());
    let end = lines
        .iter()
        .rposition(|l| !l.is_empty())
        .map_or(start, |i| i + 1);
    lines[start..end].to_vec()
}

/// Lines shown one per line, as the program prints them.
fn stacked(lines: &[&str]) -> String {
    const SHOWN: usize = 12;
    let mut parts: Vec<&str> = lines.iter().take(SHOWN).copied().collect();
    if lines.len() > SHOWN {
        parts.push("…");
    }
    parts.join("\n")
}

fn lines_item(want: &[String], stdout: &str) -> CheckItem {
    let got = trimmed_lines(stdout);
    let want_trimmed: Vec<&str> = want.iter().map(|l| l.trim_end()).collect();
    let mismatch = got.iter().zip(&want_trimmed).position(|(g, w)| g != w);
    // What the program printed, then the first line that differs.
    let note = match mismatch {
        Some(i) => Some(format!(
            "Line {} is {}, expected {}",
            i + 1,
            quote(got[i]),
            quote(want_trimmed[i])
        )),
        None if got.is_empty() => None,
        None if got.len() < want.len() => Some(format!(
            "Line {} is missing: {}",
            got.len() + 1,
            quote(want_trimmed[got.len()])
        )),
        None if got.len() > want.len() => Some(format!(
            "Line {} is extra: {}",
            want.len() + 1,
            quote(got[want.len()])
        )),
        None => None,
    };
    let (passed, actual) = match note {
        Some(note) => (false, format!("{}\n\n{note}", stacked(&got))),
        None if got.is_empty() => (false, "nothing was printed".to_string()),
        None => (true, format!("the same {} lines", want.len())),
    };
    CheckItem {
        label: "Prints exactly these lines".into(),
        passed,
        expected: stacked(&want_trimmed),
        actual,
    }
}

/// How the check's typed input reads in a message.
fn typed(stdin: &str) -> String {
    let lines: Vec<String> = stdin.lines().map(|l| format!("\"{l}\"")).collect();
    let shown = if lines.len() <= 4 {
        lines.join(", ")
    } else {
        format!("{} … {}", lines[..3].join(", "), lines[lines.len() - 1])
    };
    if lines.len() == 1 {
        format!("the check typed {shown} and pressed Enter")
    } else {
        format!("the check typed {shown}, pressing Enter after each")
    }
}

static REPORT_LINE: std::sync::LazyLock<Regex> =
    std::sync::LazyLock::new(|| Regex::new(r"^(PASS|FAIL)  (.+)$").unwrap());

/// check.py's `PASS  name` / `FAIL  name` lines. A report item has no
/// expected value: the indented line under a FAIL says what is wrong, and
/// goes in `actual` (empty when check.py printed none).
fn report_items(stdout: &str) -> Vec<CheckItem> {
    let lines: Vec<&str> = stdout.lines().collect();
    let mut items = Vec::new();
    for (i, line) in lines.iter().enumerate() {
        let Some(caps) = REPORT_LINE.captures(line.trim_end()) else {
            continue;
        };
        let passed = &caps[1] == "PASS";
        let problem = lines
            .get(i + 1)
            .filter(|l| l.starts_with(' ') && !l.trim().is_empty())
            .map(|l| l.trim().to_string());
        items.push(CheckItem {
            label: caps[2].trim().to_string(),
            passed,
            expected: String::new(),
            actual: if passed {
                String::new()
            } else {
                problem.unwrap_or_default()
            },
        });
    }
    items
}

/// The last `OUTPUT_LINES` lines of stdout followed by stderr.
fn output_tail(stdout: &str, stderr: &str) -> String {
    let mut all = stdout.trim_end().to_string();
    if !stderr.trim().is_empty() {
        if !all.is_empty() {
            all.push('\n');
        }
        all.push_str(stderr.trim_end());
    }
    let lines: Vec<&str> = all.lines().collect();
    lines[lines.len().saturating_sub(OUTPUT_LINES)..].join("\n")
}

/// Judge a finished (or timed-out) run against the check. Pure.
pub fn judge(
    check: &StepCheck,
    stdout: &str,
    stderr: &str,
    exit: Option<i32>,
    timed_out: bool,
) -> CheckResult {
    let e = &check.expect;
    let both = format!("{stdout}\n{stderr}");
    let mut items = Vec::new();
    if timed_out {
        let secs = check.timeout_secs.unwrap_or(DEFAULT_TIMEOUT_SECS);
        let mut actual = format!("still running after {secs} s");
        if let Some(stdin) = check.stdin.as_deref() {
            actual.push_str(&format!(
                "; {}, so it may be waiting for more input",
                typed(stdin)
            ));
        }
        items.push(CheckItem {
            label: "Finishes in time".into(),
            passed: false,
            expected: format!("finishes within {secs} s"),
            actual,
        });
    } else {
        let mut exit_item = e.exit.map(|want| {
            let ok = match want {
                ExitExpect::Success => exit == Some(0),
                ExitExpect::Failure => exit != Some(0),
            };
            let mut actual = match exit {
                Some(code) => format!("exit code {code}"),
                None => "stopped by a signal".to_string(),
            };
            if exit != Some(0) {
                if let Some(line) = error_line(stdout, stderr) {
                    actual.push_str(&format!(": {}", quote(&line)));
                }
            }
            match want {
                ExitExpect::Success => CheckItem {
                    label: "Runs without errors".into(),
                    passed: ok,
                    expected: "exit code 0".into(),
                    actual,
                },
                ExitExpect::Failure => CheckItem {
                    label: "Stops with an error".into(),
                    passed: ok,
                    expected: "an error and a non-zero exit code".into(),
                    actual,
                },
            }
        });
        let mut report = Vec::new();
        if e.report {
            report = report_items(stdout);
            // A FAIL line already explains a failed exit.
            if report.iter().any(|i| !i.passed) {
                exit_item = None;
            }
        }
        items.extend(exit_item);
        if let Some(want) = &e.stdout_lines {
            items.push(lines_item(want, stdout));
        }
        for s in &e.stdout_has {
            let found = line_with(stdout, s);
            items.push(CheckItem {
                label: format!("Prints \"{s}\""),
                passed: found.is_some(),
                expected: s.clone(),
                actual: found.map_or_else(|| not_found(stdout), quote),
            });
        }
        if !e.stdout_any.is_empty() {
            let found = e.stdout_any.iter().find_map(|s| line_with(stdout, s));
            let options: Vec<String> = e.stdout_any.iter().map(|s| format!("\"{s}\"")).collect();
            let expected = match options.split_last() {
                Some((last, rest)) if !rest.is_empty() => {
                    format!("{} or {last}", rest.join(", "))
                }
                _ => options.join(""),
            };
            items.push(CheckItem {
                label: "Prints one of these".into(),
                passed: found.is_some(),
                expected,
                actual: found.map_or_else(|| not_found(stdout), quote),
            });
        }
        for s in &e.stdout_lacks {
            let found = line_with(stdout, s);
            items.push(CheckItem {
                label: format!("Does not print \"{s}\""),
                passed: found.is_none(),
                expected: format!("no line with \"{s}\""),
                actual: found
                    .map_or_else(|| "not printed".into(), |l| format!("printed {}", quote(l))),
            });
        }
        if let Some(re) = &e.stdout_regex {
            let found = Regex::new(re)
                .ok()
                .and_then(|r| r.find(stdout).map(|m| m.as_str().to_string()));
            items.push(CheckItem {
                label: "Prints a line that matches".into(),
                passed: found.is_some(),
                expected: format!("a line matching {re}"),
                actual: found.map_or_else(|| not_found(stdout), |m| quote(&m)),
            });
        }
        for s in &e.output_has {
            let found = line_with(&both, s);
            items.push(CheckItem {
                label: format!("Says \"{s}\""),
                passed: found.is_some(),
                expected: s.clone(),
                actual: found.map_or_else(
                    || match last_line(&both) {
                        None => "nothing was printed".into(),
                        Some(l) => format!("{NOT_IN_OUTPUT}{LAST_LINE}{}", quote(l)),
                    },
                    quote,
                ),
            });
        }
        if e.report {
            if report.is_empty() {
                report.push(CheckItem {
                    label: "check.py report".into(),
                    passed: false,
                    expected: "PASS and FAIL lines".into(),
                    actual: match last_line(&both) {
                        None => "nothing was printed".into(),
                        Some(l) => format!("no PASS or FAIL lines; it printed {}", quote(l)),
                    },
                });
            }
            items.extend(report);
        }
    }
    say_last_line_once(&mut items);
    let passed = !items.is_empty() && items.iter().all(|i| i.passed);
    CheckResult {
        passed,
        hint: (!passed).then(|| check.hint.clone()),
        items,
        output: output_tail(stdout, stderr),
        exit_code: exit,
        timed_out,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::catalog::Expect;

    fn check(expect: Expect) -> StepCheck {
        StepCheck {
            argv: vec!["/bin/sh".into(), "-c".into(), "true".into()],
            stdin: None,
            timeout_secs: None,
            expect,
            hint: "Look at chapter 3.5.".into(),
            label: None,
            dir: None,
        }
    }

    fn item(label: &str, passed: bool, expected: &str, actual: &str) -> CheckItem {
        CheckItem {
            label: label.into(),
            passed,
            expected: expected.into(),
            actual: actual.into(),
        }
    }

    fn sh(script: &str) -> StepCheck {
        let mut c = check(Expect {
            exit: Some(ExitExpect::Success),
            ..Expect::default()
        });
        c.argv[2] = script.into();
        c
    }

    #[test]
    fn exit_success_and_failure() {
        let c = check(Expect {
            exit: Some(ExitExpect::Success),
            ..Expect::default()
        });
        let ok = judge(&c, "hi\n", "", Some(0), false);
        assert!(ok.passed);
        assert_eq!(ok.hint, None);
        assert_eq!(
            ok.items,
            vec![item(
                "Runs without errors",
                true,
                "exit code 0",
                "exit code 0"
            )]
        );
        let rust =
            "error[E0384]: cannot assign twice to immutable variable `x`\n --> src/main.rs:4:5\n";
        let bad = judge(&c, "", rust, Some(101), false);
        assert!(!bad.passed);
        assert_eq!(bad.hint.as_deref(), Some("Look at chapter 3.5."));
        assert_eq!(
            bad.items[0].actual,
            "exit code 101: \"error[E0384]: cannot assign twice to immutable variable `x`\""
        );
        let py = "Traceback (most recent call last):\n  File \"main.py\", line 3, in <module>\nNameError: name 'x' is not defined\n";
        assert_eq!(
            judge(&c, "", py, Some(1), false).items[0].actual,
            "exit code 1: \"NameError: name 'x' is not defined\""
        );
        let panic = "thread 'main' panicked at src/main.rs:12:47:\nPlease type a number!: ParseIntError { kind: InvalidDigit }\n";
        assert_eq!(
            judge(&c, "", panic, Some(101), false).items[0].actual,
            "exit code 101: \"thread 'main' panicked at src/main.rs:12:47: Please type a number!: ParseIntError { kind: InvalidDigit }\""
        );
        let f = check(Expect {
            exit: Some(ExitExpect::Failure),
            ..Expect::default()
        });
        assert_eq!(
            judge(&f, "", rust, Some(101), false).items[0],
            item(
                "Stops with an error",
                true,
                "an error and a non-zero exit code",
                "exit code 101: \"error[E0384]: cannot assign twice to immutable variable `x`\""
            )
        );
        let ran = judge(&f, "x is 6\n", "", Some(0), false);
        assert!(!ran.passed);
        assert_eq!(ran.items[0].actual, "exit code 0");
    }

    #[test]
    fn stdout_lines_ignore_trailing_spaces_and_blank_ends() {
        let want: Vec<String> = (1..=10).map(|n: u32| (n * n).to_string()).collect();
        let c = check(Expect {
            stdout_lines: Some(want.clone()),
            ..Expect::default()
        });
        let squares = format!("\n{}  \n\n", want.join(" \n"));
        let ok = judge(&c, &squares, "", Some(0), false);
        assert_eq!(
            ok.items,
            vec![item(
                "Prints exactly these lines",
                true,
                "1\n4\n9\n16\n25\n36\n49\n64\n81\n100",
                "the same 10 lines"
            )]
        );
        let counting: String = (1..=10).map(|n| format!("{n}\n")).collect();
        let bad = judge(&c, &counting, "", Some(0), false);
        assert!(!bad.passed);
        assert_eq!(
            bad.items[0].actual,
            "1\n2\n3\n4\n5\n6\n7\n8\n9\n10\n\nLine 2 is \"2\", expected \"4\""
        );
        let short: String = want[..9].iter().map(|n| format!("{n}\n")).collect();
        assert_eq!(
            judge(&c, &short, "", Some(0), false).items[0].actual,
            "1\n4\n9\n16\n25\n36\n49\n64\n81\n\nLine 10 is missing: \"100\""
        );
        let long: String = (1..=11u32).map(|n| format!("{}\n", n * n)).collect();
        assert_eq!(
            judge(&c, &long, "", Some(0), false).items[0].actual,
            "1\n4\n9\n16\n25\n36\n49\n64\n81\n100\n121\n\nLine 11 is extra: \"121\""
        );
        assert_eq!(
            judge(&c, "", "", Some(0), false).items[0].actual,
            "nothing was printed"
        );
        let many = check(Expect {
            stdout_lines: Some((1..=13).map(|n| n.to_string()).collect()),
            ..Expect::default()
        });
        assert_eq!(
            judge(&many, "", "", Some(0), false).items[0].expected,
            "1\n2\n3\n4\n5\n6\n7\n8\n9\n10\n11\n12\n…"
        );
    }

    #[test]
    fn has_any_lacks_regex_and_output_has() {
        let c = check(Expect {
            stdout_has: vec![
                "GET 200 https://example.com/".into(),
                "example.com: 3".into(),
            ],
            stdout_any: vec!["Too small!".into(), "Too big!".into(), "You win!".into()],
            stdout_lacks: vec!["POST 201".into()],
            stdout_regex: Some(r"\b(\d{1,3}\.){3}\d{1,3}\b".into()),
            output_has: vec!["cannot assign twice".into()],
            ..Expect::default()
        });
        let out = "GET 200 https://example.com/\nexample.com: 3\nToo big!\nIP 93.184.215.14\n";
        let ok = judge(&c, out, "error: cannot assign twice to x\n", Some(0), false);
        assert!(ok.passed, "{:?}", ok.items);
        assert_eq!(
            ok.items,
            vec![
                item(
                    "Prints \"GET 200 https://example.com/\"",
                    true,
                    "GET 200 https://example.com/",
                    "\"GET 200 https://example.com/\""
                ),
                item(
                    "Prints \"example.com: 3\"",
                    true,
                    "example.com: 3",
                    "\"example.com: 3\""
                ),
                item(
                    "Prints one of these",
                    true,
                    "\"Too small!\", \"Too big!\" or \"You win!\"",
                    "\"Too big!\""
                ),
                item(
                    "Does not print \"POST 201\"",
                    true,
                    "no line with \"POST 201\"",
                    "not printed"
                ),
                item(
                    "Prints a line that matches",
                    true,
                    r"a line matching \b(\d{1,3}\.){3}\d{1,3}\b",
                    "\"93.184.215.14\""
                ),
                item(
                    "Says \"cannot assign twice\"",
                    true,
                    "cannot assign twice",
                    "\"error: cannot assign twice to x\""
                ),
            ]
        );
        let bad = judge(
            &c,
            "Hello from Hobby Hub!\nPOST 201 x\n",
            "",
            Some(0),
            false,
        );
        assert!(!bad.passed);
        let actual: Vec<&str> = bad.items.iter().map(|i| i.actual.as_str()).collect();
        assert_eq!(
            actual,
            vec![
                "not printed; the last line was \"POST 201 x\"",
                "not printed",
                "not printed",
                "printed \"POST 201 x\"",
                "not printed",
                "not in the output",
            ]
        );
        // A different last line (stderr comes after stdout) is still quoted.
        let other = judge(&c, "POST 201 x\n", "warning: y\n", Some(0), false);
        assert_eq!(
            other.items[5].actual,
            "not in the output; the last line was \"warning: y\""
        );
        assert!(bad.items.iter().all(|i| !i.passed));
        assert_eq!(
            judge(&c, "", "", Some(0), false).items[0].actual,
            "nothing was printed"
        );
    }

    const REPORT: &str = "PASS  main has the commit from order-by-total\nFAIL  No merge in progress\n      finish the merge: git add the file, then git commit --no-edit\nFAIL  No conflict markers left\nNot solved yet: fix the first FAIL above.\n";

    #[test]
    fn report_lines_become_items_with_what_is_wrong() {
        let c = check(Expect {
            exit: Some(ExitExpect::Success),
            report: true,
            ..Expect::default()
        });
        let r = judge(&c, REPORT, "", Some(1), false);
        assert!(!r.passed);
        assert_eq!(
            r.items,
            vec![
                item("main has the commit from order-by-total", true, "", ""),
                item(
                    "No merge in progress",
                    false,
                    "",
                    "finish the merge: git add the file, then git commit --no-edit"
                ),
                item("No conflict markers left", false, "", ""),
            ]
        );
        // The catalog hint, not a repeat of the line under the FAIL.
        assert_eq!(r.hint.as_deref(), Some("Look at chapter 3.5."));
        let solved = judge(&c, "PASS  a\nPASS  b\nSolved.\n", "", Some(0), false);
        assert!(solved.passed);
        assert_eq!(solved.items.len(), 3);
        assert_eq!(solved.items[0].label, "Runs without errors");
        let none = judge(
            &c,
            "Set this activity up first: python3 practice.py <situation>, as in the Lesson.\n",
            "",
            Some(2),
            false,
        );
        assert!(!none.passed);
        assert_eq!(none.hint.as_deref(), Some("Look at chapter 3.5."));
        assert_eq!(
            none.items.last().unwrap(),
            &item(
                "check.py report",
                false,
                "PASS and FAIL lines",
                "no PASS or FAIL lines; it printed \"Set this activity up first: python3 practice.py <situation>, as in the Lesson.\""
            )
        );
    }

    #[test]
    fn a_timeout_says_what_was_typed() {
        let mut c = check(Expect {
            stdout_has: vec!["You win!".into()],
            ..Expect::default()
        });
        c.timeout_secs = Some(180);
        c.stdin = Some("50\n".into());
        let r = judge(&c, "Guess the number!\n", "", None, true);
        assert!(!r.passed);
        assert!(r.timed_out);
        assert_eq!(
            r.items,
            vec![item(
                "Finishes in time",
                false,
                "finishes within 180 s",
                "still running after 180 s; the check typed \"50\" and pressed Enter, so it may be waiting for more input"
            )]
        );
        c.stdin = Some(format!(
            "abc\n{}",
            (1..=100).map(|n| format!("{n}\n")).collect::<String>()
        ));
        assert_eq!(
            judge(&c, "", "", None, true).items[0].actual,
            "still running after 180 s; the check typed \"abc\", \"1\", \"2\" … \"100\", pressing Enter after each, so it may be waiting for more input"
        );
        c.stdin = None;
        c.timeout_secs = None;
        assert_eq!(
            judge(&c, "", "", None, true).items[0].actual,
            "still running after 60 s"
        );
    }

    #[test]
    fn output_keeps_the_last_lines_of_stdout_then_stderr() {
        let c = sh("true");
        let long: String = (1..=100).map(|n| format!("{n}\n")).collect();
        let r = judge(&c, &long, "warning: unused\n", Some(0), false);
        let lines: Vec<&str> = r.output.lines().collect();
        assert_eq!(lines.len(), OUTPUT_LINES);
        assert_eq!(lines[0], "22");
        assert_eq!(lines[OUTPUT_LINES - 1], "warning: unused");
    }

    #[test]
    fn runs_the_argv_in_the_folder_and_reads_the_exit_code() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("note.txt"), "here\n").unwrap();
        let mut c = sh("echo hi; cat note.txt; printf '\\033[31mred\\033[0m\\n' >&2; exit 3");
        c.expect.stdout_has = vec!["hi".into()];
        let children = Children::default();
        let r = run(&c, dir.path(), "/usr/bin:/bin", &children, Some("check-1")).unwrap();
        assert_eq!(r.exit_code, Some(3));
        assert!(!r.passed);
        assert_eq!(r.items[0].actual, "exit code 3");
        assert!(r.items[1].passed);
        assert_eq!(r.output, "hi\nhere\nred");
        assert_eq!(children.running(), 0);
        let env = sh("echo $NO_COLOR $CARGO_TERM_COLOR $TERM $PYTHONUNBUFFERED");
        let r = run(&env, dir.path(), "/usr/bin:/bin", &children, None).unwrap();
        assert!(r.passed);
        assert_eq!(r.output, "1 never dumb 1");
    }

    #[test]
    fn stdin_is_typed_in_or_closed() {
        let dir = tempfile::tempdir().unwrap();
        let mut c = sh("read a; read b; echo \"got $a and $b\"");
        c.stdin = Some("50\n60\n".into());
        c.expect.stdout_has = vec!["got 50 and 60".into()];
        let r = run(&c, dir.path(), "/usr/bin:/bin", &Children::default(), None).unwrap();
        assert!(r.passed, "{r:?}");
        // No stdin: reading gets end of file at once instead of waiting.
        let closed = sh("if read a; then echo read; else echo eof; fi");
        let r = run(
            &closed,
            dir.path(),
            "/usr/bin:/bin",
            &Children::default(),
            None,
        )
        .unwrap();
        assert_eq!(r.output, "eof");
    }

    #[test]
    fn timeouts_and_cancels_stop_the_whole_group() {
        let dir = tempfile::tempdir().unwrap();
        let mut c = sh("sleep 30 & sleep 30; echo late");
        c.timeout_secs = Some(1);
        let children = Children::default();
        let started = std::time::Instant::now();
        let r = run(&c, dir.path(), "/usr/bin:/bin", &children, Some("slow")).unwrap();
        assert!(started.elapsed() < Duration::from_secs(10));
        assert!(r.timed_out);
        assert!(!r.passed);
        assert_eq!(r.items[0].actual, "still running after 1 s");
        assert_eq!(children.running(), 0);
        c.timeout_secs = Some(30);
        let stopper = children.clone();
        let cancel = std::thread::spawn(move || {
            while !stopper.cancel("stop-me") {
                std::thread::sleep(Duration::from_millis(20));
            }
        });
        let err = run(&c, dir.path(), "/usr/bin:/bin", &children, Some("stop-me")).unwrap_err();
        cancel.join().unwrap();
        assert_eq!(err, "stopped");
        assert_eq!(children.running(), 0);
        assert!(run(
            &sh("x"),
            Path::new("/nonexistent"),
            "/usr/bin:/bin",
            &children,
            None
        )
        .unwrap_err()
        .contains("could not start /bin/sh"));
    }
}
