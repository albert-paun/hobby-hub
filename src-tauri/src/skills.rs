//! The skill map (skills.json): which tracks and activities feed each
//! skill, and its levels. A level has a number and a `can` line saying what
//! it opens up; levels never have titles. Units come from real work (the
//! frontend's `activityUnits`); nothing here feeds points.
use std::collections::BTreeSet;

use serde::{Deserialize, Serialize};

use crate::catalog::{Activity, Catalog, ExtraKind};

const SKILLS_JSON: &str = include_str!("../catalog/skills.json");
const MIN_LEVELS: usize = 3;
const MAX_LEVELS: usize = 6;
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
/// skill, 3 to 6 levels rising from 1, a `can` line of 1 to 100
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
                    s[0].levels.extend([l.clone(), l]);
                },
                "skills: rust: has 7 levels",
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
}
