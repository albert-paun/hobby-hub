// The session recap: the win first, then the numbers, skill movement and a
// record that fell; last, the nearest milestone and the next step, so a
// session ends on a clear next action. Used by the pause sheet and Home.
import type { Activity, Catalog, CourseManifest, Journal, Learning, Motivation, ProgressView, Session, SkillDef } from "../api";
import { fillBar, setFill } from "../components/progressBar";
import { h } from "../ui/dom";
import { cutText } from "../views/home";
import { addDays, durationText, eveningDate, goalFor, isWorking, sessionSteps, shortDate, weekEvenings, weekKey, weekdayName } from "./calendar";
import { milestoneText, nextMilestone, opensOnFinish } from "./milestone";
import { fallenRecords } from "./records";
import { distanceText, levelAt, levelFraction, skillLevel, skillsBefore, skillsNow, skillsOf } from "./skills";
import { estimateMinutes, minutesText, resumeStep, startPartText, tonightPick } from "./tonight";

/** A recap is offered on Home for this long after the session ended. */
export const RECAP_DAYS = 7;
/** A session is over once this long has passed without work. */
export const SESSION_GAP_MS = 30 * 60_000;
export const NOTHING_OPEN = "Everything open is finished. New activities open as you earn points.";

export interface RecapCtx {
  catalog: Catalog;
  view: ProgressView;
  learning: Learning;
  index: CourseManifest[];
  journal: Journal;
  motivation: Motivation;
  now: number;
}
export interface RecapSkill {
  skill: SkillDef;
  /** Bar width at the session's start and now, 0 to 1; a level reached this session fills to 1. */
  from: number;
  to: number;
  level: number;
  /** A new level this session. */
  reached: boolean;
  gained: number;
  /**
   * "level 2 · 3 steps to level 3"; "level 2" when reached this session or
   * when the milestone line already gives that distance.
   */
  text: string;
}
type NumberKind = "min" | "steps" | "pages" | "checks";
export interface Recap {
  session: Session;
  /** "today", "yesterday", a weekday or "3 Dec". */
  when: string;
  win: string;
  winKind: "finished" | "built" | "level" | "goal" | "record" | NumberKind;
  numbers: { kind: NumberKind; text: string }[];
  skills: RecapSkill[];
  /** A record that fell, when it is not already the win. */
  record: string | null;
  /** The nearest milestone of Tonight's activity, at any distance. */
  milestone: string | null;
  /**
   * Tonight's resume point; null when everything open is finished. `start`
   * is "start chapter 4 of The Rust Book" for a course's next part.
   */
  next: { activity: Activity; step: number; text: string; minutes: string; start?: string | null } | null;
}

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
function whenText(session: Session, now: number): string {
  const day = eveningDate(session.end || session.start);
  const today = eveningDate(now);
  if (day === today) return "today";
  if (day === addDays(today, -1)) return "yesterday";
  for (let i = 2; i < 7; i++) if (day === addDays(today, -i)) return weekdayName(day);
  return shortDate(day);
}

/**
 * The recap of `session`. `before` and `after` are skill units by skill id
 * at the session's start and now (skillsBefore / skillsNow).
 */
export function buildRecap(session: Session, before: Record<string, number>, after: Record<string, number>, ctx: RecapCtx): Recap {
  const { catalog, journal: j } = ctx;
  const title = (id: string) => catalog.activities.find((a) => a.id === id)?.title;
  const skills: RecapSkill[] = skillsOf(catalog)
    .filter((s) => (after[s.id] ?? 0) > (before[s.id] ?? 0))
    .map((s) => {
      const b = before[s.id] ?? 0;
      const u = after[s.id] ?? 0;
      const levelBefore = levelAt(s, b);
      const reached = levelAt(s, u) > levelBefore;
      const level = skillLevel(s, u, j);
      const distance = distanceText(s, u, level);
      return {
        skill: s,
        // A new level: the bar completes the level just finished, the win drawn full.
        from: levelFraction(s, b, levelBefore),
        to: reached ? 1 : levelFraction(s, u, level),
        level,
        reached,
        gained: u - b,
        text: reached || !distance ? `level ${level}` : `level ${level} \u00b7 ${distance}`,
      };
    })
    .sort((x, y) => Number(y.reached) - Number(x.reached) || y.gained - x.gained)
    .slice(0, 2);
  const steps = sessionSteps(session);
  const numbers: Recap["numbers"] = [];
  if (session.active_min > 0) numbers.push({ kind: "min", text: durationText(session.active_min) });
  if (steps > 0) numbers.push({ kind: "steps", text: count(steps, "step", "steps") });
  if (session.pages.length > 0) numbers.push({ kind: "pages", text: count(session.pages.length, "page", "pages") });
  if (session.checks > 0) numbers.push({ kind: "checks", text: `${count(session.checks, "check", "checks")} passed` });
  const records = fallenRecords(j.sessions, session);

  // Only what is still finished: a done mark taken back since is no win.
  const finished = [...session.finished].reverse().find((id) => title(id) && ctx.view.progress.completed.includes(id));
  const built = [...session.built]
    .reverse()
    .map((k) => j.built.find((b) => b.key === k && !b.hidden))
    .find(Boolean);
  const reachedSkill = skills.find((s) => s.reached);
  const week = weekKey(eveningDate(session.start));
  const goal = ctx.motivation.weekly ? goalFor(j.goals, week) : 0;
  const earlier = j.sessions.filter((s) => s.start < session.start);
  const goalMet = goal > 0 && weekEvenings(earlier, week) < goal && weekEvenings([...earlier, session], week) >= goal;
  let win: string;
  let winKind: Recap["winKind"];
  if (finished) [win, winKind] = [`Finished: ${title(finished)}`, "finished"];
  else if (built) [win, winKind] = [`Built: ${built.title}`, "built"];
  else if (reachedSkill) [win, winKind] = [`${reachedSkill.skill.title} \u00b7 level ${reachedSkill.level}`, "level"];
  else if (goalMet) [win, winKind] = [`Weekly goal met: ${count(goal, "evening", "evenings")}`, "goal"];
  else if (records.length) [win, winKind] = [records[0], "record"];
  else if (steps > 0) [win, winKind] = [`${count(steps, "step", "steps")} done`, "steps"];
  else if (session.pages.length > 0) [win, winKind] = [`${count(session.pages.length, "page", "pages")} read`, "pages"];
  else [win, winKind] = [`${durationText(session.active_min)} of work`, "min"];

  const pick = tonightPick(catalog, ctx.view, ctx.learning);
  let milestone: string | null = null;
  let next: Recap["next"] = null;
  if (pick) {
    const a = pick.activity;
    const at = resumeStep(a, ctx.learning.activities[a.id]);
    const m = nextMilestone(a, catalog, { learning: ctx.learning, view: ctx.view, journal: j });
    if (m) milestone = milestoneText(m, { opens: m.kind === "skill" ? null : (opensOnFinish(a, catalog, ctx.view)[0] ?? null) });
    // The milestone says "4 steps to Rust level 2": that skill's row keeps only its level.
    if (m?.kind === "skill") {
      for (const row of skills) if (!row.reached && row.skill.id === m.skill!.id) row.text = `level ${row.level}`;
    }
    next = {
      activity: a,
      step: at.step,
      text: cutText(a.steps[at.step - 1]?.text ?? "", 80),
      minutes: minutesText(estimateMinutes(at.step, a, ctx.learning, ctx.index, j)),
      start: pick.kind === "next-part" ? startPartText(a, catalog) : null,
    };
  }
  return {
    session,
    when: whenText(session, ctx.now),
    win,
    winKind,
    numbers,
    skills,
    record: records.find((r) => r !== win) ?? null,
    milestone,
    next,
  };
}
/** The recap of `session` with its before and after units worked out. */
export function buildRecapFor(session: Session, ctx: RecapCtx): Recap {
  const c = { learning: ctx.learning, view: ctx.view, journal: ctx.journal };
  return buildRecap(session, skillsBefore(session, ctx.catalog, c), skillsNow(ctx.catalog, c), ctx);
}
/**
 * The newest working session when it is over, unseen, and ended less than 7
 * days ago: Home shows its recap. Later work makes it the next one.
 */
export function unseenRecap(j: Journal, now: number): Session | null {
  const last = j.sessions.filter(isWorking).sort((a, b) => a.start - b.start).pop();
  if (!last || j.seen.recap_session === last.start) return null;
  const end = last.end || last.start;
  if (now - end <= SESSION_GAP_MS || now - end >= RECAP_DAYS * 86_400_000) return null;
  return last;
}
/** Home's one line: "Last session · yesterday · Built: Square numbers · 42 min · 3 steps". */
export function recapLine(r: Recap): string {
  const numbers = r.numbers.filter((n) => n.kind !== r.winKind).slice(0, 2);
  return ["Last session", r.when, r.win, ...numbers.map((n) => n.text)].join(" \u00b7 ");
}

/**
 * The full recap. `offer` adds the one-time "Remind me at a set time" link
 * under the Next line; `onNext` makes the Next line open that step.
 */
export function recapView(r: Recap, opts: { compact?: boolean; offer?: (() => void) | null; onNext?: (() => void) | null } = {}): HTMLElement {
  if (opts.compact) return h("span", { class: "recap-line" }, recapLine(r));
  const skillRows = r.skills.map((s) => {
    const bar = fillBar(s.from, `${s.skill.title} ${s.text}`);
    // Fills from where it stood when the session started.
    requestAnimationFrame(() => requestAnimationFrame(() => setFill(bar, s.to, `${s.skill.title} ${s.text}`)));
    return h("div", { class: "recap-skill" }, h("span", { class: "recap-skill-name" }, s.skill.title), bar, h("span", { class: "recap-skill-text" }, s.text));
  });
  const tail: HTMLElement[] = [];
  if (r.next) {
    const text = r.next.start ? `Next: ${r.next.start} \u00b7 ${r.next.text}` : `Next: Step ${r.next.step} \u00b7 ${r.next.text}`;
    tail.push(
      h("p", { class: "recap-milestone" }, r.milestone ?? ""),
      h("p", { class: "recap-next" }, opts.onNext ? h("button", { class: "link-btn", onclick: opts.onNext }, text) : text),
      h("p", { class: "recap-time" }, r.next.minutes),
    );
    if (opts.offer) tail.push(h("p", { class: "recap-offer" }, h("button", { class: "link-btn", onclick: opts.offer }, "Remind me at a set time")));
  } else {
    tail.push(h("p", { class: "recap-milestone" }, NOTHING_OPEN));
  }
  return h(
    "div",
    { class: "recap" },
    h("p", { class: "recap-win" }, r.win),
    r.numbers.length ? h("p", { class: "recap-numbers" }, r.numbers.map((n) => n.text).join(" \u00b7 ")) : null,
    skillRows,
    r.record ? h("p", { class: "recap-record" }, r.record) : null,
    h("hr", { class: "recap-rule" }),
    tail,
  );
}
