import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke, Channel: class {} }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));
import { MOTIVATION_DEFAULTS, PROGRESS_EVENT, type Journal, type Learning, type Motivation } from "../api";
import { journal, resetJournalForTests } from "../journal";
import { resetLearningForTests } from "../learning";
import { dockBadge, startBadge, untilDayStart } from "../motivation/badge";
import { afterChapter3, courseCatalog, courseIndex, journalOf, progressView, session, skillCatalog } from "./fixtures";

const at = (day: number, hour: number, minute = 0) => new Date(2026, 2, day, hour, minute).getTime();
const HOUR = 3_600_000;
const learningOf = (): Learning => ({
  version: 1,
  pages: {},
  activities: { "rust-book": { current_step: 3, done_steps: [1, 2], visited_steps: [1, 2, 3], last_url: null, updated: 1 } },
});
const setUp = progressView({ completed: [], setup_done: { "rust-book": "/home/me/HobbyHub/activities/rust-book" } }, 0);
const worked = (day: number) => session({ start: at(day, 20), end: at(day, 20, 45), steps: { "rust-book": 1 } });
const ctxOf = (now: number, m: Partial<Motivation> = {}, j: Journal = journalOf()) => ({
  motivation: { ...MOTIVATION_DEFAULTS, ...m },
  catalog: skillCatalog,
  view: setUp,
  learning: learningOf(),
  journal: j,
  now,
});

describe("the badge rule", () => {
  it("shows while a set-up step waits and today is not an evening yet", () => {
    expect(dockBadge(ctxOf(at(16, 18)))).toBe(true);
  });
  it("goes once today counts as an evening, and comes back at 04:00", () => {
    const j = journalOf({ sessions: [worked(16)] });
    expect(dockBadge(ctxOf(at(16, 21), {}, j))).toBe(false);
    // 01:30 still belongs to Monday evening.
    expect(dockBadge(ctxOf(at(17, 1, 30), {}, j))).toBe(false);
    expect(dockBadge(ctxOf(at(17, 4), {}, j))).toBe(true);
  });
  it("still shows right after a chapter is finished, when the next one is not set up yet", () => {
    const l: Learning = { version: 1, pages: {}, activities: { ch3: { current_step: 4, done_steps: [1, 2, 3, 4], visited_steps: [], last_url: null, updated: 9 } } };
    expect(dockBadge({ ...ctxOf(at(16, 18)), catalog: courseCatalog, view: afterChapter3(), learning: l })).toBe(true);
  });
  it("is off with the switch off or nothing set up", () => {
    expect(dockBadge(ctxOf(at(16, 18), { dock_badge: false }))).toBe(false);
    expect(dockBadge({ ...ctxOf(at(16, 18)), view: progressView({ completed: [], setup_done: {} }, 0) })).toBe(false);
  });
  it("waits until the next local 04:00", () => {
    expect(untilDayStart(at(16, 23))).toBe(5 * HOUR);
    expect(untilDayStart(at(17, 3))).toBe(HOUR);
    expect(untilDayStart(at(17, 4))).toBe(24 * HOUR);
  });
});

describe("startBadge", () => {
  let j: Journal;
  let m: Motivation;
  let stop: () => void;
  const shown = () => invoke.mock.calls.filter((c) => c[0] === "dock_badge_set").map((c) => (c[1] as { show: boolean }).show);
  beforeEach(() => {
    vi.useFakeTimers({ now: at(16, 23), toFake: ["setTimeout", "clearTimeout", "Date"] });
    j = journalOf({ sessions: [worked(16)] });
    m = { ...MOTIVATION_DEFAULTS };
    resetJournalForTests();
    resetLearningForTests();
    invoke.mockReset();
    invoke.mockImplementation(async (cmd: string) => {
      switch (cmd) {
        case "get_catalog":
          return skillCatalog;
        case "get_progress":
          return setUp;
        case "get_settings":
          return { motivation: m };
        case "content_index":
          return courseIndex;
        case "learning_get":
        case "learning_import":
          return learningOf();
        case "journal_get":
          return structuredClone(j);
        default:
          return undefined;
      }
    });
  });
  afterEach(() => {
    stop?.();
    vi.useRealTimers();
  });
  it("sets the badge at start and again at 04:00", async () => {
    stop = startBadge();
    await vi.advanceTimersByTimeAsync(300);
    expect(shown()).toEqual([false]);
    await vi.advanceTimersByTimeAsync(5 * HOUR);
    expect(shown()).toEqual([false, true]);
  });
  it("re-evaluates after work and only calls macOS when the answer changed", async () => {
    j = journalOf();
    vi.setSystemTime(at(16, 18));
    stop = startBadge();
    await vi.advanceTimersByTimeAsync(300);
    expect(shown()).toEqual([true]);
    window.dispatchEvent(new CustomEvent(PROGRESS_EVENT, { detail: setUp }));
    await vi.advanceTimersByTimeAsync(300);
    expect(shown()).toEqual([true]);
    // A step tonight: the journal now has an evening.
    journal.set(journalOf({ sessions: [worked(16)] }));
    vi.setSystemTime(at(16, 21));
    await vi.advanceTimersByTimeAsync(300);
    expect(shown()).toEqual([true, false]);
  });
  it("clears it when the switch goes off", async () => {
    j = journalOf();
    vi.setSystemTime(at(16, 18));
    stop = startBadge();
    await vi.advanceTimersByTimeAsync(300);
    m = { ...MOTIVATION_DEFAULTS, dock_badge: false };
    window.dispatchEvent(new CustomEvent(PROGRESS_EVENT, { detail: setUp }));
    await vi.advanceTimersByTimeAsync(300);
    expect(shown()).toEqual([true, false]);
  });
});
