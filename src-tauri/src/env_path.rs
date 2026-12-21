//! The PATH a normal terminal would have. Apps launched from Finder get only
//! `/usr/bin:/bin:/usr/sbin:/sbin`, so cargo, node, python (mise) and
//! claude would be missing. An interactive login shell (`-l -i`) loads
//! ~/.zprofile and ~/.zshrc and prints its PATH between markers.
use std::io::Read;
use std::process::{Command, Stdio};
use std::sync::OnceLock;
use std::time::{Duration, Instant};

const START: &str = "__HH_PATH__";
const END: &str = "__HH_END__";
const TIMEOUT: Duration = Duration::from_secs(10);

/// The text between the markers, ignoring anything the shell prints around it.
pub fn parse_marked_path(output: &str) -> Option<String> {
    let start = output.find(START)? + START.len();
    let len = output[start..].find(END)?;
    let path = output[start..start + len].trim();
    (!path.is_empty()).then(|| path.to_string())
}

/// Run `<shell> -l -i -c 'printf ...'` with exactly `env`, stdin and stderr
/// closed, and give up after 10 seconds.
pub fn login_shell_path(shell: &str, env: &[(String, String)]) -> Option<String> {
    let mut child = Command::new(shell)
        .args([
            "-l",
            "-i",
            "-c",
            &format!("printf \"{START}%s{END}\" \"$PATH\""),
        ])
        .env_clear()
        .envs(env.iter().map(|(k, v)| (k, v)))
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .ok()?;
    let mut stdout = child.stdout.take()?;
    let reader = std::thread::spawn(move || {
        let mut out = Vec::new();
        let _ = stdout.read_to_end(&mut out);
        out
    });
    let started = Instant::now();
    loop {
        match child.try_wait() {
            Ok(Some(_)) => break,
            Ok(None) if started.elapsed() < TIMEOUT => {
                std::thread::sleep(Duration::from_millis(25))
            }
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                return None;
            }
        }
    }
    let out = reader.join().ok()?;
    parse_marked_path(&String::from_utf8_lossy(&out))
}

fn fallback_path() -> String {
    let base = std::env::var("PATH").unwrap_or_else(|_| "/usr/bin:/bin:/usr/sbin:/sbin".into());
    let home = std::env::var("HOME").unwrap_or_default();
    format!(
        "{base}:{home}/.cargo/bin:{home}/.local/bin:{home}/.claude/local:/opt/homebrew/bin:/usr/local/bin"
    )
}

/// Resolved once per app run.
pub fn resolved_path() -> &'static str {
    static PATH: OnceLock<String> = OnceLock::new();
    PATH.get_or_init(|| {
        let shell = std::env::var("SHELL").unwrap_or_else(|_| "/bin/zsh".into());
        let env: Vec<(String, String)> = ["HOME", "USER", "LOGNAME", "PATH"]
            .iter()
            .filter_map(|k| std::env::var(k).ok().map(|v| (k.to_string(), v)))
            .collect();
        login_shell_path(&shell, &env).unwrap_or_else(fallback_path)
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_path_from_noisy_output() {
        let noisy =
            "Welcome!\n\x1b[1mmise\x1b[0m activated\n__HH_PATH__/a/bin:/usr/bin__HH_END__\nbye";
        assert_eq!(parse_marked_path(noisy).as_deref(), Some("/a/bin:/usr/bin"));
        assert_eq!(parse_marked_path("__HH_PATH____HH_END__"), None);
        assert_eq!(parse_marked_path("no markers"), None);
        assert_eq!(parse_marked_path("__HH_PATH__/a"), None);
    }

    #[test]
    fn login_shell_reports_its_path() {
        let env = vec![("PATH".to_string(), "/usr/bin:/bin".to_string())];
        let path = login_shell_path("/bin/sh", &env).expect("sh prints PATH");
        assert!(path.contains("/usr/bin"), "{path}");
        assert_eq!(login_shell_path("/definitely/not/a/shell", &env), None);
    }

    #[test]
    fn fallback_adds_common_tool_folders() {
        let p = fallback_path();
        assert!(p.contains("/.cargo/bin") && p.contains("/opt/homebrew/bin"));
        // Where the Claude Code installer puts claude.
        assert!(p.contains("/.local/bin") && p.contains("/.claude/local"));
        assert!(p.ends_with(":/usr/local/bin"));
    }
}
