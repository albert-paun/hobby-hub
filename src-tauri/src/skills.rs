//! The skill map (skills.json): which tracks and activities feed each
//! skill, and its levels. A level has a number and a `can` line saying what
//! it opens up; levels never have titles. Units come from real work (the
//! frontend's `activityUnits`); nothing here feeds points.
use std::collections::BTreeSet;

use serde::{Deserialize, Serialize};

use crate::catalog::{Activity, Catalog, ExtraKind};

const SKILLS_JSON: &str = include_str!("../catalog/skills.json");
const MIN_LEVELS: usize = 3;
const MAX_LEVELS: usize = 8;
const MAX_CAN: usize = 100;
/// A finished writing piece is this many units for the writing skill.
pub const UNITS_PER_PIECE: u32 = 3;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SkillLevel {
    /// Units needed for this level.
    pub at: u32,
    /// What the learner can do at this level.
    pub can: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SkillDef {
    pub id: String,
    pub title: String,
    /// "<section>/<track>", as activities.json names them.
    #[serde(default)]
    pub tracks: Vec<String>,
    /// Activities outside those tracks that also feed it.
    #[serde(default)]
    pub activities: Vec<String>,
    /// Fed by finished writing pieces.
    #[serde(default)]
    pub writing: bool,
    pub levels: Vec<SkillLevel>,
}

#[derive(Deserialize)]
struct SkillsFile {
    skills: Vec<SkillDef>,
}

/// The embedded skills.json.
pub fn load() -> Result<Vec<SkillDef>, String> {
    serde_json::from_str::<SkillsFile>(SKILLS_JSON)
        .map(|f| f.skills)
        .map_err(|e| format!("skills: skills.json: {e}"))
}

fn track_key(a: &Activity) -> String {
    format!("{}/{}", a.section.id(), a.track)
}

/// The activities that feed `skill`, in catalog order.
pub fn mapped<'a>(skill: &SkillDef, catalog: &'a Catalog) -> Vec<&'a Activity> {
    catalog
        .activities
        .iter()
        .filter(|a| skill.tracks.contains(&track_key(a)) || skill.activities.contains(&a.id))
        .collect()
}

/// Units the catalog offers a skill with everything finished: the steps
/// plus the bonus extras of its activities.
pub fn units_offered(skill: &SkillDef, catalog: &Catalog) -> u32 {
    mapped(skill, catalog)
        .iter()
        .map(|a| {
            let bonus = a
                .extras
                .iter()
                .filter(|x| x.kind == ExtraKind::Bonus)
                .count();
            (a.steps.len() + bonus) as u32
        })
        .sum()
}

/// Unique ids, references that exist, every activity in at least one
/// skill, 3 to 8 levels rising from 1, a `can` line of 1 to 100
/// characters, and a last level the catalog can reach (writing excepted).
pub fn validate(skills: &[SkillDef], catalog: &Catalog) -> Result<(), String> {
    let mut ids = BTreeSet::new();
    let tracks: BTreeSet<String> = catalog.activities.iter().map(track_key).collect();
    for s in skills {
        let e = |m: String| format!("skills: {}: {m}", s.id);
        if s.id.is_empty() || !crate::paths::is_id(&s.id) {
            return Err(format!("skills: id {:?} is not a-z, 0-9 and -", s.id));
        }
        if !ids.insert(s.id.as_str()) {
            return Err(format!("skills: duplicate id {}", s.id));
        }
        if s.title.trim().is_empty() {
            return Err(e("title is empty".into()));
        }
        if let Some(t) = s.tracks.iter().find(|t| !tracks.contains(*t)) {
            return Err(e(format!("track {t:?} is not in the catalog")));
        }
        if let Some(a) = s.activities.iter().find(|a| catalog.get(a).is_none()) {
            return Err(e(format!("activity {a:?} is not in the catalog")));
        }
        if !(MIN_LEVELS..=MAX_LEVELS).contains(&s.levels.len()) {
            return Err(e(format!(
                "has {} levels, needs {MIN_LEVELS} to {MAX_LEVELS}",
                s.levels.len()
            )));
        }
        let mut last = 0;
        for (i, l) in s.levels.iter().enumerate() {
            if l.at <= last {
                return Err(e(format!(
                    "level {} at {} must be above {last}",
                    i + 1,
                    l.at
                )));
            }
            last = l.at;
            if l.can.trim().is_empty() || l.can.chars().count() > MAX_CAN {
                return Err(e(format!(
                    "level {} can must be 1 to {MAX_CAN} characters",
                    i + 1
                )));
            }
        }
        if !s.writing {
            let offered = units_offered(s, catalog);
            if last > offered {
                return Err(e(format!(
                    "last level at {last} is more than the {offered} units the catalog offers"
                )));
            }
        }
    }
    let unmapped: Vec<&str> = catalog
        .activities
        .iter()
        .filter(|a| {
            !skills
                .iter()
                .any(|s| s.tracks.contains(&track_key(a)) || s.activities.contains(&a.id))
        })
        .map(|a| a.id.as_str())
        .collect();
    if !unmapped.is_empty() {
        return Err(format!("skills: activities in no skill: {unmapped:?}"));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::catalog;

    fn fixture() -> (Vec<SkillDef>, Catalog) {
        let catalog = catalog::load().unwrap();
        (catalog.skills.clone(), catalog)
    }

    #[test]
    fn the_embedded_skills_load_and_validate() {
        let (skills, catalog) = fixture();
        validate(&skills, &catalog).unwrap();
        let ids: Vec<&str> = skills.iter().map(|s| s.id.as_str()).collect();
        assert_eq!(
            ids,
            [
                "rust",
                "python",
                "javascript",
                "fullstack",
                "ml",
                "networking",
                "security",
                "linux",
                "hardware",
                "systems",
                "osint",
                "repair",
                "git",
                "opensource",
                "writing"
            ]
        );
        let writing: Vec<&str> = skills
            .iter()
            .filter(|s| s.writing)
            .map(|s| s.id.as_str())
            .collect();
        assert_eq!(writing, ["writing"]);
        let rust = skills.iter().find(|s| s.id == "rust").unwrap();
        let ids: Vec<&str> = mapped(rust, &catalog)
            .iter()
            .map(|a| a.id.as_str())
            .collect();
        assert!(ids.contains(&"rust-book") && ids.contains(&"tauri-from-scratch"));
        let n2t = skills.iter().find(|s| s.id == "hardware").unwrap();
        assert_eq!(mapped(n2t, &catalog).len(), 5);
    }

    #[test]
    fn no_level_has_a_title_or_praise() {
        let (skills, _) = fixture();
        for s in &skills {
            for l in &s.levels {
                assert!(!l.can.contains('!'), "{}: {}", s.id, l.can);
                for word in ["Apprentice", "Practitioner", "Expert", "Master", "Novice"] {
                    assert!(!l.can.contains(word), "{}: {}", s.id, l.can);
                }
            }
        }
        let json = serde_json::to_value(&skills[0]).unwrap();
        assert!(json["levels"][0].get("title").is_none());
    }

    #[test]
    fn validate_rejects_bad_skills() {
        let (skills, catalog) = fixture();
        let with = |f: &dyn Fn(&mut Vec<SkillDef>)| {
            let mut s = skills.clone();
            f(&mut s);
            validate(&s, &catalog)
        };
        for (f, msg) in [
            (
                (|s: &mut Vec<SkillDef>| {
                    let first = s[0].clone();
                    s.push(first);
                }) as fn(&mut Vec<SkillDef>),
                "skills: duplicate id rust",
            ),
            (
                |s| s[0].tracks.push("coding/Nope".into()),
                "skills: rust: track \"coding/Nope\" is not in the catalog",
            ),
            (
                |s| s[0].activities.push("nope".into()),
                "skills: rust: activity \"nope\" is not in the catalog",
            ),
            (|s| s[0].levels.truncate(2), "skills: rust: has 2 levels"),
            (
                |s| {
                    let l = s[0].levels[0].clone();
                    s[0].levels.push(l);
                },
                "skills: rust: has 9 levels",
            ),
            (
                |s| s[0].levels[1].at = s[0].levels[0].at,
                "skills: rust: level 2 at 4 must be above 4",
            ),
            (
                |s| s[0].levels[0].at = 0,
                "skills: rust: level 1 at 0 must be above 0",
            ),
            (
                |s| s[0].levels[0].can = "x".repeat(101),
                "skills: rust: level 1 can must be 1 to 100",
            ),
            (
                |s| s[0].levels.last_mut().unwrap().at = 1000,
                "skills: rust: last level at 1000 is more than the",
            ),
            (
                |s| s.retain(|x| x.id != "hardware"),
                "skills: activities in no skill: [\"n2t-01-logic\"",
            ),
            (|s| s[0].id = "Rust Lang".into(), "is not a-z"),
        ] {
            let err = with(&f).unwrap_err();
            assert!(err.contains(msg), "{err}");
        }
        // Writing has no bound: its units come from finished pieces.
        assert!(with(&|s| s.last_mut().unwrap().levels.last_mut().unwrap().at = 10_000).is_ok());
    }

    #[test]
    fn units_offered_count_steps_and_bonus_extras() {
        let (skills, mut catalog) = fixture();
        let hardware = skills.iter().find(|s| s.id == "hardware").unwrap().clone();
        let before = units_offered(&hardware, &catalog);
        let steps: usize = mapped(&hardware, &catalog)
            .iter()
            .map(|a| a.steps.len())
            .sum();
        let bonus: usize = mapped(&hardware, &catalog)
            .iter()
            .map(|a| {
                a.extras
                    .iter()
                    .filter(|x| x.kind == ExtraKind::Bonus)
                    .count()
            })
            .sum();
        assert_eq!(before as usize, steps + bonus);
        let a = catalog
            .activities
            .iter_mut()
            .find(|a| a.id == "n2t-01-logic")
            .unwrap();
        for (id, kind) in [("b", ExtraKind::Bonus), ("i", ExtraKind::Idea)] {
            a.extras.push(catalog::ExtraDef {
                id: id.into(),
                after_step: 1,
                kind,
                title: "x".into(),
                text: "x".into(),
                read: None,
                activity: None,
            });
        }
        assert_eq!(units_offered(&hardware, &catalog), before + 1);
    }

    /// The parts and singles added with the full courses, in catalog order.
    const NEW_PARTS: [&str; 41] = [
        "js-guide-1",
        "js-guide-2",
        "js-guide-3",
        "js-guide-4",
        "js-guide-5",
        "js-guide-6",
        "python-dns-resolver",
        "ps-sqli-2",
        "ps-auth",
        "ps-files",
        "ps-access",
        "ps-server",
        "ps-modern",
        "ps-xss",
        "ps-client",
        "flask-tutorial-1",
        "flask-tutorial-2",
        "flask-tutorial-3",
        "flask-tutorial-4",
        "react-2",
        "react-3",
        "react-4",
        "react-5",
        "aoc-2015",
        "bandit-2",
        "bandit-3",
        "bandit-4",
        "bandit-5",
        "bandit-6",
        "bandit-7",
        "picoctf-2",
        "picoctf-3",
        "picoctf-4",
        "picoctf-5",
        "picoctf-6",
        "lgb-2",
        "lgb-3",
        "lgb-4",
        "omg-2",
        "omg-3",
        "oss-maintainer-guides",
    ];
    #[test]
    fn every_new_part_feeds_a_skill() {
        let (skills, catalog) = fixture();
        let ids: Vec<&str> = catalog
            .activities
            .iter()
            .map(|a| a.id.as_str())
            .filter(|id| NEW_PARTS.contains(id))
            .collect();
        assert_eq!(ids, NEW_PARTS, "missing or out of order");
        for id in NEW_PARTS {
            let a = catalog.get(id).unwrap();
            let feeds: Vec<&str> = skills
                .iter()
                .filter(|s| mapped(s, &catalog).iter().any(|m| m.id == a.id))
                .map(|s| s.id.as_str())
                .collect();
            assert!(!feeds.is_empty(), "{id} feeds no skill");
        }
        let python = skills.iter().find(|s| s.id == "python").unwrap();
        let js = skills.iter().find(|s| s.id == "javascript").unwrap();
        for n in 1..=4 {
            assert!(python.activities.contains(&format!("flask-tutorial-{n}")));
        }
        for n in 2..=5 {
            assert!(js.activities.contains(&format!("react-{n}")));
        }
    }
    /// Each new level and the part it is reached by (design 6.7).
    const ANCHORS: [(&str, usize, &str); 19] = [
        ("rust", 4, "rust-book-ch6"),
        ("rust", 5, "rust-book-ch9"),
        ("rust", 6, "rust-book-ch12"),
        ("rust", 7, "rust-book-ch16"),
        ("rust", 8, "rust-book-ch21"),
        ("python", 6, "flask-tutorial-2"),
        ("python", 7, "flask-tutorial-4"),
        ("python", 8, "aoc-2015"),
        ("javascript", 6, "js-guide-6"),
        ("javascript", 7, "react-3"),
        ("javascript", 8, "react-5"),
        ("networking", 6, "python-dns-resolver"),
        ("security", 6, "ps-modern"),
        ("security", 7, "ps-client"),
        ("security", 8, "picoctf-6"),
        ("linux", 6, "bandit-7"),
        ("git", 7, "lgb-4"),
        ("git", 8, "omg-3"),
        ("opensource", 7, "oss-maintainer-guides"),
    ];
    fn units(a: &Activity) -> u32 {
        let bonus = a
            .extras
            .iter()
            .filter(|x| x.kind == ExtraKind::Bonus)
            .count();
        (a.steps.len() + bonus) as u32
    }
    /// The full-stack skill's levels and the part each one ends at.
    const FULLSTACK_ANCHORS: [(usize, &str); 8] = [
        (1, "ts-3"),
        (2, "ts-7"),
        (3, "node-api-3"),
        (4, "node-api-6"),
        (5, "react-ts-3"),
        (6, "react-ts-5"),
        (7, "rust-wasm-5"),
        (8, "capstone-6"),
    ];
    #[test]
    fn fullstack_levels_sit_at_their_anchor() {
        let (skills, catalog) = fixture();
        let s = skills.iter().find(|s| s.id == "fullstack").unwrap();
        assert!(
            s.tracks.is_empty(),
            "fullstack is mapped by activities only"
        );
        let acts = mapped(s, &catalog);
        for (level, anchor) in FULLSTACK_ANCHORS {
            // Every mapped part in catalog order, up to and with the anchor.
            let end = acts.iter().position(|a| a.id == anchor).unwrap();
            let want: u32 = acts[..=end].iter().map(|a| units(a)).sum();
            assert_eq!(s.levels[level - 1].at, want, "fullstack level {level}");
        }
        assert_eq!(s.levels.len(), FULLSTACK_ANCHORS.len());
        let javascript = skills.iter().find(|s| s.id == "javascript").unwrap();
        let rust = skills.iter().find(|s| s.id == "rust").unwrap();
        for a in &acts {
            assert!(a.track == "Full-stack path", "{} is outside the path", a.id);
            if ["ts-", "node-api", "react-ts"]
                .iter()
                .any(|p| a.id.starts_with(p))
            {
                assert!(javascript.activities.contains(&a.id), "{}", a.id);
            }
            if a.id.starts_with("rust-wasm") {
                assert!(rust.activities.contains(&a.id), "{}", a.id);
            }
        }
        // Every part of the capstone counts, and nothing outside the path.
        let capstone = &catalog.course("full-stack-capstone").unwrap().parts;
        for id in capstone {
            assert!(s.activities.contains(id), "{id}");
        }
        assert_eq!(acts.last().map(|a| a.id.as_str()), Some("capstone-6"));
    }
    /// The machine learning skill's levels and the part each one ends at.
    const ML_ANCHORS: [(usize, &str); 4] = [
        (1, "sklearn-2"),
        (2, "sklearn-4"),
        (3, "sklearn-6"),
        (4, "sklearn-7"),
    ];
    #[test]
    fn ml_levels_sit_at_their_anchor() {
        let (skills, catalog) = fixture();
        let s = skills.iter().find(|s| s.id == "ml").unwrap();
        assert!(s.tracks.is_empty(), "ml is mapped by activities only");
        let acts = mapped(s, &catalog);
        let ids: Vec<&str> = acts.iter().map(|a| a.id.as_str()).collect();
        let mut want: Vec<&str> = catalog
            .course("scikit-learn")
            .unwrap()
            .parts
            .iter()
            .map(String::as_str)
            .collect();
        want.push("capstone-5");
        assert_eq!(ids, want);
        for (level, anchor) in ML_ANCHORS {
            let end = acts.iter().position(|a| a.id == anchor).unwrap();
            let want: u32 = acts[..=end].iter().map(|a| units(a)).sum();
            assert_eq!(s.levels[level - 1].at, want, "ml level {level}");
        }
        assert_eq!(s.levels.len(), ML_ANCHORS.len());
        // The scikit-learn parts also count for Python.
        let python = skills.iter().find(|s| s.id == "python").unwrap();
        for id in &catalog.course("scikit-learn").unwrap().parts {
            assert!(python.activities.contains(id), "{id}");
        }
    }
    #[test]
    fn new_levels_sit_at_their_anchor() {
        let (skills, catalog) = fixture();
        let book = &catalog.course("the-rust-book").unwrap().parts;
        for (skill, level, anchor) in ANCHORS {
            let s = skills.iter().find(|s| s.id == skill).unwrap();
            let want = if skill == "rust" {
                // The Rust Book is the spine: its parts up to the anchor.
                let end = book.iter().position(|p| p == anchor).unwrap();
                book[..=end]
                    .iter()
                    .map(|p| units(catalog.get(p).unwrap()))
                    .sum()
            } else {
                // The top level before this work, plus the skill's new
                // activities in catalog order up to the anchor.
                let first_new = ANCHORS
                    .iter()
                    .find(|(id, _, _)| *id == skill)
                    .map(|(_, l, _)| *l)
                    .unwrap();
                let base = s.levels[first_new - 2].at;
                let new: Vec<&Activity> = mapped(s, &catalog)
                    .into_iter()
                    .filter(|a| NEW_PARTS.contains(&a.id.as_str()))
                    .collect();
                let end = new.iter().position(|a| a.id == anchor).unwrap();
                base + new[..=end].iter().map(|a| units(a)).sum::<u32>()
            };
            assert_eq!(s.levels[level - 1].at, want, "{skill} level {level}");
        }
        for s in &skills {
            let last = ANCHORS
                .iter()
                .filter(|(id, _, _)| *id == s.id)
                .map(|(_, l, _)| *l)
                .max();
            if let Some(l) = last {
                assert_eq!(s.levels.len(), l, "{} has levels past its anchors", s.id);
            }
        }
    }
}
