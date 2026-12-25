import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke, Channel: class {} }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn(() => Promise.resolve()) }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn(() => Promise.resolve(null)) }));
import { MOTIVATION_DEFAULTS, type Journal, type Learning } from "../api";
import { normaliseJournal } from "../journal";
import { answered, openSession, pauseKey, shouldAskToPause, showPauseSheet, type PauseCtx } from "../motivation/pauseSheet";
import { buildRecapFor, recapView } from "../motivation/recap";
import { afterChapter3, courseCatalog, courseIndex, journalOf, progressView, session, skillCatalog } from "./fixtures";
const NOW = Date.UTC(2026, 2, 3, 19, 30);
const MIN = 60_000;
const START = NOW - 40 * MIN;
const learningOf = (): Learning => ({
  version: 1,
  pages: {},
  activities: { "rust-book": { current_step: 3, done_steps: [1, 2], visited_steps: [1, 2, 3], last_url: null, updated: NOW - 5 * MIN } },
});
const setUp = progressView({ completed: [], setup_done: { "rust-book": "/home/me/HobbyHub/activities/rust-book" } }, 0);
const working = (more = {}) => session({ start: START, end: NOW - 5 * MIN, active_min: 30, active_by: { "rust-book": 30 }, steps: { "rust-book": 2 }, checks: 1, ...more });
function ctxOf(over: Partial<PauseCtx> = {}, j: Journal = journalOf({ sessions: [working()] })): PauseCtx {
  return {
    motivation: { ...MOTIVATION_DEFAULTS },
    saved: true,
    journal: j,
    catalog: skillCatalog,
    view: setUp,
    learning: learningOf(),
    index: courseIndex,
    now: NOW,
    ...over,
  };
}
beforeEach(() => {
  invoke.mockReset();
  invoke.mockImplementation(async (cmd: string) => {
    if (cmd === "journal_seen") return journalOf();
    return undefined;
  });
  document.body.replaceChildren();
  window.history.replaceState(null, "", "#/writing");
});
afterEach(() => document.body.replaceChildren());
describe("when the sheet appears", () => {
  it("still asks right after a chapter is finished, and its Next line names the next chapter", () => {
    const l: Learning = { version: 1, pages: {}, activities: { ch3: { current_step: 4, done_steps: [1, 2, 3, 4], visited_steps: [1, 2, 3, 4], last_url: null, updated: NOW - 5 * MIN } } };
    const j = journalOf({ sessions: [working({ active_by: { ch3: 30 }, steps: { ch3: 2 }, finished: ["ch3"] })] });
    const ctx = ctxOf({ catalog: courseCatalog, view: afterChapter3(), learning: l }, j);
    // Chapter 4 is not set up yet: the pick is the next part, not a new activity.
    expect(shouldAskToPause(ctx)).toBe(true);
    const recap = recapView(buildRecapFor(j.sessions[0], ctx));
    expect(recap.querySelector(".recap-next")?.textContent).toBe("Next: start chapter 4 of The Rust Book \u00b7 Read the page.");
  });
  it("appears when all five conditions hold", () => {
    expect(shouldAskToPause(ctxOf())).toBe(true);
  });
  it("each condition failing alone skips it", () => {
    // 1. Ask before pausing a session is off.
    expect(shouldAskToPause(ctxOf({ motivation: { ...MOTIVATION_DEFAULTS, pause_prompt: false } }))).toBe(false);
    // 2. A save failed (the old notice is shown instead).
    expect(shouldAskToPause(ctxOf({ saved: false }))).toBe(false);
    // 3. Not a working session: a quick look of a few minutes.
    expect(shouldAskToPause(ctxOf({}, journalOf({ sessions: [working({ steps: {}, checks: 0, active_min: 4 })] })))).toBe(false);
    // 3. The session is over: its last event was more than 30 minutes ago.
    expect(shouldAskToPause(ctxOf({}, journalOf({ sessions: [working({ end: NOW - 31 * MIN })] })))).toBe(false);
    // 4. Nothing set up and unfinished to resume.
    expect(shouldAskToPause(ctxOf({ view: progressView({ completed: [], setup_done: {} }, 0) }))).toBe(false);
    // 5. Answered in this session.
    expect(shouldAskToPause(ctxOf({}, journalOf({ sessions: [working()], seen: { recap_session: null, months: [], pause_answered: `${START}:2`, evening_offer: false } })))).toBe(false);
  });
  it("one answer covers the session; another step asks again", () => {
    const seen = { recap_session: null, months: [], pause_answered: `${START}:2`, evening_offer: false };
    expect(shouldAskToPause(ctxOf({}, journalOf({ sessions: [working()], seen })))).toBe(false);
    expect(shouldAskToPause(ctxOf({}, journalOf({ sessions: [working({ steps: { "rust-book": 3 } })], seen })))).toBe(true);
    // An answer from an earlier session does not cover this one.
    expect(shouldAskToPause(ctxOf({}, journalOf({ sessions: [working()], seen: { ...seen, pause_answered: `${START - 1}:2` } })))).toBe(true);
  });
  it("after a relaunch within the session, the stored answer still covers it", () => {
    // The app quit after Keep going and came back within 30 minutes: the
    // same session (same start), read again from journal.json.
    const disk = JSON.parse(
      JSON.stringify(journalOf({ sessions: [working({ end: NOW - 2 * MIN })], seen: { recap_session: null, months: [], pause_answered: `${START}:2`, evening_offer: false } })),
    );
    const j = normaliseJournal(disk);
    expect(openSession(j, NOW)?.start).toBe(START);
    expect(answered(j, openSession(j, NOW)!)).toBe(true);
    expect(shouldAskToPause(ctxOf({}, j))).toBe(false);
  });
  it("the answer key is '<session start>:<steps in the session>'", () => {
    expect(pauseKey(working())).toBe(`${START}:2`);
    expect(pauseKey(working())).toMatch(/^\d{1,16}:\d{1,6}$/);
  });
});
describe("the sheet", () => {
  it("shows the win first, the numbers, the nearest milestone, the next step and its time; Keep going has the focus", () => {
    const app = document.createElement("div");
    document.body.append(app);
    showPauseSheet(app, ctxOf());
    const sheet = app.querySelector<HTMLElement>(".pause-sheet")!;
    expect(sheet.getAttribute("role")).toBe("alertdialog");
    expect(sheet.querySelector(".pause-title")?.textContent).toBe("Pause this session?");
    // Two Rust steps this session reached level 1: the win.
    expect(sheet.querySelector(".recap-win")?.textContent).toBe("Rust \u00b7 level 1");
    expect(sheet.querySelector(".recap-skill-name")?.textContent).toBe("Rust");
    expect(sheet.querySelector(".recap-numbers")?.textContent).toBe("30 min \u00b7 2 steps \u00b7 1 check passed");
    expect(sheet.querySelector(".recap-milestone")?.textContent).toMatch(/^\d+ steps? to /);
    expect(sheet.querySelector(".recap-next .link-btn")?.textContent).toBe("Next: Step 3 \u00b7 Second terminal.");
    expect(sheet.querySelector(".recap-time")?.textContent).toMatch(/^about \d+ min$/);
    expect([...sheet.querySelectorAll(".pause-actions button")].map((b) => b.textContent)).toEqual(["Pause and quit", "Keep going"]);
    expect(document.activeElement?.textContent).toBe("Keep going");
    expect(sheet.querySelectorAll(".btn-primary")).toHaveLength(1);
    // Never a list or count of what is left, and no guilt.
    expect(sheet.textContent).not.toMatch(/sure|lose|left to do|\+\d/i);
  });
  it("Esc means Keep going; Enter presses the focused button; Tab stays inside", () => {
    const app = document.createElement("div");
    document.body.append(app);
    const closed = vi.fn();
    showPauseSheet(app, ctxOf(), closed);
    const quit = app.querySelector<HTMLButtonElement>(".pause-quit")!;
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", shiftKey: true }));
    expect(document.activeElement).not.toBe(document.body);
    expect(app.querySelector(".pause-sheet")!.contains(document.activeElement)).toBe(true);
    quit.focus();
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    expect(app.querySelector(".pause-sheet")).toBeNull();
    expect(closed).toHaveBeenCalledTimes(1);
    expect(invoke.mock.calls.filter((c) => c[0] === "quit_ready")).toHaveLength(0);
    expect(invoke.mock.calls.filter((c) => c[0] === "journal_seen").map((c) => c[1])).toContainEqual({ kind: "pause", key: `${START}:2` });
    showPauseSheet(app, ctxOf());
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
    // Keep going had the focus.
    expect(app.querySelector(".pause-sheet")).toBeNull();
    expect(invoke.mock.calls.filter((c) => c[0] === "quit_ready")).toHaveLength(0);
  });
});
