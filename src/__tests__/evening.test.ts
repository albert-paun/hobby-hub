import { describe, expect, it, vi } from "vitest";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(() => Promise.reject(new Error("no backend"))), Channel: class {} }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));
import { MOTIVATION_DEFAULTS, type Learning, type Motivation } from "../api";
import type { MotivationCtx } from "../motivation/badge";
import { calendarDate, eveningBody, planFor } from "../motivation/evening";
import { afterChapter3, courseCatalog, courseIndex, journalOf, progressView, session, skillCatalog } from "./fixtures";

// Monday 16 March 2026, local time.
const at = (day: number, hour: number, minute = 0) => new Date(2026, 2, day, hour, minute).getTime();
const learningOf = (): Learning => ({
  version: 1,
  pages: {},
  activities: { "rust-book": { current_step: 3, done_steps: [1, 2], visited_steps: [1, 2, 3], last_url: null, updated: 1 } },
});
const setUp = progressView({ completed: [], setup_done: { "rust-book": "/home/me/HobbyHub/activities/rust-book" } }, 0);
function ctxOf(now: number, m: Partial<Motivation> = {}, over: Partial<MotivationCtx> = {}): MotivationCtx {
  return {
    motivation: { ...MOTIVATION_DEFAULTS, evening: true, ...m },
    catalog: skillCatalog,
    view: setUp,
    learning: learningOf(),
    index: courseIndex,
    journal: journalOf(),
    now,
    ...over,
  };
}
const dates = (n: number, from: string) => Array.from({ length: n }, (_, i) => `2026-03-${String(Number(from.slice(8)) + i).padStart(2, "0")}`);

describe("the evening prompt plan", () => {
  it("names the next chapter right after one is finished, and the badge dates still come", () => {
    const l: Learning = { version: 1, pages: {}, activities: { ch3: { current_step: 4, done_steps: [1, 2, 3, 4], visited_steps: [], last_url: null, updated: 9 } } };
    const ctx = ctxOf(at(16, 18), { badge_closed: true, dock_badge: true }, { catalog: courseCatalog, view: afterChapter3(), learning: l });
    expect(eveningBody(ctx)).toBe("Tonight: start chapter 4 of The Rust Book \u00b7 about 10 min");
    expect(planFor(ctx, false).badge.dates).toHaveLength(7);
  });
  it("has the next 7 dates at the learner's time, today included before the time", () => {
    const plan = planFor(ctxOf(at(16, 18, 0), { evening_time: "19:30" }), false);
    expect(plan.evening.time).toBe("19:30");
    expect(plan.evening.items.map((i) => i.date)).toEqual(dates(7, "2026-03-16"));
  });
  it("skips today once the time has passed", () => {
    const plan = planFor(ctxOf(at(16, 19, 30), { evening_time: "19:30" }), false);
    expect(plan.evening.items.map((i) => i.date)).toEqual(dates(6, "2026-03-17"));
  });
  it("skips today when today already counts as an evening", () => {
    const worked = journalOf({ sessions: [session({ start: at(16, 17), end: at(16, 17, 40), steps: { "rust-book": 1 } })] });
    const plan = planFor(ctxOf(at(16, 18), {}, { journal: worked }), false);
    expect(plan.evening.items[0].date).toBe("2026-03-17");
    expect(plan.evening.items).toHaveLength(6);
    // A quick look of a few minutes is not an evening.
    const look = journalOf({ sessions: [session({ start: at(16, 17), end: at(16, 17, 3), active_min: 3 })] });
    expect(planFor(ctxOf(at(16, 18), {}, { journal: look }), false).evening.items).toHaveLength(7);
  });
  it("after midnight, the new calendar day's prompt is still ahead", () => {
    const plan = planFor(ctxOf(at(17, 1)), false);
    expect(plan.evening.items[0].date).toBe("2026-03-17");
    expect(plan.evening.items).toHaveLength(7);
  });
  it("names tonight's step and the estimate", () => {
    const ctx = ctxOf(at(16, 18));
    const body = eveningBody(ctx)!;
    expect(body).toMatch(/^Tonight: step 3 of The Rust Book, chapters 1-3 \u00b7 about \d+ (min|h)/);
    expect(planFor(ctx, false).evening.items.every((i) => i.body === body)).toBe(true);
    expect(body).not.toMatch(/!/);
  });
  it("has no items while the prompt is off or nothing waits", () => {
    expect(planFor(ctxOf(at(16, 18), { evening: false }), false).evening.items).toEqual([]);
    const all = skillCatalog.activities.map((a) => a.id);
    expect(planFor(ctxOf(at(16, 18), {}, { view: progressView({ completed: all }, 1000) }), false).evening.items).toEqual([]);
  });
  it("switching it off keeps the time", () => {
    expect(planFor(ctxOf(at(16, 18), { evening: false, evening_time: "21:15" }), false).evening.time).toBe("21:15");
  });
  it("evening notifications carry the badge only while the Dock badge is on", () => {
    expect(planFor(ctxOf(at(16, 18)), false).evening.items.every((i) => i.badge)).toBe(true);
    expect(planFor(ctxOf(at(16, 18), { dock_badge: false }), false).evening.items.every((i) => !i.badge)).toBe(true);
  });
});

describe("the badge while the app is closed", () => {
  it("is off until the box is ticked", () => {
    expect(planFor(ctxOf(at(16, 18)), true).badge).toEqual({ dates: [], now: false });
  });
  it("has the next seven 04:00s after now", () => {
    expect(planFor(ctxOf(at(16, 18), { badge_closed: true }), false).badge.dates).toEqual(dates(7, "2026-03-17"));
    // Before 04:00, today's 04:00 is still ahead.
    expect(planFor(ctxOf(at(17, 2), { badge_closed: true }), false).badge.dates).toEqual(dates(7, "2026-03-17"));
  });
  it("adds hh.badge.now only in the plan made at quit, and only when the badge rule holds", () => {
    const ctx = ctxOf(at(16, 18), { badge_closed: true });
    expect(planFor(ctx, false).badge.now).toBe(false);
    expect(planFor(ctx, true).badge.now).toBe(true);
    const worked = journalOf({ sessions: [session({ start: at(16, 17), end: at(16, 17, 40), steps: { "rust-book": 1 } })] });
    expect(planFor({ ...ctx, journal: worked }, true).badge.now).toBe(false);
  });
  it("has nothing with the Dock badge off or no set-up activity", () => {
    expect(planFor(ctxOf(at(16, 18), { badge_closed: true, dock_badge: false }), true).badge).toEqual({ dates: [], now: false });
    expect(planFor(ctxOf(at(16, 18), { badge_closed: true }, { view: progressView({ completed: [], setup_done: {} }, 0) }), true).badge).toEqual({ dates: [], now: false });
  });
});

describe("dates", () => {
  it("are local calendar dates", () => {
    expect(calendarDate(at(16, 0, 30))).toBe("2026-03-16");
    expect(calendarDate(at(16, 23, 59))).toBe("2026-03-16");
  });
});
