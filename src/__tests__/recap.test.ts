import { afterAll, describe, expect, it, vi } from "vitest";
const zone = process.env.TZ;
process.env.TZ = "Europe/Berlin";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(() => Promise.reject(new Error("no backend"))) }));
import { MOTIVATION_DEFAULTS, type ActivityState, type Catalog, type Journal, type Session } from "../api";
import { buildRecap, buildRecapFor, NOTHING_OPEN, recapLine, recapView, unseenRecap, type RecapCtx } from "../motivation/recap";
import { catalog, courseIndex, journalOf, lessonActivities, progressView, session, skillCatalog } from "./fixtures";

afterAll(() => {
  if (zone === undefined) delete process.env.TZ;
  else process.env.TZ = zone;
});
const at = (d: number, hh = 20) => new Date(2026, 2, d, hh).getTime();
// Thursday 5 March 2026, 19:30.
const NOW = new Date(2026, 2, 5, 19, 30).getTime();
const state = (done: number[], more: Partial<ActivityState> = {}): ActivityState => ({ current_step: 0, done_steps: done, visited_steps: [], last_url: null, updated: 1, ...more });
const ctx = (more: { journal?: Partial<Journal>; done?: number[]; completed?: string[]; catalog?: Catalog; weekly?: boolean } = {}): RecapCtx => ({
  catalog: more.catalog ?? skillCatalog,
  view: progressView({ completed: more.completed ?? [], setup_done: { "rust-book": "/x" } }),
  learning: { version: 1, pages: {}, activities: { "rust-book": state(more.done ?? []) } },
  index: courseIndex,
  journal: journalOf(more.journal ?? {}),
  motivation: { ...MOTIVATION_DEFAULTS, weekly: more.weekly ?? true },
  now: NOW,
});
/** The recap of the journal's last session. */
const recapOf = (c: RecapCtx) => buildRecapFor(c.journal.sessions[c.journal.sessions.length - 1], c);
const last = (more: Partial<Session>) => session({ start: at(4), end: at(4, 21), ...more });
const texts = (el: HTMLElement) => [...el.querySelectorAll("p, span, button")].map((e) => e.textContent ?? "");

describe("the win", () => {
  it("is the first of finished, built, level, weekly goal, record, steps, pages, minutes", () => {
    const built = { key: "rust-book#2", kind: "program" as const, title: "Square numbers", activity: "rust-book", created: at(4), updated: at(4), backfilled: false, hidden: false, output: null, code: null, files: [], excerpt: null, photo: null, link: null, note: null };
    const all = last({ steps: { "rust-book": 2 }, finished: ["rust-book"], built: ["rust-book#2"], active_min: 40 });
    expect(recapOf(ctx({ journal: { sessions: [all], built: [built] }, completed: ["rust-book"] })).win).toBe("Finished: The Rust Book, chapters 1-3");
    const noFinish = last({ steps: { "rust-book": 2 }, built: ["rust-book#2"] });
    expect(recapOf(ctx({ journal: { sessions: [noFinish], built: [built] }, done: [1, 2] })).win).toBe("Built: Square numbers");
    // Rust had 1 unit at the start, 3 now: level 1 reached.
    const level = last({ steps: { "rust-book": 2 } });
    expect(recapOf(ctx({ journal: { sessions: [level] }, done: [1, 2, 3] })).win).toBe("Rust \u00b7 level 1");
    // No level reached: Rust had 2 and has 3.
    expect(recapOf(ctx({ journal: { sessions: [last({ steps: { "rust-book": 1 } })] }, done: [1, 2, 3] })).win).toBe("1 step done");
    expect(recapOf(ctx({ journal: { sessions: [last({ pages: ["a", "b"] })] } })).win).toBe("2 pages read");
    expect(recapOf(ctx({ journal: { sessions: [last({ active_min: 12 })] } })).win).toBe("12 min of work");
  });
  it("is not Finished for an activity whose done mark was taken back", () => {
    const undone = last({ finished: ["rust-book"], pages: ["a", "b"] });
    const r = recapOf(ctx({ journal: { sessions: [undone] }, completed: [] }));
    expect(r.win).toBe("2 pages read");
    expect(recapLine(r)).not.toContain("Finished");
    expect(recapOf(ctx({ journal: { sessions: [undone] }, completed: ["rust-book"] })).win).toBe("Finished: The Rust Book, chapters 1-3");
  });
  it("is a weekly goal met this session, unless Weekly rhythm is off", () => {
    const monday = session({ start: at(2), end: at(2, 21), checks: 1 });
    const today = last({ pages: ["a", "b"] });
    const journal = { sessions: [monday, today], goals: { "2026-W10": 2 } };
    expect(recapOf(ctx({ journal })).win).toBe("Weekly goal met: 2 evenings");
    expect(recapOf(ctx({ journal, weekly: false })).win).toBe("2 pages read");
    // Met already by an earlier evening: not this session's win.
    expect(recapOf(ctx({ journal: { ...journal, goals: { "2026-W10": 1 } } })).win).toBe("2 pages read");
  });
  it("is a record that fell, and a record line shows only when one was beaten", () => {
    const before = session({ start: at(2), end: at(2, 21), pages: ["a"] });
    const beat = last({ pages: ["b", "c", "d"], steps: { "rust-book": 1 } });
    const r = recapOf(ctx({ journal: { sessions: [before, beat] }, done: [1, 2, 3] }));
    expect(r.win).toBe("New record: most pages in an evening (3)");
    expect(r.record).toBeNull();
    // With a bigger win, the record gets its own line.
    const leveled = recapOf(ctx({ journal: { sessions: [before, last({ pages: ["b", "c", "d"], steps: { "rust-book": 2 } })] }, done: [1, 2, 3] }));
    expect(leveled.win).toBe("Rust \u00b7 level 1");
    expect(leveled.record).toBe("New record: most pages in an evening (3)");
    // The very first session beats nothing.
    expect(recapOf(ctx({ journal: { sessions: [beat] }, done: [1, 2] })).record).toBeNull();
  });
});

describe("the recap", () => {
  it("lists the numbers without zeros", () => {
    const r = recapOf(ctx({ journal: { sessions: [last({ active_min: 42, steps: { "rust-book": 3 }, checks: 2 })] }, done: [1, 2, 3] }));
    expect(r.numbers.map((n) => n.text)).toEqual(["42 min", "3 steps", "2 checks passed"]);
  });
  it("moves at most 2 skills, a level reached first, stated as a level or a distance", () => {
    const c = ctx({ journal: { sessions: [last({ steps: { "rust-book": 2 } })] }, done: [1, 2, 3] });
    const r = recapOf(c);
    expect(r.skills.map((s) => [s.skill.id, s.text, s.reached])).toEqual([["rust", "level 1", true]]);
    // A new level: the bar fills from where it stood to the end of the level just completed.
    expect(r.skills[0].from).toBe(0.5);
    expect(r.skills[0].to).toBe(1);
    const s = buildRecap(last({}), { rust: 2, puzzles: 0, writing: 0 }, { rust: 3, puzzles: 1, writing: 3 }, c);
    // Both reached a level; the one that gained more comes first, and Rust waits.
    expect(s.skills.map((x) => [x.skill.id, x.text])).toEqual([
      ["writing", "level 1"],
      ["puzzles", "level 1"],
    ]);
    const near = buildRecap(last({}), { rust: 2 }, { rust: 3 }, c);
    expect(near.skills.map((x) => x.text)).toEqual(["level 1 \u00b7 2 steps to level 2"]);
    expect(near.skills[0].to).toBeLessThan(1);
  });
  it("always ends on the nearest milestone, also 6 steps away, then the next step and its time", () => {
    const seven: Catalog = { ...catalog, activities: catalog.activities.map((a) => (a.id === "rust-book" ? { ...a, steps: lessonActivities[0].steps } : a)) };
    const c = ctx({ catalog: seven, journal: { sessions: [last({ steps: { "rust-book": 1 } })] }, done: [1] });
    const r = recapOf(c);
    expect(r.milestone).toBe("6 steps to finish The Rust Book, chapters 1-3, then Set up WireGuard yourself opens");
    const view = recapView(r);
    const ps = [...view.querySelectorAll("p")];
    expect(ps.at(-1)!.className).toBe("recap-time");
    expect(ps.at(-1)!.textContent).toBe("about 10 min");
    expect(ps.at(-2)!.textContent).toBe("Next: Step 2 \u00b7 Read chapter 1.3 below.");
    expect(ps.at(-3)!.textContent).toContain("6 steps to finish");
    // The rule sits between the session and what is next.
    expect(view.querySelector(".recap-rule")!.nextElementSibling!.className).toBe("recap-milestone");
  });
  it("says everything open is finished when Tonight has nothing", () => {
    const all = skillCatalog.activities.map((a) => a.id);
    const c = { ...ctx({ journal: { sessions: [last({ finished: ["rust-book"] })] } }), view: progressView({ completed: all }, 1000) };
    const r = recapOf(c);
    expect(r.next).toBeNull();
    expect(r.milestone).toBeNull();
    const view = recapView(r, { offer: () => {} });
    expect(view.querySelector(".recap-milestone")!.textContent).toBe(NOTHING_OPEN);
    // Nothing to be reminded of.
    expect(view.querySelector(".recap-offer")).toBeNull();
  });
  it("has the one-time evening offer only when asked for", () => {
    const r = recapOf(ctx({ journal: { sessions: [last({ steps: { "rust-book": 1 } })] }, done: [1] }));
    expect(recapView(r).querySelector(".recap-offer")).toBeNull();
    const offer = vi.fn();
    const view = recapView(r, { offer });
    expect(view.querySelector(".recap-offer")!.textContent).toBe("Remind me at a set time");
    view.querySelector<HTMLButtonElement>(".recap-offer button")!.click();
    expect(offer).toHaveBeenCalledOnce();
  });
  it("has a one-line Home form", () => {
    const built = { key: "rust-book#2", kind: "program" as const, title: "Square numbers", activity: "rust-book", created: at(4), updated: at(4), backfilled: false, hidden: false, output: null, code: null, files: [], excerpt: null, photo: null, link: null, note: null };
    const r = recapOf(ctx({ journal: { sessions: [last({ active_min: 42, steps: { "rust-book": 3 }, pages: ["a"], built: ["rust-book#2"] })], built: [built] }, done: [1, 2] }));
    expect(recapLine(r)).toBe("Last session \u00b7 yesterday \u00b7 Built: Square numbers \u00b7 42 min \u00b7 3 steps");
    expect(recapView(r, { compact: true }).textContent).toBe(recapLine(r));
    // A win that is a number does not repeat it.
    const steps = recapOf(ctx({ journal: { sessions: [last({ active_min: 20, steps: { "rust-book": 1 }, pages: ["a"] })] }, done: [1, 2, 3] }));
    expect(recapLine(steps)).toBe("Last session \u00b7 yesterday \u00b7 1 step done \u00b7 20 min \u00b7 1 page");
  });
  it('never shows "+N"', () => {
    const sessions = [session({ start: at(2), end: at(2, 21), pages: ["a"] }), last({ active_min: 42, steps: { "rust-book": 3 }, pages: ["b", "c"], checks: 2 })];
    for (const done of [[1, 2, 3], [1, 2, 3, 4, 5]]) {
      const r = recapOf(ctx({ journal: { sessions }, done }));
      for (const t of [recapLine(r), ...texts(recapView(r, { offer: () => {} }))]) expect(t).not.toMatch(/\+\d/);
    }
  });
});

describe("which recap Home shows", () => {
  const work = (start: number, end: number) => session({ start, end, steps: { "rust-book": 1 } });
  it("is the newest working session once it is over, unseen and under 7 days old", () => {
    const old = work(at(1), at(1, 21));
    const newest = work(at(4), at(4, 21));
    const idle = session({ start: at(5, 9), end: at(5, 9), active_min: 2 });
    expect(unseenRecap(journalOf({ sessions: [old, newest, idle] }), NOW)).toBe(newest);
    expect(unseenRecap(journalOf({ sessions: [old, newest], seen: { recap_session: newest.start, months: [], pause_answered: null, evening_offer: false } }), NOW)).toBeNull();
    // Still going: ended under 30 minutes ago.
    expect(unseenRecap(journalOf({ sessions: [work(NOW - 3_600_000, NOW - 600_000)] }), NOW)).toBeNull();
    // A week old.
    expect(unseenRecap(journalOf({ sessions: [work(NOW - 8 * 86_400_000, NOW - 7 * 86_400_000)] }), NOW)).toBeNull();
    expect(unseenRecap(journalOf(), NOW)).toBeNull();
  });
});
