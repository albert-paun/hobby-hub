// The evening prompt and the badge while the app is closed, as one plan for
// notify_schedule, which replaces every Hobby Hub request with it. The
// frontend owns the date rules: one notification a day at the learner's
// time for the next 7 days, none today once the time has passed or today
// already counts as an evening. After 7 days without opening the app the
// prompts stop by themselves; the app does not chase.
import { api, PROGRESS_EVENT, type EveningItem, type EveningPlan } from "../api";
import { errorText } from "../ui/dom";
import { dockBadge, loadMotivationCtx, type MotivationCtx } from "./badge";
import { addDays, DAY_START_HOUR, evenings } from "./calendar";
import { inSentence } from "./milestone";
import { estimateMinutes, minutesText, resumeStep, startPartText, tonightPick } from "./tonight";

const DAYS = 7;
const MAX_BODY = 200;
const pad = (n: number) => String(n).padStart(2, "0");
/** The local calendar date of `ms` (midnight to midnight, unlike eveningDate). */
export function calendarDate(ms: number): string {
  const t = new Date(ms);
  return `${t.getFullYear()}-${pad(t.getMonth() + 1)}-${pad(t.getDate())}`;
}
/**
 * "Tonight: step 4 of a guessing game in Rust · about 15 min", or for a
 * course's next part "Tonight: start chapter 7 of The Rust Book · about
 * 20 min"; null with nothing to resume.
 */
export function eveningBody(ctx: MotivationCtx): string | null {
  const pick = tonightPick(ctx.catalog, ctx.view, ctx.learning);
  if (!pick) return null;
  const a = pick.activity;
  const at = resumeStep(a, ctx.learning.activities[a.id]);
  const minutes = minutesText(estimateMinutes(at.step, a, ctx.learning, ctx.index, ctx.journal));
  const start = pick.kind === "next-part" ? startPartText(a, ctx.catalog) : null;
  const what = start ?? `step ${at.step} of ${inSentence(a.title)}`;
  return `Tonight: ${what} \u00b7 ${minutes}`.slice(0, MAX_BODY);
}
/** The plan for `ctx`; `quitting` adds `hh.badge.now` when the badge rule holds. */
export function planFor(ctx: MotivationCtx, quitting: boolean): EveningPlan {
  const m = ctx.motivation;
  const today = calendarDate(ctx.now);
  const items: EveningItem[] = [];
  const body = m.evening ? eveningBody(ctx) : null;
  const time = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(m.evening_time);
  if (body && time) {
    const t = new Date(ctx.now);
    const passed = t.getHours() * 60 + t.getMinutes() >= Number(time[1]) * 60 + Number(time[2]);
    const worked = evenings(ctx.journal.sessions).has(today);
    for (let i = passed || worked ? 1 : 0; i < DAYS; i++) items.push({ date: addDays(today, i), body, badge: m.dock_badge });
  }
  const closed = m.dock_badge && m.badge_closed;
  const dates: string[] = [];
  const pick = closed ? tonightPick(ctx.catalog, ctx.view, ctx.learning) : null;
  if (pick && pick.kind !== "new") {
    // The next seven 04:00s after now.
    const first = new Date(ctx.now).getHours() < DAY_START_HOUR ? today : addDays(today, 1);
    for (let i = 0; i < DAYS; i++) dates.push(addDays(first, i));
  }
  return { evening: { time: m.evening_time, items }, badge: { dates, now: quitting && closed && dockBadge(ctx) } };
}
/** Reads the learner's data and builds the plan. */
export async function eveningPlan(opts: { quitting: boolean }): Promise<EveningPlan> {
  return planFor(await loadMotivationCtx({ fresh: true }), opts.quitting);
}

let lastError: string | null = null;
let soon: ReturnType<typeof setTimeout> | null = null;
/** "Couldn't schedule the evening prompt: …" for Settings, when the last schedule failed. */
export function scheduleError(): string | null {
  return lastError ? `Couldn't schedule the evening prompt: ${lastError}` : null;
}
/** Builds the plan and schedules it; rejects with the reason, which Settings shows. */
export async function reschedule(): Promise<void> {
  try {
    await api.notifySchedule(await eveningPlan({ quitting: false }));
    lastError = null;
  } catch (e) {
    lastError = errorText(e);
    throw e;
  }
}
/** After a step or a finish: rescheduled once, a second after the last call, when the journal has the work. */
export function rescheduleSoon(): void {
  if (soon) clearTimeout(soon);
  soon = setTimeout(() => {
    soon = null;
    void reschedule().catch(() => {});
  }, 1000);
}
/** On the way out; never rejects, and resolves only once macOS answered (2 s at most). */
export async function scheduleAtQuit(): Promise<void> {
  if (soon) clearTimeout(soon);
  soon = null;
  await eveningPlan({ quitting: true })
    .then((plan) => api.notifySchedule(plan))
    .catch(() => {});
}
/** At start and after every finish (set_activity_done broadcasts the new progress); the returned function stops it. */
export function startEvening(): () => void {
  window.addEventListener(PROGRESS_EVENT, rescheduleSoon);
  void reschedule().catch(() => {});
  return () => {
    window.removeEventListener(PROGRESS_EVENT, rescheduleSoon);
    if (soon) clearTimeout(soon);
    soon = null;
  };
}
