// Skill units and levels from real work. One rule for every place that
// shows a skill: a finished activity is all of its steps, an unfinished one
// its done steps, plus done bonus extras; a finished writing piece is 3
// units of Writing. Levels have numbers, never titles, and never fall.
// Pure.
import type { Activity, Catalog, Journal, Learning, ProgressView, Session, SkillDef, SkillLevelDef } from "../api";

export const UNITS_PER_PIECE = 3;

/** What units are computed from. */
export interface UnitsCtx {
  learning: Learning;
  view: ProgressView;
  journal: Journal;
}

export const extraKey = (a: Activity, id: string) => `${a.id}/${id}`;
const bonusKeys = (a: Activity) => new Set((a.extras ?? []).filter((e) => e.kind === "bonus").map((e) => extraKey(a, e.id)));

/** Done marks within the activity's steps. */
export function doneSteps(a: Activity, l: Learning): number {
  const total = a.steps.length;
  return new Set((l.activities[a.id]?.done_steps ?? []).filter((n) => n >= 1 && n <= total)).size;
}
/** Bonus extras of `a` marked done. */
export function bonusDone(a: Activity, j: Journal): number {
  return [...bonusKeys(a)].filter((k) => j.extras[k]?.done).length;
}
/** Bonus extras of `a` marked done during `session` and still done. */
function bonusDoneIn(a: Activity, session: Session, j: Journal): number {
  const keys = bonusKeys(a);
  return new Set(session.extras_done.filter((k) => keys.has(k) && j.extras[k]?.done)).size;
}
export function activityUnits(a: Activity, c: UnitsCtx): number {
  const steps = c.view.progress.completed.includes(a.id) ? a.steps.length : doneSteps(a, c.learning);
  return steps + bonusDone(a, c.journal);
}
export function skillsOf(catalog: Catalog): SkillDef[] {
  return catalog.skills ?? [];
}
export function feeds(skill: SkillDef, a: Activity): boolean {
  return skill.tracks.includes(`${a.section}/${a.track}`) || (skill.activities ?? []).includes(a.id);
}
/** The skills `a` feeds, in skills.json order. */
export function skillsFed(a: Activity, catalog: Catalog): SkillDef[] {
  return skillsOf(catalog).filter((s) => feeds(s, a));
}
const finishedPieces = (c: UnitsCtx) => c.view.progress.finished_writing.length;
function unitsWith(skill: SkillDef, catalog: Catalog, perActivity: (a: Activity) => number, pieces: number): number {
  const fromActivities = catalog.activities.filter((a) => feeds(skill, a)).reduce((n, a) => n + perActivity(a), 0);
  return fromActivities + (skill.writing ? UNITS_PER_PIECE * pieces : 0);
}
export function skillUnits(skill: SkillDef, catalog: Catalog, c: UnitsCtx): number {
  return unitsWith(skill, catalog, (a) => activityUnits(a, c), finishedPieces(c));
}
/** Units of every skill now, by skill id. */
export function skillsNow(catalog: Catalog, c: UnitsCtx): Record<string, number> {
  return Object.fromEntries(skillsOf(catalog).map((s) => [s.id, skillUnits(s, catalog, c)]));
}
/**
 * Units of `a` when `session` started (audit finding 25): what the session
 * added is taken back off. A session spanning a relaunch is one Session, so
 * this holds across it.
 */
export function unitsBefore(a: Activity, session: Session, c: UnitsCtx): number {
  const inSession = session.steps[a.id] ?? 0;
  const bonusIn = bonusDoneIn(a, session, c.journal);
  if (session.finished.includes(a.id)) {
    return Math.max(0, doneSteps(a, c.learning) - inSession) + Math.max(0, bonusDone(a, c.journal) - bonusIn);
  }
  return Math.max(0, activityUnits(a, c) - inSession - bonusIn);
}
/** Units of every skill when `session` started, by skill id. */
export function skillsBefore(session: Session, catalog: Catalog, c: UnitsCtx): Record<string, number> {
  const finished = new Set(c.view.progress.finished_writing);
  const pieces = Math.max(0, finished.size - new Set(session.writing.filter((n) => finished.has(n))).size);
  return Object.fromEntries(skillsOf(catalog).map((s) => [s.id, unitsWith(s, catalog, (a) => unitsBefore(a, session, c), pieces)]));
}
/** Levels reached by `units` alone. */
export function levelAt(skill: SkillDef, units: number): number {
  return skill.levels.filter((l) => units >= l.at).length;
}
/** The level shown: never below the highest one reached (journal.skill_floor). */
export function skillLevel(skill: SkillDef, units: number, j: Journal): number {
  return Math.min(skill.levels.length, Math.max(levelAt(skill, units), j.skill_floor[skill.id] ?? 0));
}
/** What the next level opens up, or null at the last level. */
export function nextLevelCan(skill: SkillDef, level: number): string | null {
  return skill.levels[level]?.can ?? null;
}
/** The bar toward the next level, 0 to 1; full at the last level. */
export function levelFraction(skill: SkillDef, units: number, level: number): number {
  const next: SkillLevelDef | undefined = skill.levels[level];
  if (!next) return 1;
  const from = level > 0 ? skill.levels[level - 1].at : 0;
  return Math.min(1, Math.max(0, (units - from) / Math.max(1, next.at - from)));
}
/** Units left to the next level, at least 1; null at the last level. */
export function unitsLeft(skill: SkillDef, units: number, level: number): number | null {
  const next = skill.levels[level];
  return next ? Math.max(1, next.at - units) : null;
}
/**
 * "3 steps to level 3"; Writing counts pieces, 3 units each: "1 piece to
 * level 2" (audit finding 34). Null at the last level.
 */
export function distanceText(skill: SkillDef, units: number, level: number): string | null {
  const left = unitsLeft(skill, units, level);
  if (left === null) return null;
  if (skill.writing) {
    const pieces = Math.ceil(left / UNITS_PER_PIECE);
    return `${pieces} ${pieces === 1 ? "piece" : "pieces"} to level ${level + 1}`;
  }
  return `${left} ${left === 1 ? "step" : "steps"} to level ${level + 1}`;
}
export interface SkillRow {
  skill: SkillDef;
  units: number;
  level: number;
  /** Toward the next level. */
  fraction: number;
  distance: string | null;
  /** What the next level opens up. */
  can: string | null;
  started: boolean;
}
export function skillRow(skill: SkillDef, units: number, j: Journal): SkillRow {
  const level = skillLevel(skill, units, j);
  return {
    skill,
    units,
    level,
    fraction: levelFraction(skill, units, level),
    distance: distanceText(skill, units, level),
    can: nextLevelCan(skill, level),
    started: units > 0 || level > 0,
  };
}
/** Every skill, in skills.json order. */
export function skillRows(catalog: Catalog, c: UnitsCtx): SkillRow[] {
  return skillsOf(catalog).map((s) => skillRow(s, skillUnits(s, catalog, c), c.journal));
}
