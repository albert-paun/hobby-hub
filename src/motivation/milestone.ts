// Visible finish lines: the nearest milestone of an activity, what finishing
// it opens, and how far each set (a course, or a track with no course) is. Pure.
import type { Activity, Catalog, PartName, ProgressView, SkillDef } from "../api";
import { courseOf, partsOf } from "../courses";
import { doneSteps, skillLevel, skillUnits, skillsFed, unitsLeft, type UnitsCtx } from "./skills";

/** Tonight and the step card show a milestone only this close. */
export const NEAR_STEPS = 3;

export interface Milestone {
  /** finish: the activity; skill: the next level of a skill it feeds; set: the last one in its set (setOf). */
  kind: "finish" | "skill" | "set";
  /** Steps left. */
  steps: number;
  activity: Activity;
  skill?: SkillDef;
  /** The level the skill milestone reaches. */
  level?: number;
  /** The set's label, for a set milestone: "The Rust Book", or the track. */
  set?: string;
}

/**
 * The nearest of: finishing the activity (or, when it is the last
 * unfinished one of its set, finishing the set), and the next level of each
 * skill it feeds. Measured in steps; ties go to that order. Null once finished.
 */
export function nextMilestone(a: Activity, catalog: Catalog, c: UnitsCtx): Milestone | null {
  const completed = c.view.progress.completed;
  if (completed.includes(a.id)) return null;
  const left = Math.max(1, a.steps.length - doneSteps(a, c.learning));
  const set = setOf(a, catalog, c.view);
  // The others in the set are all finished, and this one is not.
  const lastInSet = !!set && set.total > 1 && set.finished === set.total - 1;
  let best: Milestone = lastInSet ? { kind: "set", steps: left, activity: a, set: set.label } : { kind: "finish", steps: left, activity: a };
  for (const skill of skillsFed(a, catalog)) {
    const units = skillUnits(skill, catalog, c);
    const level = skillLevel(skill, units, c.journal);
    const toNext = unitsLeft(skill, units, level);
    if (toNext !== null && toNext < best.steps) best = { kind: "skill", steps: toNext, activity: a, skill, level: level + 1 };
  }
  return best;
}
export const isNear = (m: Milestone | null): m is Milestone => !!m && m.steps <= NEAR_STEPS;

const steps = (n: number) => `${n} ${n === 1 ? "step" : "steps"}`;
/**
 * A title inside a sentence: a leading "A", "An" or "The" before a
 * lowercase word is lowercased ("a guessing game in Rust"); a name such as
 * "The Rust Book" stays as it is.
 */
export function inSentence(title: string): string {
  return /^(A|An|The) \p{Ll}/u.test(title) ? title[0].toLowerCase() + title.slice(1) : title;
}
/**
 * "2 steps to finish a guessing game in Rust" ("2 steps to finish" in the
 * step card, where the activity is in view), "1 step to Rust level 3",
 * "Last one in Rust"; with `opens`, ", then {title} opens" after a finish.
 */
export function milestoneText(m: Milestone, opts: { inCard?: boolean; opens?: Activity | null } = {}): string {
  if (m.kind === "skill") return `${steps(m.steps)} to ${m.skill!.title} level ${m.level}`;
  const base = m.kind === "set" ? `Last one in ${m.set ?? m.activity.track}` : opts.inCard ? `${steps(m.steps)} to finish` : `${steps(m.steps)} to finish ${inSentence(m.activity.title)}`;
  return opts.opens ? `${base}, then ${inSentence(opts.opens.title)} opens` : base;
}

/** Activities that are locked now and would be unlocked if `a` were finished. */
export function opensOnFinish(a: Activity, catalog: Catalog, view: ProgressView): Activity[] {
  const done = new Set([...view.progress.completed, a.id]);
  const points = view.points + (view.progress.completed.includes(a.id) ? 0 : a.points);
  return catalog.activities
    .filter((b) => !view.unlocked.includes(b.id) && (!b.after || done.has(b.after)) && points >= b.unlock_points)
    .sort((x, y) => Number(y.after === a.id) - Number(x.after === a.id)); // stable: `after === a.id` first, then catalog order
}

export interface TrackProgress {
  section: string;
  track: string;
  finished: number;
  total: number;
}
export const trackKey = (a: Pick<Activity, "section" | "track">) => `${a.section}/${a.track}`;
/** "<section>/<track>" of every track that holds a course. */
function courseTracks(catalog: Catalog): Set<string> {
  return new Set((catalog.courses ?? []).map(trackKey));
}
/**
 * Finished of total per track ("<section>/<track>"), in catalog order, for
 * tracks that hold no course: there every activity is a single. A track
 * with a course has no entry; the course is the set there.
 */
export function trackProgress(catalog: Catalog, view: ProgressView): Map<string, TrackProgress> {
  const out = new Map<string, TrackProgress>();
  const skip = courseTracks(catalog);
  for (const a of catalog.activities) {
    const key = trackKey(a);
    if (skip.has(key)) continue;
    const t = out.get(key) ?? { section: a.section, track: a.track, finished: 0, total: 0 };
    t.total += 1;
    if (view.progress.completed.includes(a.id)) t.finished += 1;
    out.set(key, t);
  }
  return out;
}
/** "1 of 3 finished", or "all 3 finished". */
export function setText(t: TrackProgress): string {
  return t.finished === t.total && t.total > 1 ? `all ${t.total} finished` : `${t.finished} of ${t.total} finished`;
}
/**
 * "Rust: 2 of 3 finished"; a track whose name has its own colon gets a
 * middle dot instead: "Part I: Hardware · 1 of 5 finished".
 */
export function trackSetText(track: string, t: TrackProgress): string {
  return track.includes(":") ? `${track} \u00b7 ${setText(t)}` : `${track}: ${setText(t)}`;
}
/** The set an activity belongs to: its course, or its track when the track holds no course. */
export interface SetProgress {
  kind: "course" | "track";
  /** The course title, or the track name. */
  label: string;
  finished: number;
  total: number;
  /** A course's part name ("chapter"); null for a track. */
  unit: PartName | null;
}
/**
 * A part's set is its course; a single on a track with no course has its
 * track; a single on a track that also holds a course has none (null).
 */
export function setOf(a: Activity, catalog: Catalog, view: ProgressView): SetProgress | null {
  const course = courseOf(a, catalog);
  if (course) {
    const parts = partsOf(course, catalog);
    const finished = parts.filter((p) => view.progress.completed.includes(p.id)).length;
    return { kind: "course", label: course.title, finished, total: parts.length, unit: course.part_name };
  }
  const t = trackProgress(catalog, view).get(trackKey(a));
  return t ? { kind: "track", label: a.track, finished: t.finished, total: t.total, unit: null } : null;
}
/**
 * "The Rust Book: 4 of 21 chapters finished" ("all 21 chapters" once every
 * part is); a track set reads as trackSetText.
 */
export function setLine(s: SetProgress): string {
  if (s.kind === "track") return trackSetText(s.label, { section: "", track: s.label, finished: s.finished, total: s.total });
  const units = `${s.total} ${s.unit}s`;
  return s.finished === s.total ? `${s.label}: all ${units} finished` : `${s.label}: ${s.finished} of ${units} finished`;
}
