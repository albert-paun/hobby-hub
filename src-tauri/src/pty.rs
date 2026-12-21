//! Real terminals for the workbench: a login shell in a pseudo-terminal,
//! streamed to xterm.js. Every session is killed when the view closes or
//! the app exits.
use std::collections::HashMap;
use std::io::{Read, Write};
use std::path::Path;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, Mutex};

use portable_pty::{native_pty_system, ChildKiller, CommandBuilder, MasterPty, PtySize};
use serde::Serialize;

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum PtyEvent {
    Data { data: String },
    Exit { code: Option<i32> },
}

struct Session {
    writer: Box<dyn Write + Send>,
    master: Box<dyn MasterPty + Send>,
    killer: Box<dyn ChildKiller + Send + Sync>,
}

#[derive(Default, Clone)]
pub struct PtyManager {
    next: Arc<AtomicU32>,
    sessions: Arc<Mutex<HashMap<u32, Session>>>,
}

/// Take the valid UTF-8 prefix of `carry`, keeping an incomplete trailing
/// character for the next read. Invalid bytes become U+FFFD.
pub fn drain_utf8(carry: &mut Vec<u8>) -> String {
    let mut out = String::new();
    loop {
        match std::str::from_utf8(carry) {
            Ok(s) => {
                out.push_str(s);
                carry.clear();
                return out;
            }
            Err(e) => {
                let valid = e.valid_up_to();
                out.push_str(&String::from_utf8_lossy(&carry[..valid]));
                match e.error_len() {
                    None => {
                        carry.drain(..valid);
                        return out;
                    }
                    Some(n) => {
                        out.push('\u{FFFD}');
                        carry.drain(..valid + n);
                    }
                }
            }
        }
    }
}

fn size(cols: u16, rows: u16) -> PtySize {
    PtySize {
        rows: rows.max(2),
        cols: cols.max(10),
        pixel_width: 0,
        pixel_height: 0,
    }
}

impl PtyManager {
    /// The user's login shell (`$SHELL -l`, default zsh) in `cwd`.
    pub fn spawn(
        &self,
        cwd: &Path,
        cols: u16,
        rows: u16,
        path: &str,
        on_event: impl Fn(PtyEvent) + Send + 'static,
    ) -> Result<u32, String> {
        let shell = std::env::var("SHELL").unwrap_or_else(|_| "/bin/zsh".into());
        let mut cmd = CommandBuilder::new(shell);
        cmd.arg("-l");
        self.start(cmd, cwd, cols, rows, path, on_event)
    }

    /// An explicit `argv` (program first) instead of the shell.
    pub fn spawn_command(
        &self,
        argv: &[&str],
        cwd: &Path,
        cols: u16,
        rows: u16,
        path: &str,
        on_event: impl Fn(PtyEvent) + Send + 'static,
    ) -> Result<u32, String> {
        let (program, args) = argv.split_first().ok_or("empty command")?;
        let mut cmd = CommandBuilder::new(program);
        cmd.args(args);
        self.start(cmd, cwd, cols, rows, path, on_event)
    }

    fn start(
        &self,
        mut cmd: CommandBuilder,
        cwd: &Path,
        cols: u16,
        rows: u16,
        path: &str,
        on_event: impl Fn(PtyEvent) + Send + 'static,
    ) -> Result<u32, String> {
        cmd.cwd(cwd);
        cmd.env("TERM", "xterm-256color");
        cmd.env("PATH", path);
        let pair = native_pty_system()
            .openpty(size(cols, rows))
            .map_err(|e| format!("could not open a terminal: {e}"))?;
        let mut child = pair
            .slave
            .spawn_command(cmd)
            .map_err(|e| format!("could not start the shell: {e}"))?;
        drop(pair.slave);
        let mut reader = pair.master.try_clone_reader().map_err(|e| e.to_string())?;
        let writer = pair.master.take_writer().map_err(|e| e.to_string())?;
        let killer = child.clone_killer();

        let id = self.next.fetch_add(1, Ordering::Relaxed) + 1;
        self.sessions.lock().map_err(|e| e.to_string())?.insert(
            id,
            Session {
                writer,
                master: pair.master,
                killer,
            },
        );

        let sessions = self.sessions.clone();
        std::thread::spawn(move || {
            let mut buf = [0u8; 8192];
            let mut carry = Vec::new();
            loop {
                match reader.read(&mut buf) {
                    // macOS reports EIO instead of EOF once the shell exits.
                    Ok(0) | Err(_) => break,
                    Ok(n) => {
                        carry.extend_from_slice(&buf[..n]);
                        let data = drain_utf8(&mut carry);
                        if !data.is_empty() {
                            on_event(PtyEvent::Data { data });
                        }
                    }
                }
            }
            let code = child.wait().ok().map(|s| s.exit_code() as i32);
            if let Ok(mut map) = sessions.lock() {
                map.remove(&id);
            }
            on_event(PtyEvent::Exit { code });
        });
        Ok(id)
    }

    pub fn write(&self, id: u32, data: &str) -> Result<(), String> {
        let mut map = self.sessions.lock().map_err(|e| e.to_string())?;
        let s = map.get_mut(&id).ok_or("terminal is closed")?;
        s.writer
            .write_all(data.as_bytes())
            .and_then(|_| s.writer.flush())
            .map_err(|e| e.to_string())
    }

    pub fn resize(&self, id: u32, cols: u16, rows: u16) -> Result<(), String> {
        let map = self.sessions.lock().map_err(|e| e.to_string())?;
        let s = map.get(&id).ok_or("terminal is closed")?;
        s.master.resize(size(cols, rows)).map_err(|e| e.to_string())
    }

    /// Kill the session's process. Unknown ids are already gone, so fine.
    pub fn kill(&self, id: u32) -> Result<(), String> {
        let session = self.sessions.lock().map_err(|e| e.to_string())?.remove(&id);
        if let Some(mut s) = session {
            let _ = s.killer.kill();
        }
        Ok(())
    }

    pub fn kill_all(&self) {
        let sessions: Vec<Session> = match self.sessions.lock() {
            Ok(mut map) => map.drain().map(|(_, s)| s).collect(),
            Err(_) => return,
        };
        for mut s in sessions {
            let _ = s.killer.kill();
        }
    }

    pub fn count(&self) -> usize {
        self.sessions.lock().map(|m| m.len()).unwrap_or(0)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::mpsc;
    use std::time::Duration;

    fn path() -> String {
        std::env::var("PATH").unwrap()
    }

    fn collect_until_exit(rx: &mpsc::Receiver<PtyEvent>) -> (String, Option<i32>) {
        let mut out = String::new();
        loop {
            match rx.recv_timeout(Duration::from_secs(20)).expect("pty event") {
                PtyEvent::Data { data } => out.push_str(&data),
                PtyEvent::Exit { code } => return (out, code),
            }
        }
    }

    #[test]
    fn utf8_split_across_reads_is_kept_whole() {
        let bytes = "café".as_bytes();
        let (a, b) = bytes.split_at(bytes.len() - 1); // splits the é
        let mut carry = a.to_vec();
        assert_eq!(drain_utf8(&mut carry), "caf");
        assert_eq!(carry.len(), 1);
        carry.extend_from_slice(b);
        assert_eq!(drain_utf8(&mut carry), "é");
        assert!(carry.is_empty());
        let mut bad = vec![b'a', 0xff, b'b'];
        assert_eq!(drain_utf8(&mut bad), "a\u{FFFD}b");
    }

    #[test]
    fn command_output_then_exit() {
        let dir = tempfile::tempdir().unwrap();
        let pty = PtyManager::default();
        let (tx, rx) = mpsc::channel();
        pty.spawn_command(
            &["/bin/sh", "-c", "printf hi; exit 3"],
            dir.path(),
            80,
            24,
            &path(),
            move |e| {
                let _ = tx.send(e);
            },
        )
        .unwrap();
        let (out, code) = collect_until_exit(&rx);
        assert!(out.contains("hi"), "{out:?}");
        assert_eq!(code, Some(3));
        assert_eq!(pty.count(), 0);
    }

    #[test]
    fn write_resize_and_kill() {
        let dir = tempfile::tempdir().unwrap();
        let pty = PtyManager::default();
        let (tx, rx) = mpsc::channel();
        let id = pty
            .spawn_command(&["/bin/cat"], dir.path(), 80, 24, &path(), move |e| {
                let _ = tx.send(e);
            })
            .unwrap();
        pty.resize(id, 100, 30).unwrap();
        pty.write(id, "echo-me\n").unwrap();
        let mut seen = String::new();
        while !seen.contains("echo-me") {
            match rx.recv_timeout(Duration::from_secs(10)).unwrap() {
                PtyEvent::Data { data } => seen.push_str(&data),
                PtyEvent::Exit { .. } => panic!("exited early"),
            }
        }
        pty.kill(id).unwrap();
        let (_, _) = collect_until_exit(&rx);
        assert!(pty.write(id, "x").is_err());
        assert_eq!(pty.count(), 0);
    }

    #[test]
    fn kill_all_ends_every_session() {
        let dir = tempfile::tempdir().unwrap();
        let pty = PtyManager::default();
        let (tx, rx) = mpsc::channel();
        for _ in 0..2 {
            let tx = tx.clone();
            pty.spawn_command(
                &["/bin/sleep", "30"],
                dir.path(),
                80,
                24,
                &path(),
                move |e| {
                    let _ = tx.send(e);
                },
            )
            .unwrap();
        }
        assert_eq!(pty.count(), 2);
        pty.kill_all();
        assert_eq!(pty.count(), 0);
        let mut exits = 0;
        while exits < 2 {
            if let PtyEvent::Exit { .. } = rx.recv_timeout(Duration::from_secs(10)).unwrap() {
                exits += 1;
            }
        }
    }
}
