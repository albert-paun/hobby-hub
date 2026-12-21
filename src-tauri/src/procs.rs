//! Child processes the app must be able to stop. Each one leads its own
//! process group (`own_group` at spawn), so stopping it also stops what it
//! started: rustc under `cargo install`, curl under `brew`, npm scripts,
//! git's ssh, and the MCP servers under claude.
use std::collections::HashMap;
use std::os::unix::process::CommandExt;
use std::process::{Child, Command, ExitStatus};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

/// How a registered child ended.
#[derive(Debug)]
pub enum Ended {
    Exited(ExitStatus),
    /// Cancelled or killed on app exit.
    Stopped,
    /// Ran past its timeout and was killed.
    TimedOut,
}

/// Running children by run id, so Cancel stops one run and app exit stops
/// all of them.
#[derive(Clone, Default)]
pub struct Children {
    next: Arc<AtomicU64>,
    map: Arc<Mutex<HashMap<String, Child>>>,
}

/// Put the command in a new process group led by the child.
pub fn own_group(cmd: &mut Command) -> &mut Command {
    cmd.process_group(0)
}

/// Run ids from the frontend: short, `[A-Za-z0-9-]`. Ids made here start
/// with `#`, so the two never collide.
pub fn check_run_id(id: &str) -> Result<(), String> {
    let ok = !id.is_empty()
        && id.len() <= 64
        && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-');
    if ok {
        Ok(())
    } else {
        Err(format!("{id:?} is not a valid run id"))
    }
}

/// SIGKILL the child's whole group, then reap the child.
pub fn kill_group(mut child: Child) {
    if let Ok(pid) = i32::try_from(child.id()) {
        // SAFETY: killpg only sends a signal; the group id is our child's pid
        // because it was spawned with `own_group`.
        unsafe {
            libc::killpg(pid, libc::SIGKILL);
        }
    }
    let _ = child.kill();
    let _ = child.wait();
}

impl Children {
    /// Register a spawned child under `run`, or under a fresh id when `run`
    /// is `None`. A run id already in use is refused and the child killed.
    pub fn insert(&self, run: Option<&str>, child: Child) -> Result<String, String> {
        let key = match run {
            Some(r) => r.to_string(),
            None => format!("#{}", self.next.fetch_add(1, Ordering::Relaxed)),
        };
        let mut map = match self.map.lock() {
            Ok(m) => m,
            Err(e) => {
                let msg = e.to_string();
                kill_group(child);
                return Err(msg);
            }
        };
        if map.contains_key(&key) {
            drop(map);
            kill_group(child);
            return Err(format!("run {key} is already going"));
        }
        map.insert(key.clone(), child);
        Ok(key)
    }

    /// Poll until the child exits, is stopped or times out. The lock is held
    /// per poll only, so `cancel` and `kill_all` can get in.
    pub fn wait(&self, key: &str, timeout: Option<Duration>) -> Result<Ended, String> {
        let started = Instant::now();
        loop {
            {
                let mut map = self.map.lock().map_err(|e| e.to_string())?;
                let Some(child) = map.get_mut(key) else {
                    return Ok(Ended::Stopped);
                };
                if let Some(status) = child.try_wait().map_err(|e| e.to_string())? {
                    map.remove(key);
                    return Ok(Ended::Exited(status));
                }
            }
            if timeout.is_some_and(|t| started.elapsed() >= t) {
                self.cancel(key);
                return Ok(Ended::TimedOut);
            }
            std::thread::sleep(Duration::from_millis(50));
        }
    }

    /// Stop one run. True when it was running.
    pub fn cancel(&self, key: &str) -> bool {
        let child = self.map.lock().ok().and_then(|mut m| m.remove(key));
        match child {
            Some(child) => {
                kill_group(child);
                true
            }
            None => false,
        }
    }

    pub fn kill_all(&self) {
        if let Ok(mut map) = self.map.lock() {
            for (_, child) in map.drain() {
                kill_group(child);
            }
        }
    }

    pub fn running(&self) -> usize {
        self.map.lock().map(|m| m.len()).unwrap_or(0)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{BufRead, BufReader};
    use std::process::Stdio;

    /// `sh` that starts a background `sleep` (a grandchild of ours), prints
    /// its pid and waits.
    fn spawn_with_grandchild() -> (Child, i32) {
        let mut cmd = Command::new("sh");
        cmd.args(["-c", "sleep 30 & echo $!; wait"])
            .stdout(Stdio::piped())
            .stdin(Stdio::null());
        let mut child = own_group(&mut cmd).spawn().unwrap();
        let mut line = String::new();
        BufReader::new(child.stdout.take().unwrap())
            .read_line(&mut line)
            .unwrap();
        (child, line.trim().parse().unwrap())
    }

    fn alive(pid: i32) -> bool {
        // SAFETY: signal 0 only checks that the process exists.
        unsafe { libc::kill(pid, 0) == 0 }
    }

    fn gone_soon(pid: i32) -> bool {
        let started = Instant::now();
        while started.elapsed() < Duration::from_secs(5) {
            if !alive(pid) {
                return true;
            }
            std::thread::sleep(Duration::from_millis(20));
        }
        false
    }

    #[test]
    fn kill_all_stops_grandchildren_too() {
        let children = Children::default();
        let (child, grandchild) = spawn_with_grandchild();
        assert!(alive(grandchild));
        children.insert(None, child).unwrap();
        children.kill_all();
        assert_eq!(children.running(), 0);
        assert!(gone_soon(grandchild), "grandchild {grandchild} survived");
    }

    #[test]
    fn cancel_stops_only_that_run() {
        let children = Children::default();
        let (a, a_grandchild) = spawn_with_grandchild();
        let (b, b_grandchild) = spawn_with_grandchild();
        children.insert(Some("understand-1"), a).unwrap();
        let books = children.insert(None, b).unwrap();
        assert!(books.starts_with('#'));
        assert!(children.cancel("understand-1"));
        assert!(!children.cancel("understand-1"));
        assert!(gone_soon(a_grandchild));
        assert!(alive(b_grandchild));
        assert!(matches!(
            children.wait("understand-1", None).unwrap(),
            Ended::Stopped
        ));
        children.kill_all();
        assert!(gone_soon(b_grandchild));
    }

    #[test]
    fn duplicate_run_ids_are_refused_and_timeouts_kill() {
        let children = Children::default();
        let (a, _) = spawn_with_grandchild();
        let (b, b_grandchild) = spawn_with_grandchild();
        children.insert(Some("run-1"), a).unwrap();
        assert!(children.insert(Some("run-1"), b).is_err());
        assert!(gone_soon(b_grandchild));
        let started = Instant::now();
        assert!(matches!(
            children
                .wait("run-1", Some(Duration::from_millis(200)))
                .unwrap(),
            Ended::TimedOut
        ));
        assert!(started.elapsed() < Duration::from_secs(5));
        assert_eq!(children.running(), 0);
    }

    #[test]
    fn run_ids_are_checked() {
        assert!(check_run_id("0b6c2a4e-1f2d-4c8e-9a51-7d3f5e2b1c90").is_ok());
        for bad in ["", "#1", "a b", "../x", &"x".repeat(65)] {
            assert!(check_run_id(bad).is_err(), "{bad:?}");
        }
    }
}
