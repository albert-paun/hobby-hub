import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const invoke = vi.hoisted(() => vi.fn());
const handlers = vi.hoisted(() => new Map<string, () => void>());
vi.mock("@tauri-apps/api/core", () => ({ invoke, Channel: class {} }));
vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async (name: string, cb: () => void) => {
    handlers.set(name, cb);
    return () => {};
  }),
}));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn(() => Promise.resolve()) }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn(() => Promise.resolve(null)) }));
import { MOTIVATION_DEFAULTS, type Journal, type Learning, type Settings } from "../api";
import { resetJournalForTests } from "../journal";
import { resetLearningForTests } from "../learning";
import { startQuitHandler } from "../main";
import { takeSettingFocus } from "../motivation/links";
import { setPendingSave } from "../pendingSaves";
import { setOverlayHandler, setStepHandler } from "../workbench/lifecycle";
import { courseIndex, journalOf, progressView, session, skillCatalog } from "./fixtures";
const MIN = 60_000;
let start: number;
let journal: Journal;
let journalFails: boolean;
let settings: Settings;
let learningData: Learning;
let app: HTMLElement;
/** notify_schedule resolves only when this does (null: at once). */
let scheduleGate: Promise<void> | null;
const flush = async () => {
  for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0));
};
const calls = (cmd: string) => invoke.mock.calls.filter((c) => c[0] === cmd);
const order = () => invoke.mock.calls.map((c) => (c[0] === "journal_seen" ? `seen:${(c[1] as { kind: string }).kind}` : c[0])).filter((c) => /^(quit_|seen:)/.test(c));
async function quitRequest() {
  handlers.get("app-quit-requested")!();
  await flush();
}
beforeEach(() => {
  start = Date.now() - 40 * MIN;
  journal = journalOf({
    sessions: [session({ start, end: Date.now() - 5 * MIN, active_min: 30, active_by: { "rust-book": 30 }, steps: { "rust-book": 2 }, checks: 1 })],
  });
  journalFails = false;
  scheduleGate = null;
  settings = {
    version: 1,
    onboarded: true,
    profile: { skills: [], beginner_at: "", reading_interests: "", books_enjoyed: [], books_read: [], languages: [], writing_topics: [] },
    claude: { mode: "claude_code", program: null },
    local: { notices: [], browser_only_hosts: [], understand_mcp_tools: [], sign_in_hint: "" },
    motivation: { ...MOTIVATION_DEFAULTS },
  };
  learningData = {
    version: 1,
    pages: {},
    activities: { "rust-book": { current_step: 3, done_steps: [1, 2], visited_steps: [1, 2, 3], last_url: null, updated: Date.now() - 5 * MIN } },
  };
  resetJournalForTests();
  resetLearningForTests();
  handlers.clear();
  invoke.mockReset();
  invoke.mockImplementation(async (cmd: string, args?: Record<string, unknown>) => {
    switch (cmd) {
      case "journal_get":
        if (journalFails) throw new Error("journal.json could not be read");
        return structuredClone(journal);
      case "journal_seen":
        return structuredClone(journal);
      case "get_catalog":
        return skillCatalog;
      case "get_progress":
        return progressView({ completed: [], setup_done: { "rust-book": "/home/me/HobbyHub/activities/rust-book" } }, 0);
      case "get_settings":
        return settings;
      case "content_index":
        return courseIndex;
      case "learning_get":
        return structuredClone(learningData);
      case "learning_set_activity":
        return { ...learningData.activities["rust-book"], ...(args?.patch as object) };
      case "notify_schedule":
        return scheduleGate ?? undefined;
      case "quit_ready":
      case "quit_cancel":
        return undefined;
      default:
        throw new Error(`unexpected command ${cmd}`);
    }
  });
  document.body.replaceChildren();
  app = document.createElement("div");
  document.body.append(app);
  window.history.replaceState(null, "", "#/writing");
  startQuitHandler(app);
});
afterEach(() => {
  setPendingSave("test", null);
  setOverlayHandler(null);
  setStepHandler(null);
});
describe("the quit flow", () => {
  it("a failed save keeps the old notice, and no sheet", async () => {
    setPendingSave("test", async () => [{ path: "src/main.rs", reason: "disk full" }]);
    await quitRequest();
    expect(app.querySelector(".quit-notice-text")?.textContent).toBe("Couldn't save main.rs: disk full");
    expect(app.querySelector(".pause-sheet")).toBeNull();
    expect(order()).toEqual(["quit_cancel"]);
  });
  it("quits at once without a working session, or when the journal cannot be read", async () => {
    journal = journalOf({ sessions: [session({ start, end: Date.now() - 2 * MIN, active_min: 3 })] });
    await quitRequest();
    expect(app.querySelector(".pause-sheet")).toBeNull();
    expect(order()).toEqual(["quit_ready"]);
    invoke.mockClear();
    journalFails = true;
    await quitRequest();
    expect(order()).toEqual(["quit_ready"]);
  });
  it("in a working session it cancels the quit and shows the sheet, hiding the docs web view", async () => {
    const overlay: boolean[] = [];
    setOverlayHandler((open) => overlay.push(open));
    await quitRequest();
    expect(app.querySelector(".pause-sheet")).not.toBeNull();
    // The one-time evening offer is shown, so it is marked seen.
    expect(order()).toEqual(["quit_cancel", "seen:evening_offer"]);
    expect(overlay).toEqual([true]);
    app.querySelector<HTMLElement>(".pause-keep")!.click();
    await flush();
    expect(overlay).toEqual([true, false]);
  });
  for (const hash of ["#/writing", "#/reading", "#/settings", "#/workbench/rust-book"]) {
    it(`Keep going on ${hash} keeps the route`, async () => {
      window.history.replaceState(null, "", hash);
      await quitRequest();
      app.querySelector<HTMLElement>(".pause-keep")!.click();
      await flush();
      expect(window.location.hash).toBe(hash);
      expect(app.querySelector(".pause-sheet")).toBeNull();
      expect(calls("journal_seen").map((c) => c[1])).toEqual([{ kind: "evening_offer", key: "" }, { kind: "pause", key: `${start}:2` }]);
      expect(calls("quit_ready")).toHaveLength(0);
    });
  }
  for (const hash of ["#/home", "#/progress"]) {
    it(`Keep going on ${hash} opens Tonight's step`, async () => {
      window.history.replaceState(null, "", hash);
      await quitRequest();
      app.querySelector<HTMLElement>(".pause-keep")!.click();
      await flush();
      expect(window.location.hash).toBe("#/workbench/rust-book");
      expect(calls("learning_set_activity").map((c) => (c[1] as { patch: object }).patch)).toContainEqual({ current_step: 3 });
    });
  }
  it("the Next link opens that step from any screen", async () => {
    await quitRequest();
    app.querySelector<HTMLElement>(".recap-next .link-btn")!.click();
    await flush();
    expect(window.location.hash).toBe("#/workbench/rust-book");
    expect(calls("quit_ready")).toHaveLength(0);
  });
  it("the Next link in the open workbench of that activity goes to the step there", async () => {
    window.history.replaceState(null, "", "#/workbench/rust-book");
    const went: [string, number][] = [];
    setStepHandler((id, step) => {
      went.push([id, step]);
      return true;
    });
    await quitRequest();
    app.querySelector<HTMLElement>(".recap-next .link-btn")!.click();
    await flush();
    expect(went).toEqual([["rust-book", 3]]);
    expect(calls("learning_set_activity")).toHaveLength(0);
  });
  it("Pause and quit writes the answer and the recap as seen, then quits", async () => {
    await quitRequest();
    app.querySelector<HTMLElement>(".pause-quit")!.click();
    await flush();
    expect(order()).toEqual(["quit_cancel", "seen:evening_offer", "seen:pause", "seen:recap", "quit_ready"]);
    expect(calls("journal_seen").map((c) => c[1])).toContainEqual({ kind: "recap", key: String(start) });
  });
  it("a second quit request while the sheet is open quits", async () => {
    await quitRequest();
    await quitRequest();
    expect(app.querySelector(".pause-sheet")).toBeNull();
    expect(order().slice(-3)).toEqual(["seen:pause", "seen:recap", "quit_ready"]);
  });
  it("Remind me at a set time closes like Keep going and opens the evening setting", async () => {
    await quitRequest();
    app.querySelector<HTMLElement>(".recap-offer .link-btn")!.click();
    await flush();
    expect(app.querySelector(".pause-sheet")).toBeNull();
    expect(window.location.hash).toBe("#/settings");
    expect(takeSettingFocus()).toBe("evening");
    expect(calls("journal_seen").map((c) => (c[1] as { kind: string }).kind)).toEqual(["evening_offer", "pause"]);
    expect(calls("quit_ready")).toHaveLength(0);
  });
  it("the offer is not shown when the evening prompt is on or the offer was seen", async () => {
    settings = { ...settings, motivation: { ...MOTIVATION_DEFAULTS, evening: true } };
    await quitRequest();
    expect(app.querySelector(".recap-offer")).toBeNull();
    app.querySelector<HTMLElement>(".pause-keep")!.click();
    settings = { ...settings, motivation: { ...MOTIVATION_DEFAULTS } };
    journal = { ...journal, seen: { ...journal.seen, evening_offer: true } };
    // Another step since the answer asks again.
    journal.sessions[0].steps = { "rust-book": 3 };
    await quitRequest();
    expect(app.querySelector(".pause-sheet")).not.toBeNull();
    expect(app.querySelector(".recap-offer")).toBeNull();
  });
  it("quit_ready waits until notify_schedule resolved, without the sheet", async () => {
    let release!: () => void;
    scheduleGate = new Promise((r) => (release = r));
    settings = { ...settings, motivation: { ...MOTIVATION_DEFAULTS, pause_prompt: false, badge_closed: true } };
    // No evening yet today.
    journal = journalOf();
    await quitRequest();
    expect(calls("notify_schedule")).toHaveLength(1);
    // The plan made at quit carries hh.badge.now: a step waits and today is not an evening yet.
    expect((calls("notify_schedule")[0][1] as { plan: { badge: { now: boolean } } }).plan.badge.now).toBe(true);
    expect(calls("quit_ready")).toHaveLength(0);
    release();
    await flush();
    expect(calls("quit_ready")).toHaveLength(1);
    const names = invoke.mock.calls.map((c) => c[0]);
    expect(names.lastIndexOf("notify_schedule")).toBeLessThan(names.indexOf("quit_ready"));
  });
  it("Pause and quit also waits for notify_schedule before quit_ready", async () => {
    let release!: () => void;
    scheduleGate = new Promise((r) => (release = r));
    await quitRequest();
    app.querySelector<HTMLElement>(".pause-quit")!.click();
    await flush();
    expect(calls("notify_schedule")).toHaveLength(1);
    expect(calls("quit_ready")).toHaveLength(0);
    release();
    await flush();
    expect(calls("quit_ready")).toHaveLength(1);
  });
  it("a failing schedule never blocks quitting", async () => {
    scheduleGate = Promise.reject(new Error("timed out"));
    scheduleGate.catch(() => {});
    settings = { ...settings, motivation: { ...MOTIVATION_DEFAULTS, pause_prompt: false } };
    await quitRequest();
    expect(order()).toEqual(["quit_ready"]);
  });
  it("with the switch off, quitting needs no answer", async () => {
    settings = { ...settings, motivation: { ...MOTIVATION_DEFAULTS, pause_prompt: false } };
    await quitRequest();
    expect(app.querySelector(".pause-sheet")).toBeNull();
    expect(order()).toEqual(["quit_ready"]);
  });
});
