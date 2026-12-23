// Visible finish lines: the nearest milestone of an activity, what finishing
// it opens, and how far each track (set) is. Pure.
import type { Activity, Catalog, ProgressView, SkillDef } from "../api";
import { doneSteps, skillLevel, skillUnits, skillsFed, unitsLeft, type UnitsCtx } from "./skills";

/** Tonight and the step card show a milestone only this close. */
export const NEAR_STEPS = 3;

export interface Milestone {
  /** finish: the activity; skill: the next level of a skill it feeds; track: the last one in its track. */
  kind: "finish" | "skill" | "track";
  /** Steps left. */
  steps: number;
  activity: Activity;
  skill?: SkillDef;
  /** The level the skill milestone reaches. */
  level?: number;
}

/**
 * The nearest of: finishing the activity (or, when it is the track's last
 * unfinished one, finishing the track), and the next level of each skill
 * it feeds. Measured in steps; ties go to that order. Null once finished.
 */
export function nextMilestone(a: Activity, catalog: Catalog, c: UnitsCtx): Milestone | null {
  const completed = c.view.progress.completed;
  if (completed.includes(a.id)) return null;
  const left = Math.max(1, a.steps.length - doneSteps(a, c.learning));
  const others = catalog.activities.filter((b) => b.section === a.section && b.track === a.track && b.id !== a.id);
  const lastInTrack = others.length > 0 && others.every((b) => completed.includes(b.id));
  let best: Milestone = { kind: lastInTrack ? "track" : "finish", steps: left, activity: a };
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
  const base = m.kind === "track" ? `Last one in ${m.activity.track}` : opts.inCard ? `${steps(m.steps)} to finish` : `${steps(m.steps)} to finish ${inSentence(m.activity.title)}`;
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
/** Finished of total per track ("<section>/<track>"), in catalog order. */
export function trackProgress(catalog: Catalog, view: ProgressView): Map<string, TrackProgress> {
  const out = new Map<string, TrackProgress>();
  for (const a of catalog.activities) {
    const key = trackKey(a);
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
