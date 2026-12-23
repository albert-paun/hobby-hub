//! One-time moves of saved data when the catalog restructures activities.
//! Each data file (progress.json, learning.json, journal.json) carries its
//! own `version`, so a move runs once per file even if the app stops
//! between two saves, and each move reads only data that the other moves
//! leave the same.
//!
//! Version 2, book order: the old `rust-book` activity (chapters 1 and 3
//! of The Rust Book in 7 steps) became chapter 1 (`rust-book`, 4 steps)
//! and chapter 3 (`rust-book-ch3`, 5 steps, in the same folder), with the
//! guessing game (chapter 2) between them, unlocked in that order.
use std::collections::BTreeSet;

use crate::catalog::{Capture, Catalog};
use crate::content;
use crate::journal::{self, Journal};
use crate::learning::{ActivityState, Learning};
use crate::progress::Progress;

/// The data version this build writes.
pub const BOOK_ORDER: u32 = 2;
pub const CH1: &str = "rust-book";
pub const CH3: &str = "rust-book-ch3";
/// Chapter 1's step for 1.1 Installation, which setup does.
const SETUP_STEP: u32 = 1;
/// The old activity's extras that are chapter 3's now.
const CH3_EXTRAS: [&str; 2] = ["temperatures", "fibonacci"];

/// Where step `n` (1-based) of the old 7-step `rust-book` is now: steps 1
/// and 2 (1.2 and 1.3) are chapter 1's steps 2 and 3, and steps 3 to 7
/// are chapter 3's steps 1 to 5.
pub fn moved(n: u32) -> Option<(&'static str, u32)> {
    match n {
        1 | 2 => Some((CH1, n + 1)),
        3..=7 => Some((CH3, n - 2)),
        _ => None,
    }
}

fn steps_in(steps: &BTreeSet<u32>, id: &str) -> BTreeSet<u32> {
    steps
        .iter()
        .filter_map(|&n| moved(n))
        .filter(|(a, _)| *a == id)
        .map(|(_, n)| n)
        .collect()
}

/// Whether `url` is a bundled page inside chapter 3's reading ranges.
fn in_chapter_3(url: &str, catalog: &Catalog) -> bool {
    let (Some((source, page)), Some(ch3)) = (content::resolve(url), catalog.get(CH3)) else {
        return false;
    };
    let Some(m) = content::index().iter().find(|m| m.id == source) else {
        return false;
    };
    let pos = |p: &str| m.toc.iter().position(|t| t.page == p);
    ch3.reading.iter().filter(|r| r.source == source).any(|r| {
        matches!(
            (pos(&r.from), pos(&r.to), pos(&page)),
            (Some(from), Some(to), Some(at)) if from <= at && at <= to
        )
    })
}

/// Splits the old `rust-book` step marks between chapter 1 and chapter 3.
/// Both keep the editor position (they share the folder) and the time of
/// the last change; the last page goes to the chapter it belongs to.
/// Chapter 1's 1.1 step counts as done when setup ran. Returns whether
/// anything but the version changed.
pub fn learning(l: &mut Learning, p: &Progress, catalog: &Catalog) -> bool {
    if l.version >= BOOK_ORDER {
        return false;
    }
    l.version = BOOK_ORDER;
    let Some(old) = l.activities.remove(CH1) else {
        return false;
    };
    let current = moved(old.current_step);
    let url_in_3 = old
        .last_url
        .as_deref()
        .is_some_and(|u| in_chapter_3(u, catalog));
    let part = |id: &str| ActivityState {
        current_step: current.filter(|(a, _)| *a == id).map_or(0, |(_, n)| n),
        done_steps: steps_in(&old.done_steps, id),
        visited_steps: steps_in(&old.visited_steps, id),
        last_url: old.last_url.clone().filter(|_| url_in_3 == (id == CH3)),
        editor: old.editor.clone(),
        updated: old.updated,
        extra: old.extra.clone(),
    };
    let mut ch1 = part(CH1);
    if p.setup_done.contains_key(CH1) {
        ch1.done_steps.insert(SETUP_STEP);
    }
    let ch3 = part(CH3);
    l.activities.insert(CH1.to_string(), ch1);
    l.activities.entry(CH3.to_string()).or_insert(ch3);
    true
}

/// Every step of chapter 1 but its last ("Finished:") one is done.
fn chapter_1_worked_through(l: &Learning, catalog: &Catalog) -> bool {
    let (Some(a), Some(state)) = (catalog.get(CH1), l.activities.get(CH1)) else {
        return false;
    };
    let last = a.steps.len() as u32;
    last > 1 && (1..last).all(|n| state.done_steps.contains(&n))
}

/// The old `rust-book` finished means chapters 1 and 3 are. A chapter 1
/// worked through (after `learning`) counts as finished, so the guessing
/// game, which used to be open from the start, stays open. Chapter 3 is
/// set up in chapter 1's folder. Returns whether anything but the version
/// changed.
pub fn progress(p: &mut Progress, l: &Learning, catalog: &Catalog) -> bool {
    if p.version >= BOOK_ORDER {
        return false;
    }
    let before = Progress {
        version: BOOK_ORDER,
        ..p.clone()
    };
    p.version = BOOK_ORDER;
    if p.completed.contains(CH1) {
        p.completed.insert(CH3.to_string());
    } else if chapter_1_worked_through(l, catalog) {
        p.completed.insert(CH1.to_string());
    }
    if let Some(folder) = p.setup_done.get(CH1).cloned() {
        p.setup_done.entry(CH3.to_string()).or_insert(folder);
    }
    *p != before
}

/// Moves what is chapter 3's now: the last check output of a step that is
/// chapter 3's, its two extras and the old Built entry (its title is
/// chapter 3's). A finished chapter 1 (after `progress`) with no Built
/// entry gets one, with its check output and dated when its steps were
/// last changed. Past sessions are never changed. Returns whether
/// anything but the version changed.
pub fn journal(j: &mut Journal, p: &Progress, l: &Learning, catalog: &Catalog, now: u64) -> bool {
    if j.version >= BOOK_ORDER {
        return false;
    }
    let before = Journal {
        version: BOOK_ORDER,
        ..j.clone()
    };
    j.version = BOOK_ORDER;
    if let Some(mut out) = j.outputs.remove(CH1) {
        match moved(out.step) {
            Some((id, n)) => {
                out.step = n;
                j.outputs.entry(id.to_string()).or_insert(out);
            }
            None => {
                j.outputs.insert(CH1.to_string(), out);
            }
        }
    }
    for x in CH3_EXTRAS {
        if let Some(state) = j.extras.remove(&format!("{CH1}/{x}")) {
            j.extras.entry(format!("{CH3}/{x}")).or_insert(state);
        }
    }
    if !j.built.iter().any(|e| e.key == CH3) {
        if let Some(e) = j.built.iter_mut().find(|e| e.key == CH1) {
            e.key = CH3.to_string();
            e.activity = Some(CH3.to_string());
        }
    }
    let spec = catalog
        .get(CH1)
        .and_then(|a| a.built.as_ref())
        .filter(|b| b.on_shelf());
    if let Some(spec) = spec.filter(|_| p.completed.contains(CH1)) {
        if !j.built.iter().any(|e| e.key == CH1) {
            let output = j.outputs.get(CH1).map(|o| o.text.clone());
            // Only the output: the shared folder may hold later work.
            let capture = Capture {
                output: true,
                ..Capture::default()
            };
            let captured = journal::capture_built(&capture, None, output.as_deref());
            let when = l
                .activities
                .get(CH1)
                .map(|a| a.updated)
                .filter(|&t| t > 0)
                .unwrap_or(now);
            journal::upsert_built(j, journal::entry_for(CH1, spec, Some(CH1), captured, when));
        }
    }
    *j != before
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::catalog;
    use crate::journal::{BuiltEntry, CapturedOutput, ExtraState, Session};
    use crate::learning::EditorAt;

    const VARS: &str = "https://doc.rust-lang.org/book/ch03-01-variables-and-mutability.html";
    const CARGO: &str = "https://doc.rust-lang.org/book/ch01-03-hello-cargo.html";
    const T: u64 = 1_798_039_753_378;

    fn set(n: &[u32]) -> BTreeSet<u32> {
        n.iter().copied().collect()
    }
    /// The state the old build saved after Run and 1.3 were done and
    /// chapter 3.1 was open, with the guessing game four steps in.
    fn before() -> (Progress, Learning, Journal) {
        let mut p = Progress::default();
        for id in [CH1, "rust-guessing-game"] {
            p.setup_done
                .insert(id.into(), format!("/home/me/HobbyHub/activities/{id}"));
        }
        let mut l = Learning::default();
        l.activities.insert(
            CH1.into(),
            ActivityState {
                current_step: 3,
                done_steps: set(&[1, 2]),
                visited_steps: set(&[1, 2, 3, 4, 5, 6, 7]),
                last_url: Some(VARS.into()),
                editor: Some(EditorAt {
                    path: "src/main.rs".into(),
                    line: 21,
                    col: 2,
                }),
                updated: T,
                ..ActivityState::default()
            },
        );
        l.activities.insert(
            "rust-guessing-game".into(),
            ActivityState {
                current_step: 5,
                done_steps: set(&[1, 2, 3, 4]),
                visited_steps: set(&[2, 3, 4, 5]),
                updated: T - 1000,
                ..ActivityState::default()
            },
        );
        let mut j = Journal {
            created: 5,
            ..Journal::default()
        };
        j.outputs.insert(
            CH1.into(),
            CapturedOutput {
                step: 1,
                text: "Hello from Hobby Hub!".into(),
                at: T - 5000,
                ..CapturedOutput::default()
            },
        );
        j.sessions.push(Session {
            start: T - 9000,
            end: T - 4000,
            steps: [(CH1.to_string(), 2)].into(),
            ..Session::default()
        });
        (p, l, j)
    }
    fn run(p: &mut Progress, l: &mut Learning, j: &mut Journal) -> (bool, bool, bool) {
        let catalog = catalog::load().unwrap();
        let a = learning(l, p, &catalog);
        let b = progress(p, l, &catalog);
        let c = journal(j, p, l, &catalog, T + 1);
        (a, b, c)
    }

    #[test]
    fn old_steps_land_on_the_same_book_sections() {
        let catalog = catalog::load().unwrap();
        let read = |id: &str, n: u32| catalog.get(id).unwrap().steps[n as usize - 1].read.clone();
        // Old 1 was Run (now 1.2 Hello, World!), old 2 read 1.3, old 3-7 were chapter 3.
        assert!(read(CH1, moved(1).unwrap().1)
            .unwrap()
            .contains("ch01-02-hello-world"));
        assert_eq!(read(CH1, moved(2).unwrap().1).as_deref(), Some(CARGO));
        assert_eq!(moved(3), Some((CH3, 1)));
        assert!(read(CH3, 1).unwrap().contains("ch03-00"));
        assert_eq!(read(CH3, 2).as_deref(), Some(VARS));
        assert_eq!(moved(7), Some((CH3, 5)));
        assert_eq!(catalog.get(CH3).unwrap().steps.len(), 5);
        assert_eq!(moved(0), None);
        assert_eq!(moved(8), None);
        // The checks moved with their steps.
        let checked = |id: &str| -> Vec<u32> {
            let a = catalog.get(id).unwrap();
            (1..=a.steps.len() as u32)
                .filter(|&n| a.steps[n as usize - 1].check.is_some())
                .collect()
        };
        assert_eq!(checked(CH1), vec![moved(1).unwrap().1]);
        assert_eq!(checked(CH3), vec![1, 2, 4]);
    }

    #[test]
    fn the_learners_work_is_kept_in_book_order() {
        let (mut p, mut l, mut j) = before();
        let guess_before = l.activities["rust-guessing-game"].clone();
        assert_eq!(run(&mut p, &mut l, &mut j), (true, true, true));
        // Chapter 1: setup did 1.1, Run was 1.2, the reading was 1.3.
        let ch1 = &l.activities[CH1];
        assert_eq!(ch1.done_steps, set(&[1, 2, 3]));
        assert_eq!(ch1.visited_steps, set(&[2, 3]));
        assert_eq!(ch1.current_step, 0);
        assert_eq!(ch1.last_url, None);
        // Chapter 3 picks up at 3.1 with the page and the editor position.
        let ch3 = &l.activities[CH3];
        assert_eq!(ch3.current_step, 1);
        assert!(ch3.done_steps.is_empty());
        assert_eq!(ch3.visited_steps, set(&[1, 2, 3, 4, 5]));
        assert_eq!(ch3.last_url.as_deref(), Some(VARS));
        assert_eq!(ch3.editor.as_ref().unwrap().line, 21);
        assert_eq!(ch1.editor, ch3.editor);
        assert_eq!((ch1.updated, ch3.updated), (T, T));
        assert_eq!(l.activities["rust-guessing-game"], guess_before);
        // Chapter 1 was worked through, so the guessing game stays open.
        assert!(p.completed.contains(CH1));
        assert!(!p.completed.contains(CH3));
        assert_eq!(p.setup_done[CH3], p.setup_done[CH1]);
        // The Run output is chapter 1's step 2 now, and chapter 1 is on Built.
        assert_eq!(j.outputs[CH1].step, 2);
        let e = j.built.iter().find(|e| e.key == CH1).unwrap();
        assert_eq!(e.title, "Hello, Cargo");
        assert_eq!(e.activity.as_deref(), Some(CH1));
        assert_eq!(e.created, T);
        assert_eq!(e.output.as_deref(), Some("Hello from Hobby Hub!"));
        assert!(e.code.is_none() && !e.backfilled);
        // Past sessions are not changed.
        assert_eq!(j.sessions[0].steps[CH1], 2);
        assert!(j.sessions[0].finished.is_empty());
        assert_eq!((p.version, l.version, j.version), (2, 2, 2));
    }

    #[test]
    fn a_second_run_changes_nothing() {
        let (mut p, mut l, mut j) = before();
        run(&mut p, &mut l, &mut j);
        let once = (p.clone(), l.clone(), j.clone());
        assert_eq!(run(&mut p, &mut l, &mut j), (false, false, false));
        assert_eq!((p, l, j), once);
    }

    #[test]
    fn a_stop_between_saves_gives_the_same_result() {
        let catalog = catalog::load().unwrap();
        let (p0, l0, j0) = before();
        let (mut p, mut l, mut j) = (p0.clone(), l0.clone(), j0.clone());
        run(&mut p, &mut l, &mut j);
        // Only learning.json was saved: progress and journal move again.
        let (mut p2, mut j2) = (p0.clone(), j0.clone());
        let mut l2 = l.clone();
        assert!(!learning(&mut l2, &p2, &catalog));
        progress(&mut p2, &l2, &catalog);
        journal(&mut j2, &p2, &l2, &catalog, T + 1);
        assert_eq!((&p2, &l2, &j2), (&p, &l, &j));
        // learning.json and journal.json saved, progress.json not.
        let mut p3 = p0;
        progress(&mut p3, &l, &catalog);
        assert_eq!(p3, p);
    }

    #[test]
    fn a_finished_old_activity_finishes_both_chapters() {
        let (mut p, mut l, mut j) = before();
        p.completed.insert(CH1.into());
        let a = l.activities.get_mut(CH1).unwrap();
        a.done_steps = set(&[1, 2, 3, 4, 5, 6, 7]);
        a.current_step = 7;
        a.last_url = Some(CARGO.into());
        j.outputs.get_mut(CH1).unwrap().step = 6;
        j.extras.insert(
            format!("{CH1}/temperatures"),
            ExtraState {
                revealed: 9,
                done: true,
                ..ExtraState::default()
            },
        );
        j.built.push(BuiltEntry {
            key: CH1.into(),
            title: "Square numbers".into(),
            activity: Some(CH1.into()),
            created: 7,
            note: Some("mine".into()),
            ..BuiltEntry::default()
        });
        run(&mut p, &mut l, &mut j);
        assert!(p.completed.contains(CH1) && p.completed.contains(CH3));
        assert_eq!(l.activities[CH3].done_steps, set(&[1, 2, 3, 4, 5]));
        assert_eq!(l.activities[CH3].current_step, 5);
        assert_eq!(l.activities[CH1].last_url.as_deref(), Some(CARGO));
        assert_eq!(l.activities[CH3].last_url, None);
        assert_eq!(j.outputs[CH3].step, 4);
        assert!(!j.outputs.contains_key(CH1));
        assert!(j.extras[&format!("{CH3}/temperatures")].done);
        let squares = j.built.iter().find(|e| e.key == CH3).unwrap();
        assert_eq!(
            (squares.created, squares.note.as_deref()),
            (7, Some("mine"))
        );
        assert_eq!(squares.activity.as_deref(), Some(CH3));
        let hello = j.built.iter().find(|e| e.key == CH1).unwrap();
        assert_eq!(hello.title, "Hello, Cargo");
        assert_eq!(hello.output, None);
        // Points stay the same: chapters 1 and 3 together are the old 30.
        let catalog = catalog::load().unwrap();
        let pts = |id: &str| catalog.get(id).unwrap().points;
        assert_eq!(pts(CH1) + pts(CH3), 30);
    }

    #[test]
    fn half_of_chapter_1_stays_unfinished() {
        let (mut p, mut l, mut j) = before();
        l.activities.get_mut(CH1).unwrap().done_steps = set(&[1]);
        run(&mut p, &mut l, &mut j);
        assert_eq!(l.activities[CH1].done_steps, set(&[1, 2]));
        assert!(!p.completed.contains(CH1));
        assert!(!j.built.iter().any(|e| e.key == CH1));
    }

    #[test]
    fn data_without_the_old_activity_only_gets_the_version() {
        let catalog = catalog::load().unwrap();
        let mut p = Progress::default();
        let mut l = Learning::default();
        let mut j = Journal::default();
        assert!(!learning(&mut l, &p, &catalog));
        assert!(!progress(&mut p, &l, &catalog));
        assert!(!journal(&mut j, &p, &l, &catalog, T));
        assert_eq!((p.version, l.version, j.version), (2, 2, 2));
        assert_eq!(
            p,
            Progress {
                version: 2,
                ..Progress::default()
            }
        );
    }
}
