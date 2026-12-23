import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Activity, GuideStep, Learning } from "../api";
import { catalog, courseIndex } from "./fixtures";
const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({
  invoke,
  Channel: class<T> {
    onmessage: (msg: T) => void = () => {};
  },
}));
import { savePending } from "../pendingSaves";
import {
  capturePosition,
  courseProgress,
  learning,
  legacyFromStorage,
  mergeActivityPatch,
  NOT_WRITABLE,
  PAGE_DEBOUNCE_MS,
  rangeResume,
  readingScope,
  resetLearningForTests,
  restoreTop,
  stepPages,
  type PageGeometry,
} from "../learning";

const BOOK = "https://doc.rust-lang.org/book/";
const HELLO = `${BOOK}ch01-03-hello-cargo.html`;
const VARS = `${BOOK}ch03-01-variables-and-mutability.html`;
const HELLO_KEY = "rust-book/ch01-03-hello-cargo";
const VARS_KEY = "rust-book/ch03-01-variables-and-mutability";
const rustBook = catalog.activities.find((a) => a.id === "rust-book")!;
const step = (read: string | null, read_to: string | null = null): GuideStep => ({ text: "x", command: null, new_terminal: false, read, read_to });
const withSteps = (steps: GuideStep[], extra: Partial<Activity> = {}): Activity => ({ ...rustBook, steps, ...extra });
const empty = (): Learning => ({ version: 1, pages: {}, activities: {} });
const page = (pos: number, max = pos, anchor: string | null = null) => ({ pos, anchor, anchor_offset: 0, max, read: max >= 0.95 });
const calls = (cmd: string) => invoke.mock.calls.filter((c) => c[0] === cmd);
let messages: string[];

/** A backend that answers learning_get with `stored` and echoes sets back. */
function backend(stored: Learning = empty()) {
  invoke.mockReset();
  invoke.mockImplementation(async (cmd: string, args?: Record<string, unknown>) => {
    switch (cmd) {
      case "learning_get":
      case "learning_import":
        return structuredClone(stored);
      case "learning_set_page":
        return { ...(args!.patch as object), updated: 1 };
      case "learning_set_activity":
        return { current_step: 0, done_steps: [], visited_steps: [], last_url: null, updated: 1 };
      default:
        throw new Error(`unexpected command ${cmd}`);
    }
  });
}

beforeEach(() => {
  localStorage.clear();
  resetLearningForTests();
  messages = [];
  backend();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("reading scope and ranges", () => {
  it("uses the activity's reading ranges in their order", () => {
    const a = withSteps([step(VARS)], { reading: [{ source: "rust-book", from: "title-page", to: "ch01-03-hello-cargo" }] });
    expect(readingScope(a, courseIndex)).toEqual(["rust-book/title-page", HELLO_KEY]);
  });
  it("otherwise derives it from the steps' bundled reads, in contents order, without links", () => {
    const a = withSteps([step(`${VARS}#shadowing`), step("https://example.com/"), step(HELLO), step(null), step(HELLO)]);
    expect(a.links.map((l) => l.url)).toContain(BOOK);
    expect(readingScope(a, courseIndex)).toEqual([HELLO_KEY, VARS_KEY]);
    expect(readingScope(withSteps([step(HELLO, "ch03-01-variables-and-mutability")]), courseIndex)).toEqual([HELLO_KEY, VARS_KEY]);
    expect(readingScope(withSteps([step(null)]), courseIndex)).toEqual([]);
  });
  it("stepPages spans read to read_to", () => {
    expect(stepPages(step(`${BOOK}#x`, "ch03-01-variables-and-mutability"), courseIndex)).toEqual(["rust-book/title-page", HELLO_KEY, VARS_KEY]);
    expect(stepPages(step(HELLO), courseIndex)).toEqual([HELLO_KEY]);
    // A read_to before read, or unknown, is just read's page.
    expect(stepPages(step(VARS, "title-page"), courseIndex)).toEqual([VARS_KEY]);
    expect(stepPages(step("https://example.com/"), courseIndex)).toEqual([]);
    expect(stepPages(step(null), courseIndex)).toEqual([]);
  });
  it("rangeResume: the last page in the range, else the first unread, else read", () => {
    const s = step(`${BOOK}`, "ch03-01-variables-and-mutability");
    const l = empty();
    expect(rangeResume(s, undefined, l, courseIndex)).toBe(BOOK);
    l.pages["rust-book/title-page"] = { ...page(1), updated: 1 };
    expect(rangeResume(s, undefined, l, courseIndex)).toBe(HELLO);
    const state = { current_step: 5, done_steps: [], visited_steps: [], last_url: `${VARS}#shadowing`, updated: 1 };
    expect(rangeResume(s, state, l, courseIndex)).toBe(`${VARS}#shadowing`);
    // A last page outside the range does not count.
    expect(rangeResume(s, { ...state, last_url: "https://example.com/" }, l, courseIndex)).toBe(HELLO);
    l.pages[HELLO_KEY] = { ...page(1), updated: 1 };
    l.pages[VARS_KEY] = { ...page(1), updated: 1 };
    expect(rangeResume(s, undefined, l, courseIndex)).toBe(BOOK);
    expect(rangeResume(step(`${VARS}#shadowing`), undefined, l, courseIndex)).toBe(`${VARS}#shadowing`);
    expect(rangeResume(step("https://example.com/"), undefined, l, courseIndex)).toBeNull();
  });
});

describe("course progress", () => {
  const five = withSteps([step(HELLO), step(VARS), step(null), step(null), step(null)]);
  it("counts steps in range and pages read in scope", () => {
    const l = empty();
    expect(courseProgress(five, l, courseIndex)).toEqual({ stepsDone: 0, stepsTotal: 5, pagesRead: 0, pagesTotal: 2, currentStep: 1 });
    l.activities["rust-book"] = { current_step: 9, done_steps: [1, 2, 9], visited_steps: [], last_url: null, updated: 1 };
    l.pages[HELLO_KEY] = { ...page(1), updated: 1 };
    l.pages["rust-book/title-page"] = { ...page(1), updated: 1 };
    // Step 9 does not exist any more: ignored, and the current step falls back to the first not done.
    expect(courseProgress(five, l, courseIndex)).toEqual({ stepsDone: 2, stepsTotal: 5, pagesRead: 1, pagesTotal: 2, currentStep: 3 });
    l.activities["rust-book"].current_step = 4;
    expect(courseProgress(five, l, courseIndex).currentStep).toBe(4);
    l.activities["rust-book"] = { current_step: 0, done_steps: [1, 2, 3, 4, 5], visited_steps: [], last_url: null, updated: 1 };
    expect(courseProgress(five, l, courseIndex)).toMatchObject({ stepsDone: 5, currentStep: 5 });
  });
});

describe("position maths", () => {
  const g = (scrollTop: number, headings = [{ id: "intro", top: 0 }, { id: "shadowing", top: 1000 }]): PageGeometry => ({
    scrollTop,
    scrollHeight: 2000,
    clientHeight: 500,
    headings,
  });
  it("captures the heading above the top and how far through its section", () => {
    expect(capturePosition(g(1250))).toEqual({ pos: 1250 / 1500, anchor: "shadowing", anchor_offset: 0.25, max: 1250 / 1500, read: false });
    expect(capturePosition(g(500))).toMatchObject({ anchor: "intro", anchor_offset: 0.5 });
    expect(capturePosition(g(1500))).toMatchObject({ pos: 1, read: true });
    // Nothing above the top: no anchor.
    expect(capturePosition(g(10, [{ id: "late", top: 400 }]))).toMatchObject({ anchor: null, anchor_offset: 0 });
  });
  it("a page that fits is fully read", () => {
    expect(capturePosition({ scrollTop: 0, scrollHeight: 500, clientHeight: 500, headings: [] })).toEqual({ pos: 1, anchor: null, anchor_offset: 0, max: 1, read: true });
  });
  it("omits an anchor the backend would refuse, and relies on pos", () => {
    for (const id of ["", "a".repeat(201), "a b", "x#y", "<h>"]) {
      expect(capturePosition(g(1250, [{ id: "intro", top: 0 }, { id, top: 1000 }])), JSON.stringify(id)).toEqual({
        pos: 1250 / 1500,
        anchor: null,
        anchor_offset: 0,
        max: 1250 / 1500,
        read: false,
      });
    }
    expect(capturePosition(g(1250, [{ id: "\u00e9t\u00e9_2-x", top: 1000 }])).anchor).toBe("\u00e9t\u00e9_2-x");
    expect(capturePosition(g(1250, [{ id: "a".repeat(200), top: 1000 }])).anchor).toHaveLength(200);
  });
  it("restores to the heading when it is there, else to the fraction", () => {
    expect(restoreTop(g(0), { pos: 0.1, anchor: "shadowing", anchor_offset: 0.25 })).toBe(1250);
    // The column got narrower: the section moved and grew.
    expect(restoreTop({ ...g(0, [{ id: "shadowing", top: 1600 }]), scrollHeight: 3000 }, { pos: 0.1, anchor: "shadowing", anchor_offset: 0.25 })).toBe(1950);
    expect(restoreTop(g(0), { pos: 0.5, anchor: "gone", anchor_offset: 0.9 })).toBe(750);
    expect(restoreTop(g(0), { pos: 0.5, anchor: null, anchor_offset: 0 })).toBe(750);
    expect(restoreTop(g(0), { pos: 2, anchor: null, anchor_offset: 0 })).toBe(1500);
  });
});

describe("the client", () => {
  it("imports the old localStorage keys once, and leaves them", async () => {
    localStorage.setItem("hh.checks.rust-guessing-game", "[1,3]");
    localStorage.setItem("hh.checks.bad", "not json");
    localStorage.setItem("hh.course.rust-guessing-game", HELLO);
    localStorage.setItem("hh.course.bandit", "");
    localStorage.setItem("hh.other", "x");
    expect(legacyFromStorage()).toEqual({ checks: { "rust-guessing-game": [1, 3] }, course: { "rust-guessing-game": HELLO, bandit: "" } });
    await learning.load();
    expect(calls("learning_import").map((c) => c[1])).toEqual([{ legacy: legacyFromStorage() }]);
    expect(localStorage.getItem("hh.learning.imported")).toBe("1");
    expect(localStorage.getItem("hh.checks.rust-guessing-game")).toBe("[1,3]");
    resetLearningForTests();
    await learning.load();
    expect(calls("learning_import")).toHaveLength(1);
  });
  it("a failed import is tried again next start", async () => {
    const base = invoke.getMockImplementation()!;
    const stored = empty();
    stored.pages[HELLO_KEY] = { ...page(0.4), updated: 1 };
    invoke.mockImplementation(async (cmd: string, args?: Record<string, unknown>) => {
      if (cmd === "learning_import") throw "no";
      if (cmd === "learning_get") return structuredClone(stored);
      return base(cmd, args);
    });
    expect((await learning.load()).pages[HELLO_KEY].pos).toBe(0.4);
    expect(localStorage.getItem("hh.learning.imported")).toBeNull();
  });
  it("loads once and merges pending patches for a key before sending", async () => {
    await learning.load();
    await learning.load();
    expect(calls("learning_get")).toHaveLength(1);
    vi.useFakeTimers();
    learning.setPage(HELLO_KEY, page(0.9));
    learning.setPage(HELLO_KEY, { ...page(0.2), anchor: "shadowing" });
    // Applied here at once.
    expect(learning.page(HELLO_KEY)).toMatchObject({ pos: 0.2, max: 0.9, anchor: "shadowing" });
    await vi.advanceTimersByTimeAsync(PAGE_DEBOUNCE_MS - 1);
    expect(calls("learning_set_page")).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(calls("learning_set_page").map((c) => c[1])).toEqual([
      { key: HELLO_KEY, patch: { pos: 0.2, anchor: "shadowing", anchor_offset: 0, max: 0.9, read: false } },
    ]);
  });
  it("merges activity patches by the same rules as Rust", () => {
    expect(mergeActivityPatch({ done_add: [1, 2], visited_add: [1] }, { done_remove: [2], visited_add: [3], last_url: HELLO })).toEqual({
      current_step: null,
      done_add: [1],
      done_remove: [2],
      visited_add: [1, 3],
      last_url: HELLO,
    });
    expect(mergeActivityPatch({ done_remove: [4], current_step: 2 }, { done_add: [4] })).toEqual({
      current_step: 2,
      done_add: [4],
      done_remove: [],
      visited_add: [],
      last_url: null,
    });
    learning.setActivity("rust-book", { done_add: [1, 2] });
    learning.setActivity("rust-book", { done_remove: [2], current_step: 3 });
    expect(learning.activity("rust-book")).toMatchObject({ done_steps: [1], current_step: 3 });
  });
  it("merges the editor position, newer wins and absent keeps it", () => {
    const at = (line: number) => ({ path: "src/main.rs", line, col: 1 });
    expect(mergeActivityPatch({ editor: at(3) }, { editor: at(9) }).editor).toEqual(at(9));
    expect(mergeActivityPatch({ editor: at(3) }, { current_step: 2 }).editor).toEqual(at(3));
    expect(mergeActivityPatch({ done_add: [1] }, { current_step: 2 })).not.toHaveProperty("editor");
    learning.setActivity("rust-guessing-game", { editor: at(4) });
    learning.setActivity("rust-guessing-game", { current_step: 2 });
    expect(learning.activity("rust-guessing-game")?.editor).toEqual(at(4));
    learning.setActivity("rust-guessing-game", { editor: { path: "src/lib.rs", line: 7, col: 2 } });
    expect(learning.activity("rust-guessing-game")?.editor).toEqual({ path: "src/lib.rs", line: 7, col: 2 });
  });
  it("a validation error drops only that patch, says so once, and later patches still send", async () => {
    await learning.load();
    learning.setMessageHandler((t) => messages.push(t));
    const base = invoke.getMockImplementation()!;
    let refuse = true;
    invoke.mockImplementation(async (cmd: string, args?: Record<string, unknown>) => {
      if (cmd === "learning_set_page" && refuse) throw "anchor must be up to 200 letters, digits, _ or -";
      return base(cmd, args);
    });
    learning.setPage(HELLO_KEY, page(0.9));
    expect(await learning.flush()).toEqual([]);
    expect(messages).toEqual(["Reading position not saved: anchor must be up to 200 letters, digits, _ or -"]);
    learning.setPage(VARS_KEY, page(0.1));
    await learning.flush();
    expect(messages).toHaveLength(1);
    refuse = false;
    learning.setPage(HELLO_KEY, page(0.3));
    await learning.flush();
    // The dropped 0.9 is not merged into the next send.
    expect(calls("learning_set_page").at(-1)![1]).toEqual({ key: HELLO_KEY, patch: page(0.3) });
  });
  it("not writable keeps the patch for the next change, without blocking quit", async () => {
    await learning.load();
    learning.setMessageHandler((t) => messages.push(t));
    const base = invoke.getMockImplementation()!;
    let refuse = true;
    invoke.mockImplementation(async (cmd: string, args?: Record<string, unknown>) => {
      if (cmd === "learning_set_page" && refuse) throw NOT_WRITABLE;
      return base(cmd, args);
    });
    learning.setPage(HELLO_KEY, page(0.9));
    expect(await learning.flush()).toEqual([]);
    expect(messages).toEqual([`Reading position not saved: ${NOT_WRITABLE}`]);
    refuse = false;
    learning.setPage(HELLO_KEY, page(0.3));
    await learning.flush();
    expect(calls("learning_set_page").at(-1)![1]).toEqual({ key: HELLO_KEY, patch: { ...page(0.3), max: 0.9 } });
  });
  it("an IPC failure keeps the patch and is reported to quit", async () => {
    await learning.load();
    const base = invoke.getMockImplementation()!;
    let down = true;
    invoke.mockImplementation(async (cmd: string, args?: Record<string, unknown>) => {
      if (cmd === "learning_set_activity" && down) throw new Error("ipc down");
      return base(cmd, args);
    });
    learning.setActivity("rust-book", { done_add: [1] });
    expect(await savePending()).toEqual([{ path: "learning.json", reason: "ipc down" }]);
    down = false;
    learning.setActivity("rust-book", { visited_add: [2] });
    expect(await learning.flush()).toEqual([]);
    expect(calls("learning_set_activity").at(-1)![1]).toEqual({
      id: "rust-book",
      patch: { current_step: null, done_add: [1], done_remove: [], visited_add: [2], last_url: null },
    });
  });
  it("runs from memory and writes nothing when learning_get fails", async () => {
    invoke.mockImplementation(async () => {
      throw new Error("ipc down");
    });
    expect(await learning.load()).toEqual(empty());
    learning.setPage(HELLO_KEY, page(0.5));
    expect(learning.page(HELLO_KEY)?.pos).toBe(0.5);
    expect(await learning.flush()).toEqual([]);
    expect(calls("learning_set_page")).toHaveLength(0);
  });
});
