import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MOTIVATION_DEFAULTS, type Activity, type ActivityPatch, type Catalog, type CheckResult, type Journal, type Learning, type Motivation, type PagePatch, type ProgressView } from "../api";
import { eveningDate, weekKey } from "../motivation/calendar";
import { afterChapter3, catalog, courseCatalog, courseProgressView, journalOf, lessonActivities, lessonIndex, lessonPages, midCourse, progressView, session, skills } from "./fixtures";

const invoke = vi.hoisted(() => vi.fn());
const events = vi.hoisted(() => ({ webPane: null as null | ((e: { payload: unknown }) => void) }));
vi.mock("@tauri-apps/api/core", () => ({
  invoke,
  Channel: class<T> {
    onmessage: (msg: T) => void = () => {};
  },
}));
vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async (name: string, cb: (e: { payload: unknown }) => void) => {
    if (name === "web-pane") events.webPane = cb;
    return () => {};
  }),
}));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn(() => Promise.resolve()) }));

import { applyActivityPatch, applyPagePatch, courseProgress, learning, resetLearningForTests } from "../learning";
import { createCheckPanel, type CheckPanel } from "../workbench/checkPanel";
import {
  bodyFor,
  createLesson,
  isNarrow,
  lessonWidth,
  newlyUnlocked,
  sameUrl,
  stepActions,
  type Completion,
  type Lesson,
  type LessonMotivation,
  type ShownBody,
} from "../workbench/lesson";

const RB = "https://doc.rust-lang.org/book/";
const HELLO = `${RB}ch01-03-hello-cargo.html`;
const GUESS = `${RB}ch02-00-guessing-game-tutorial.html`;
const PROJECT1 = "https://www.nand2tetris.org/project01";
const SIMULATOR = "https://nand2tetris.github.io/web-ide/chip/";
const LGB = "https://learngitbranching.js.org/";

const activity = (id: string) => lessonActivities.find((a) => a.id === id)!;
const none: ShownBody = { body: "none", url: null, liveUrl: null, hiddenWeb: null };
const fresh = (): Learning => ({ version: 1, pages: {}, activities: {} });

let stored: Learning;
let host: HTMLElement;
let lesson: Lesson;
let checkPanel: CheckPanel | null;
let opts: {
  W: number;
  E: number;
  done: boolean;
  installed: boolean;
  show: boolean;
  blocked: string | null;
  runCheck: (args: Record<string, unknown>) => Promise<CheckResult>;
};
let runs: [string, boolean, boolean][];
let shows: number;
let marks: number;
/** What the workbench's Mark done hands the Lesson when it succeeds. */
let completion: Completion | null;
let messages: string[];
/** The order of anchor scrolls and visit records, for the visited rule. */
let order: string[];

const passed: CheckResult = { passed: true, items: [{ label: "Prints Hello", passed: true, expected: "", actual: "" }], hint: null, output: "", exit_code: 0, timed_out: false };
const failed: CheckResult = {
  passed: false,
  items: [{ label: "Prints exactly these lines", passed: false, expected: "1\n4", actual: "1\n2\n\nLine 2 is \"2\", expected \"4\"" }],
  hint: "Use a loop.",
  output: "1\n2",
  exit_code: 0,
  timed_out: false,
};

const flush = async () => {
  for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 0));
};
const calls = (cmd: string) => invoke.mock.calls.filter((c) => c[0] === cmd);
const q = <T extends HTMLElement = HTMLElement>(sel: string) => lesson.el.querySelector<T>(sel)!;
const qq = (sel: string) => [...lesson.el.querySelectorAll<HTMLElement>(sel)];
const texts = (sel: string) => qq(sel).map((e) => e.textContent);
const counts = () => ({ open: calls("web_pane_open").length, hide: calls("web_pane_hide").length, show: calls("web_pane_show").length });

beforeEach(() => {
  stored = fresh();
  localStorage.clear();
  resetLearningForTests();
  opts = { W: 1280, E: 0, done: false, installed: true, show: true, blocked: null, runCheck: async () => passed };
  runs = [];
  shows = 0;
  marks = 0;
  completion = null;
  messages = [];
  order = [];
  checkPanel = null;
  events.webPane = null;
  Element.prototype.scrollIntoView = vi.fn(function (this: Element) {
    order.push(`scroll:${this.id}`);
  });
  invoke.mockReset();
  invoke.mockImplementation(async (cmd: string, args?: Record<string, unknown>) => {
    switch (cmd) {
      case "learning_get":
      case "learning_import":
        return structuredClone(stored);
      case "learning_set_activity": {
        const id = String(args?.id);
        stored.activities[id] = applyActivityPatch(stored.activities[id], args?.patch as ActivityPatch, 1);
        return stored.activities[id];
      }
      case "learning_set_page": {
        const key = String(args?.key);
        stored.pages[key] = applyPagePatch(stored.pages[key], args?.patch as PagePatch, 1);
        return stored.pages[key];
      }
      case "content_page":
        return lessonPages[`${String(args?.source)}/${String(args?.page)}`];
      case "web_pane_open":
        return "pane";
      case "web_pane_show":
        return opts.show;
      case "run_check":
        return opts.runCheck(args!);
      case "web_pane_hide":
      case "web_pane_bounds":
      case "web_pane_close":
      case "web_pane_back":
      case "web_pane_reload":
      case "ai_cancel":
      case "open_link":
        return undefined;
      default:
        throw new Error(`unexpected command ${cmd}`);
    }
  });
});
afterEach(() => {
  checkPanel?.dispose();
  lesson?.dispose();
  host?.remove();
});

/** Opens the Lesson for a fixture activity, with learning data `state` stored first. */
interface MountMore {
  activity?: Activity;
  motivation?: LessonMotivation;
  catalog?: Catalog;
  view?: () => ProgressView;
}
async function mount(id: string, state?: Partial<Learning["activities"][string]>, more: MountMore = {}) {
  if (state) stored.activities[id] = { current_step: 0, done_steps: [], visited_steps: [], last_url: null, updated: 1, ...state };
  // Each mount loads learning.json again, as a new app start would.
  resetLearningForTests();
  await learning.load();
  const a = more.activity ?? activity(id);
  // Records visits as the Lesson sends them, to check their order against anchor scrolls.
  const recording = {
    get: () => learning.get(),
    activity: (x: string) => learning.activity(x),
    setActivity(x: string, patch: ActivityPatch) {
      for (const n of patch.visited_add ?? []) order.push(`visited:${n}`);
      learning.setActivity(x, patch);
    },
  };
  lesson = createLesson({
    activity: a,
    index: lessonIndex,
    run: (c, n, e) => runs.push([c, n, e]),
    flush: async () => opts.blocked,
    showCheck: () => (shows += 1),
    isDone: () => opts.done,
    markDone: async () => {
      opts.done = true;
      marks += 1;
      if (completion) lesson.showCompletion(completion);
    },
    setMessage: (t) => messages.push(t),
    workbenchWidth: () => opts.W,
    fileWidth: () => opts.E,
    learning: recording,
    motivation: more.motivation,
    catalog: more.catalog,
    view: more.view,
  });
  if (lesson.hasChecks) {
    checkPanel = createCheckPanel({ activity: a, runner: lesson.runner, current: lesson.current, onNext: lesson.next, claudeInstalled: Promise.resolve(opts.installed) });
    lesson.onStepChange(() => checkPanel!.render());
  }
  host = document.createElement("div");
  host.append(lesson.el, checkPanel?.el ?? "");
  document.body.append(host);
  lesson.start();
  await flush();
}
const stepText = () => q(".lesson-step").textContent;
const page = () => lesson.el.querySelector(".lesson-reader:not([hidden]) .cp-page")?.textContent ?? null;
const clickText = (sel: string, text: string) => qq(sel).find((e) => e.textContent === text)!.click();

describe("header and navigation", () => {
  it("shows Step N of M and segments, and moves between steps without marking anything", async () => {
    await mount("rust-book");
    expect(stepText()).toBe("Step 1 of 7");
    const bar = q(".segments");
    expect(bar.getAttribute("role")).toBe("progressbar");
    // Setup counts as one part done before the steps (the head start).
    expect(bar.getAttribute("aria-valuenow")).toBe("1");
    expect(bar.getAttribute("aria-valuetext")).toBe("Setup done and 0 of 7 steps done");
    expect(q(".seg-setup").title).toBe("Setup done");
    expect(qq(".seg")).toHaveLength(7);
    expect(q(".seg.current").getAttribute("data-step")).toBe("1");
    expect(q<HTMLButtonElement>(".lesson-prev").disabled).toBe(true);
    expect(q(".lesson-next").title).toBe("Go to step 2");
    q(".lesson-next").click();
    await flush();
    expect(stepText()).toBe("Step 2 of 7");
    expect(q(".lesson-prev").title).toBe("Go to step 1");
    // A segment goes straight to its step.
    q('.seg[data-step="5"]').click();
    await flush();
    expect(stepText()).toBe("Step 5 of 7");
    // The step list popover lists every step; choosing one makes it current.
    q(".lesson-step").click();
    expect(q(".lesson-popover").hidden).toBe(false);
    expect(qq(".step-pick")).toHaveLength(7);
    expect(q('.step-pick[aria-current="step"] .step-pick-num').textContent).toBe("5");
    qq(".step-pick")[6].click();
    await flush();
    expect(q(".lesson-popover").hidden).toBe(true);
    expect(stepText()).toBe("Step 7 of 7");
    expect(q<HTMLButtonElement>(".lesson-next").disabled).toBe(true);
    // Nothing was marked done on the way, and the current step is stored.
    expect(learning.activity("rust-book")?.done_steps).toEqual([]);
    expect(learning.activity("rust-book")?.current_step).toBe(7);
    expect(q(".segments").getAttribute("aria-valuenow")).toBe("1");
  });

  it("opens at the stored current step, else the first step not done", async () => {
    await mount("rust-book", { done_steps: [1, 2] });
    expect(stepText()).toBe("Step 3 of 7");
    expect(qq(".seg.done").map((s) => s.getAttribute("data-step"))).toEqual(["1", "2"]);
    lesson.dispose();
    host.remove();
    await mount("bandit", { current_step: 4 });
    expect(stepText()).toBe("Step 4 of 6");
  });
});

describe("the step card's actions", () => {
  it("follows the action table", () => {
    expect(stepActions(3, 7, true, false, false)).toEqual({ primary: "check", quiet: "skip" });
    expect(stepActions(3, 7, true, true, false)).toEqual({ primary: "next", quiet: null });
    expect(stepActions(2, 7, false, false, false)).toEqual({ primary: "done-next", quiet: null });
    expect(stepActions(2, 7, false, true, false)).toEqual({ primary: "next", quiet: null });
    expect(stepActions(7, 7, true, false, false)).toEqual({ primary: "check", quiet: "mark-done" });
    expect(stepActions(7, 7, true, true, false)).toEqual({ primary: "mark-done", quiet: null });
    expect(stepActions(7, 7, false, false, false)).toEqual({ primary: "mark-done", quiet: null });
    expect(stepActions(4, 7, true, false, true)).toEqual({ primary: "finished", quiet: null });
  });

  it("Check and Skip for now, Done · next step, and Mark done on a last step without a check", async () => {
    await mount("rust-book", { current_step: 3 });
    expect(texts(".card-actions .btn")).toEqual(["Check", "Skip for now"]);
    expect(q(".card-actions .btn-primary").textContent).toBe("Check");
    q(".card-skip").click();
    await flush();
    expect(stepText()).toBe("Step 4 of 7");
    expect(learning.activity("rust-book")?.done_steps).toEqual([]);
    lesson.go(2);
    expect(texts(".card-actions .btn")).toEqual(["Done \u00b7 next step"]);
    q(".card-done-next").click();
    await flush();
    expect(learning.activity("rust-book")?.done_steps).toEqual([2]);
    expect(stepText()).toBe("Step 3 of 7");
    lesson.go(2);
    expect(texts(".card-actions .btn")).toEqual(["Next step"]);
    lesson.go(7);
    expect(texts(".card-actions .btn")).toEqual(["Mark done (+30 points)"]);
    q(".card-mark-done").click();
    await flush();
    expect(marks).toBe(1);
    // The last step without a check is done with the activity.
    expect(learning.activity("rust-book")?.done_steps).toEqual([2, 7]);
    expect(q(".card-finished").textContent).toBe("Finished");
  });

  it("a last step with a check offers Mark done beside Check, and alone once it passes", async () => {
    opts.runCheck = async () => failed;
    await mount("rust-guessing-game", { current_step: 7 });
    expect(texts(".card-actions .btn")).toEqual(["Check", "Mark done (+20 points)"]);
    q(".card-check").click();
    await flush();
    expect(shows).toBe(1);
    expect(calls("run_check")[0][1]).toMatchObject({ activityId: "rust-guessing-game", step: 7 });
    expect(q(".card-status").textContent).toBe("Not yet \u00b7 Show details");
    // Not passed: finishing is still offered.
    expect(texts(".card-actions .btn")).toEqual(["Check", "Mark done (+20 points)"]);
    opts.runCheck = async () => passed;
    q(".card-check").click();
    await flush();
    expect(q(".card-status").textContent).toBe("Passed");
    expect(texts(".card-actions .btn")).toEqual(["Mark done (+20 points)"]);
    expect(learning.activity("rust-guessing-game")?.done_steps).toEqual([7]);
    q(".card-details")?.click();
  });

  it("the done mark toggles only on steps without a check", async () => {
    await mount("rust-book", { current_step: 2 });
    const mark = () => q(".step-card .step-mark");
    expect(mark().tagName).toBe("BUTTON");
    expect(mark().getAttribute("aria-label")).toBe("Mark as done");
    mark().click();
    expect(learning.activity("rust-book")?.done_steps).toEqual([2]);
    expect(mark().getAttribute("aria-label")).toBe("Mark as not done");
    mark().click();
    expect(learning.activity("rust-book")?.done_steps).toEqual([]);
    lesson.go(3);
    expect(mark().tagName).toBe("SPAN");
    expect(mark().getAttribute("aria-label")).toBe("Not done");
  });

  it("keeps the card collapsed across steps", async () => {
    await mount("rust-book", { current_step: 3 });
    const card = q(".step-card");
    expect(card.classList.contains("collapsed")).toBe(false);
    q(".card-collapse").click();
    expect(q(".step-card").classList.contains("collapsed")).toBe(true);
    expect(localStorage.getItem("hh.lesson.cardCollapsed")).toBe("1");
    // Collapsed: the number, one line of text and only the primary action.
    expect(texts(".card-actions .btn")).toEqual(["Check"]);
    expect(q(".card-text").textContent).toContain("Read chapter 3.1");
    lesson.next();
    expect(q(".step-card").classList.contains("collapsed")).toBe(true);
    q(".card-collapse").click();
    expect(localStorage.getItem("hh.lesson.cardCollapsed")).toBeNull();
  });

  it("step commands run through the workbench, and range steps show their pages as chips", async () => {
    stored.pages["rust-book/ch03-02-data-types"] = { pos: 1, anchor: null, anchor_offset: 0, max: 1, read: true, updated: 1 };
    await mount("bandit", { current_step: 3 });
    q(".step-card .step-run").click();
    expect(runs).toEqual([["ls", false, true]]);
    lesson.dispose();
    host.remove();
    await mount("rust-book", { current_step: 5 });
    expect(texts(".range-chip")).toEqual(["3.2", "3.3", "3.4", "3.5"]);
    expect(q(".range-chip").classList.contains("read")).toBe(true);
    // The chip of the page in the reader is marked, and follows the reader.
    const current = () => qq(".range-chip").filter((c) => c.getAttribute("aria-current") === "page").map((c) => c.textContent);
    // 3.2 is read, so the step opens at 3.3, the first unread page.
    expect(page()).toBe("3.3 Functions");
    expect(current()).toEqual(["3.3"]);
    qq(".range-chip")[2].click();
    await flush();
    expect(page()).toBe("3.4 Comments");
    expect(current()).toEqual(["3.4"]);
    expect(qq(".range-chip.current")).toHaveLength(1);
  });
});

describe("bodyFor", () => {
  const rb = activity("rust-book");
  it("rust-book: bundled pages in the reader, the anchor only on a first visit, range steps resume", () => {
    const l = fresh();
    expect(bodyFor(2, rb, none, l, lessonIndex)).toEqual({ kind: "reader", url: HELLO });
    const loop = `${RB}ch03-05-control-flow.html#looping-through-a-collection-with-for`;
    expect(bodyFor(6, rb, none, l, lessonIndex)).toEqual({ kind: "reader", url: loop });
    l.activities["rust-book"] = { current_step: 6, done_steps: [], visited_steps: [6], last_url: null, updated: 1 };
    expect(bodyFor(6, rb, none, l, lessonIndex)).toEqual({ kind: "reader", url: `${RB}ch03-05-control-flow.html` });
    // Step 5 covers 3.2 to 3.5: the first page not read yet...
    expect(bodyFor(5, rb, none, l, lessonIndex)).toEqual({ kind: "reader", url: `${RB}ch03-02-data-types.html` });
    l.pages["rust-book/ch03-02-data-types"] = { pos: 1, anchor: null, anchor_offset: 0, max: 1, read: true, updated: 1 };
    l.pages["rust-book/ch03-03-how-functions-work"] = { pos: 1, anchor: null, anchor_offset: 0, max: 1, read: true, updated: 1 };
    expect(bodyFor(5, rb, none, l, lessonIndex)).toEqual({ kind: "reader", url: `${RB}ch03-04-comments.html` });
    // ...unless the last page open is in the range.
    l.activities["rust-book"].last_url = `${RB}ch03-03-how-functions-work.html`;
    expect(bodyFor(5, rb, none, l, lessonIndex)).toEqual({ kind: "reader", url: `${RB}ch03-03-how-functions-work.html` });
    // A step without read keeps what is shown; on first open it uses the nearest read.
    const reader: ShownBody = { body: "reader", url: HELLO, liveUrl: null, hiddenWeb: null };
    expect(bodyFor(7, rb, reader, l, lessonIndex)).toEqual({ kind: "keep", offer: null });
    expect(bodyFor(1, rb, none, fresh(), lessonIndex)).toEqual({ kind: "reader", url: HELLO });
    expect(bodyFor(7, rb, none, fresh(), lessonIndex)).toEqual({ kind: "reader", url: loop });
  });

  it("bandit: level pages in the reader, steps without read keep the page", () => {
    const b = activity("bandit");
    const l = fresh();
    expect(bodyFor(1, b, none, l, lessonIndex)).toEqual({ kind: "reader", url: "https://overthewire.org/wargames/bandit/bandit0.html" });
    const shown: ShownBody = { body: "reader", url: "https://overthewire.org/wargames/bandit/bandit0.html", liveUrl: null, hiddenWeb: null };
    expect(bodyFor(3, b, shown, l, lessonIndex)).toEqual({ kind: "keep", offer: null });
    expect(bodyFor(5, b, shown, l, lessonIndex)).toEqual({ kind: "reader", url: "https://overthewire.org/wargames/bandit/bandit1.html" });
  });

  it("web pages: a link card, then an offer bar; never a navigation", () => {
    const n2t = activity("n2t-01-logic");
    const l = fresh();
    expect(bodyFor(1, n2t, none, l, lessonIndex)).toEqual({ kind: "card", url: PROJECT1 });
    const card: ShownBody = { body: "card", url: PROJECT1, liveUrl: null, hiddenWeb: null };
    expect(bodyFor(1, n2t, card, l, lessonIndex)).toEqual({ kind: "keep", offer: null });
    expect(bodyFor(2, n2t, card, l, lessonIndex)).toEqual({ kind: "card", url: SIMULATOR });
    const web: ShownBody = { body: "web", url: PROJECT1, liveUrl: `${PROJECT1}#top`, hiddenWeb: null };
    expect(bodyFor(1, n2t, web, l, lessonIndex)).toEqual({ kind: "keep", offer: null });
    expect(bodyFor(2, n2t, web, l, lessonIndex)).toEqual({ kind: "keep", offer: SIMULATOR });
    expect(bodyFor(3, n2t, web, l, lessonIndex)).toEqual({ kind: "keep", offer: null });
    const hidden: ShownBody = { body: "reader", url: HELLO, liveUrl: SIMULATOR, hiddenWeb: { openedUrl: SIMULATOR, liveUrl: SIMULATOR } };
    expect(bodyFor(2, n2t, hidden, l, lessonIndex)).toEqual({ kind: "keep", offer: SIMULATOR });
    expect(sameUrl(`${SIMULATOR}#x`, SIMULATOR)).toBe(true);
    expect(sameUrl(SIMULATOR, PROJECT1)).toBe(false);
  });

  it("an activity without reading gets the steps list", () => {
    const py = activity("python-http-by-hand");
    expect(bodyFor(1, py, none, fresh(), lessonIndex)).toEqual({ kind: "steps" });
    expect(bodyFor(2, py, { ...none, body: "steps" }, fresh(), lessonIndex)).toEqual({ kind: "keep", offer: null });
  });

  it("the anchor rule sees visited_steps from before the change (rust-guessing-game step 2)", async () => {
    const gg = activity("rust-guessing-game");
    const l = fresh();
    expect(bodyFor(2, gg, none, l, lessonIndex)).toEqual({ kind: "reader", url: `${GUESS}#processing-a-guess` });
    l.activities[gg.id] = { current_step: 2, done_steps: [], visited_steps: [2], last_url: null, updated: 1 };
    expect(bodyFor(2, gg, none, l, lessonIndex)).toEqual({ kind: "reader", url: GUESS });
    // In the Lesson: the first visit scrolls to the anchor, and only then is the visit recorded.
    await mount("rust-guessing-game", { current_step: 3, visited_steps: [3], last_url: GUESS });
    expect(page()).toBe("2 Programming a Guessing Game");
    order.length = 0;
    lesson.go(2);
    await flush();
    expect(order).toEqual(["scroll:processing-a-guess", "visited:2"]);
    expect(learning.activity("rust-guessing-game")?.visited_steps).toEqual([2, 3]);
    lesson.go(3);
    lesson.go(2);
    await flush();
    // The second visit restores the position instead.
    expect(order).toEqual(["scroll:processing-a-guess", "visited:2"]);
  });
});

describe("the Lesson body", () => {
  it("rust-book opens the step's chapter under the card", async () => {
    await mount("rust-book", { current_step: 2 });
    expect(page()).toBe("1.3 Hello, Cargo!");
    expect(calls("content_page").map((c) => c[1])).toEqual([{ source: "rust-book", page: "ch01-03-hello-cargo" }]);
    lesson.go(3);
    await flush();
    expect(page()).toBe("3.1 Variables and Mutability");
    // Step 4 reads the same page: nothing reloads.
    lesson.go(4);
    await flush();
    expect(calls("content_page")).toHaveLength(2);
    expect(learning.activity("rust-book")?.last_url).toBe(`${RB}ch03-01-variables-and-mutability.html`);
  });

  it("python-http-by-hand shows every step at 34% of the workbench", async () => {
    await mount("python-http-by-hand");
    expect(q(".steps-list").hidden).toBe(false);
    expect(q(".lesson-reader").hidden).toBe(true);
    expect(qq(".steps-item")).toHaveLength(7);
    expect(q(".steps-item.current .steps-num").textContent).toBe("1");
    // The open card shows the current step whole, so its row is folded to one line.
    expect(qq(".steps-item.folded").map((r) => r.querySelector(".steps-num")!.textContent)).toEqual(["1"]);
    // (1280 - 48) * 0.34
    expect(lesson.el.style.width).toBe("419px");
    clickText(".steps-text", "Write the request.");
    expect(stepText()).toBe("Step 3 of 7");
    expect(q(".steps-item.current .steps-num").textContent).toBe("3");
    // The card still carries the actions.
    expect(texts(".card-actions .btn")).toEqual(["Done \u00b7 next step"]);
    // A Docs page shows in the web view, with Back to steps.
    q(".lesson-docs").click();
    q(".docs-link").click();
    await flush();
    expect(calls("web_pane_open")[0][1]).toMatchObject({ url: "https://docs.python.org/3/library/socket.html" });
    expect(q(".lesson-web").hidden).toBe(false);
    q(".lesson-web .cp-back-steps").click();
    await flush();
    expect(q(".steps-list").hidden).toBe(false);
    expect(counts().hide).toBe(1);
  });

  it("n2t-01: link card, Open here, offer bar, Open here; steps 2, 3, 2 open nothing more", async () => {
    await mount("n2t-01-logic");
    expect(q(".link-card").hidden).toBe(false);
    expect(q(".link-card-text").textContent).toBe("This step uses Project 1 (nand2tetris.org)");
    expect(counts().open).toBe(0);
    // One primary on screen: Open here, while the card's action stays quiet.
    expect(qq(".btn-primary").map((b) => b.textContent)).toEqual(["Open here"]);
    expect(q(".card-actions .card-done-next").classList.contains("btn-quiet")).toBe(true);
    q(".link-open").click();
    await flush();
    expect(q(".card-actions .card-done-next").classList.contains("btn-primary")).toBe(true);
    expect(counts().open).toBe(1);
    expect(calls("web_pane_open")[0][1]).toMatchObject({ url: PROJECT1 });
    expect(learning.activity("n2t-01-logic")?.last_url).toBe(PROJECT1);
    lesson.go(2);
    await flush();
    expect(counts().open).toBe(1);
    expect(q(".offer-bar").hidden).toBe(false);
    expect(q(".offer-text").textContent).toBe("This step uses Hardware Simulator (online IDE)");
    q(".offer-open").click();
    await flush();
    expect(counts().open).toBe(2);
    expect(q(".offer-bar").hidden).toBe(true);
    events.webPane!({ payload: { url: SIMULATOR, loading: false } });
    lesson.go(3);
    lesson.go(2);
    lesson.go(3);
    lesson.go(2);
    await flush();
    expect(counts().open).toBe(2);
    expect(q(".offer-bar").hidden).toBe(true);
    // Back on step 1 the simulator stays; the offer bar gives both choices.
    lesson.go(1);
    expect(texts(".offer-bar .btn")).toEqual(["Open here", "Open in browser"]);
    expect(counts()).toEqual({ open: 2, hide: 0, show: 0 });
  });

  it("git-learn-branching: steps 1 to 5 load the site once", async () => {
    await mount("git-learn-branching");
    q(".link-open").click();
    await flush();
    for (const n of [2, 3, 4, 5]) lesson.go(n);
    await flush();
    expect(calls("web_pane_open").map((c) => (c[1] as { url: string }).url)).toEqual([LGB]);
    expect(q(".offer-bar").hidden).toBe(true);
    expect(q(".lesson-web").hidden).toBe(false);
  });
});

describe("the web view is never reloaded by showing it again", () => {
  /** n2t-01 at step 2 with the simulator open. */
  async function simulatorOpen() {
    await mount("n2t-01-logic", { current_step: 2 });
    q(".link-open").click();
    await flush();
    events.webPane!({ payload: { url: SIMULATOR, loading: false } });
    expect(counts()).toEqual({ open: 1, hide: 0, show: 0 });
  }

  it("the step list and Docs popovers hide it and show it again", async () => {
    await simulatorOpen();
    q(".lesson-step").click();
    expect(counts()).toEqual({ open: 1, hide: 1, show: 0 });
    q(".lesson-step").click();
    await flush();
    expect(counts()).toEqual({ open: 1, hide: 1, show: 1 });
    q(".lesson-docs").click();
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    await flush();
    expect(counts()).toEqual({ open: 1, hide: 2, show: 2 });
  });

  it("hiding and showing the Lesson hides and shows it", async () => {
    await simulatorOpen();
    lesson.setVisible(false);
    expect(lesson.el.hidden).toBe(true);
    expect(counts()).toEqual({ open: 1, hide: 1, show: 0 });
    lesson.setVisible(true);
    await flush();
    expect(counts()).toEqual({ open: 1, hide: 1, show: 1 });
  });

  it("a bundled Docs page goes over it, and Back to <host> shows it again", async () => {
    await simulatorOpen();
    q(".lesson-docs").click();
    clickText(".docs-link", "The Rust Book");
    await flush();
    expect(page()).toBe("The Rust Programming Language");
    expect(counts()).toEqual({ open: 1, hide: 1, show: 0 });
    const back = q(".lesson-reader .cp-back-web");
    expect(back.textContent).toBe("Back to nand2tetris.github.io");
    back.click();
    await flush();
    expect(counts()).toEqual({ open: 1, hide: 1, show: 1 });
    expect(q(".lesson-web").hidden).toBe(false);
  });

  it("the offer bar's Open here on the page the hidden view holds shows it", async () => {
    await simulatorOpen();
    lesson.go(3);
    q(".lesson-docs").click();
    clickText(".docs-link", "The Rust Book");
    await flush();
    lesson.go(2);
    expect(q(".offer-text").textContent).toBe("This step uses Hardware Simulator (online IDE)");
    q(".offer-open").click();
    await flush();
    expect(counts()).toEqual({ open: 1, hide: 1, show: 1 });
    expect(q(".lesson-web").hidden).toBe(false);
  });

  it("with no view left, the link card takes its place", async () => {
    await simulatorOpen();
    opts.show = false;
    lesson.setVisible(false);
    lesson.setVisible(true);
    await flush();
    expect(counts().show).toBe(1);
    expect(q(".link-card").hidden).toBe(false);
    expect(q(".link-card-text").textContent).toBe("This step uses Hardware Simulator (online IDE) (nand2tetris.github.io)");
    expect(counts().open).toBe(1);
  });

  it("leaving the workbench closes the view", async () => {
    await simulatorOpen();
    lesson.dispose();
    expect(calls("web_pane_close")).toHaveLength(1);
  });
});

describe("width", () => {
  it("the narrow rule: below 48 + E + 720 px the file column replaces the Lesson", () => {
    expect(isNarrow(1000, 240)).toBe(true);
    expect(isNarrow(1280, 240)).toBe(false);
    expect(isNarrow(1280, 280)).toBe(false);
    expect(isNarrow(1007, 240)).toBe(true);
    expect(isNarrow(1008, 240)).toBe(false);
  });

  it("clamps for the Explorer column so the editor keeps 360 px, without changing the stored fraction", async () => {
    localStorage.setItem("hh.lesson.width", "0.55");
    await mount("rust-book", { current_step: 2 });
    expect(lesson.el.style.width).toBe("704px");
    opts.E = 240;
    lesson.relayout();
    // 1280 - 48 - 240 - 360
    expect(lesson.el.style.width).toBe("632px");
    expect(localStorage.getItem("hh.lesson.width")).toBe("0.55");
    opts.E = 0;
    lesson.relayout();
    expect(lesson.el.style.width).toBe("704px");
    expect(lessonWidth(1280, 240, { stored: null, web: false, steps: false })).toBe(554);
    expect(lessonWidth(1280, 0, { stored: null, web: true, steps: false })).toBe(739);
    expect(lessonWidth(800, 240, { stored: null, web: false, steps: false })).toBe(360);
  });

  it("dragging the edge stores a fraction of the workbench; a web view widens only an undragged column", async () => {
    await mount("n2t-01-logic");
    expect(lesson.el.style.width).toBe("554px");
    q(".link-open").click();
    await flush();
    expect(lesson.el.style.width).toBe("739px");
    const handle = q(".lesson-resize");
    handle.dispatchEvent(Object.assign(new Event("pointerdown"), { clientX: 739 }));
    window.dispatchEvent(Object.assign(new Event("pointermove"), { clientX: 639 }));
    window.dispatchEvent(new Event("pointerup"));
    expect(lesson.el.style.width).toBe("639px");
    expect(Number(localStorage.getItem("hh.lesson.width"))).toBeCloseTo(639 / 1280);
    lesson.relayout();
    expect(lesson.el.style.width).toBe("639px");
  });
});

describe("the Check tab", () => {
  it("shows each step's own last result, and the empty states", async () => {
    opts.runCheck = async (args) => (args.step === 3 ? failed : passed);
    await mount("rust-book", { current_step: 3 });
    const panel = () => checkPanel!.el;
    expect(panel().querySelector(".check-panel-heading")?.textContent).toBe("Step 3 \u00b7 Prints the value of x");
    expect(panel().querySelector(".check-empty")?.textContent).toBe("Press Check on step 3 to see its result here.");
    q(".card-check").click();
    await flush();
    expect(panel().querySelector(".check-box.failed .check-heading")?.textContent).toBe("Not yet");
    // The first differing line comes first, in the body font; the label does not quote the expected value.
    expect(panel().querySelector(".check-summary")?.textContent).toBe("Line 2 is \"2\", expected \"4\"");
    expect([...panel().querySelectorAll(".check-rows dt")].map((e) => e.textContent)).toEqual(["Expected", "What you got"]);
    expect(panel().querySelectorAll(".check-rows dd")[1].textContent).toBe("1\n2");
    lesson.go(4);
    expect(panel().querySelector(".check-panel-heading")?.textContent).toBe("Step 4 \u00b7 Fails to compile");
    q(".card-check").click();
    await flush();
    expect(panel().querySelector(".check-box.passed")).not.toBeNull();
    expect(panel().querySelector(".check-next")?.textContent).toBe("Next step");
    lesson.go(3);
    expect(panel().querySelector(".check-box.failed")).not.toBeNull();
    lesson.go(2);
    expect(panel().querySelector(".check-empty")?.textContent).toBe("Step 2 has no check.");
    lesson.go(4);
    (panel().querySelector(".check-next") as HTMLElement).click();
    expect(stepText()).toBe("Step 5 of 7");
    // A pass marks its step for good.
    expect(learning.activity("rust-book")?.done_steps).toEqual([4]);
  });

  it("runs one check at a time: the card's Check and Ask Claude are disabled meanwhile", async () => {
    let finish: (r: CheckResult) => void = () => {};
    opts.runCheck = async () => failed;
    await mount("rust-book", { current_step: 3 });
    q(".card-check").click();
    await flush();
    expect(checkPanel!.el.querySelector<HTMLButtonElement>(".check-ai-ask")!.disabled).toBe(false);
    opts.runCheck = () => new Promise<CheckResult>((r) => (finish = r));
    lesson.go(4);
    q(".card-check").click();
    await flush();
    expect(q(".card-status").textContent).toBe("Checking\u2026 Stop");
    expect(checkPanel!.el.querySelector(".check-running")?.textContent).toBe("Checking\u2026 Stop");
    expect(q<HTMLButtonElement>(".card-check").disabled).toBe(true);
    lesson.go(3);
    expect(q<HTMLButtonElement>(".card-check").disabled).toBe(true);
    expect(checkPanel!.el.querySelector<HTMLButtonElement>(".check-ai-ask")!.disabled).toBe(true);
    expect(calls("run_check")).toHaveLength(2);
    // Stop goes to the backend with the run's id.
    q(".card-check").click();
    expect(calls("run_check")).toHaveLength(2);
    lesson.go(4);
    q(".card-stop").click();
    expect(calls("ai_cancel")[0][1]).toEqual({ runId: calls("run_check")[1][1].runId });
    finish(passed);
    await flush();
    lesson.go(3);
    expect(q<HTMLButtonElement>(".card-check").disabled).toBe(false);
    expect(checkPanel!.el.querySelector<HTMLButtonElement>(".check-ai-ask")!.disabled).toBe(false);
  });

  it("a later failure never removes a passed step's mark", async () => {
    opts.runCheck = async () => failed;
    await mount("rust-book", { current_step: 3, done_steps: [3] });
    // A passed check step offers Next step; the runner can still check it again.
    expect(texts(".card-actions .btn")).toEqual(["Next step"]);
    await lesson.runner.run(3);
    await flush();
    expect(checkPanel!.el.querySelector(".check-box.failed")).not.toBeNull();
    expect(learning.activity("rust-book")?.done_steps).toEqual([3]);
    expect(q(".step-card .step-mark").getAttribute("aria-label")).toBe("Done");
    await learning.flush();
    expect(calls("learning_set_activity").filter((c) => (c[1] as { patch: ActivityPatch }).patch.done_remove?.length)).toHaveLength(0);
  });

  it("a check blocked by an unsaved file says so, with Retry", async () => {
    opts.blocked = "main.rs isn't saved (disk full), so the check didn't start.";
    await mount("rust-book", { current_step: 3 });
    q(".card-check").click();
    await flush();
    expect(calls("run_check")).toHaveLength(0);
    expect(checkPanel!.el.querySelector(".check-blocked")?.textContent).toBe("main.rs isn't saved (disk full), so the check didn't start. Retry");
    expect(q(".card-status").textContent).toBe("Didn't start \u00b7 Show details");
    opts.blocked = null;
    (checkPanel!.el.querySelector(".check-retry") as HTMLElement).click();
    await flush();
    expect(calls("run_check")).toHaveLength(1);
    expect(checkPanel!.el.querySelector(".check-box.passed")).not.toBeNull();
  });
});

describe("the completion card", () => {
  const before = progressView({ completed: [] }, 30);
  const after = progressView({ completed: ["rust-book", "repair-01-safety"] }, 60);
  it("newlyUnlocked lists what was locked before and is open now, in catalog order", () => {
    expect(newlyUnlocked(before, after, catalog).map((a) => a.id)).toEqual(["wireguard-by-hand", "repair-02-find"]);
    expect(newlyUnlocked(after, after, catalog)).toEqual([]);
  });
  it("shows what was finished, what opened and what was done, and closes back to the card", async () => {
    stored.pages["rust-book/ch01-03-hello-cargo"] = { pos: 1, anchor: null, anchor_offset: 0, max: 1, read: true, updated: 1 };
    await mount("rust-book", { current_step: 7, done_steps: [1, 2, 3] });
    completion = { before, after, catalog, sectionTitle: "Coding" };
    q(".card-mark-done").click();
    await flush();
    expect(marks).toBe(1);
    expect(q(".completion-title").textContent).toBe("Finished: The Rust Book, chapters 1-3 \u00b7 +30 points (60 total)");
    expect(q(".completion-label").textContent).toBe("Now open:");
    expect(qq(".completion-unlocks li").map((li) => li.dataset.id)).toEqual(["wireguard-by-hand", "repair-02-find"]);
    expect(texts(".completion-unlocks .completion-unlock-title")).toEqual(["Set up WireGuard yourself", "Find something free to fix"]);
    // One obvious next action.
    expect(qq(".completion-start").map((b) => b.className)).toEqual(["btn btn-primary completion-start", "btn btn-quiet completion-start"]);
    // Steps 1-3 plus the last step, done with the activity, and the pages read so far
    // (the stored one and the page the reader opened, which fits without scrolling here).
    expect(courseProgress(activity("rust-book"), learning.get(), lessonIndex).pagesRead).toBe(2);
    expect(q(".completion-did").textContent).toBe("What you did: 4 steps, 2 pages");
    expect(q(".completion-back").textContent).toBe("Back to Coding");
    // Shown whole, without the step card's height cap.
    expect(q(".step-card").classList.contains("completion-shown")).toBe(true);
    // Nothing is blocked: the header and segments still work.
    expect(q(".segments").getAttribute("aria-valuenow")).toBe("5");
    qq(".completion-start")[0].click();
    expect(window.location.hash).toBe("#/workbench/wireguard-by-hand");
    q(".completion-back").click();
    expect(window.location.hash).toBe("#/coding");
    q(".completion-close").click();
    expect(lesson.el.querySelector(".completion")).toBeNull();
    expect(q(".step-card").classList.contains("completion-shown")).toBe(false);
    expect(q(".card-finished").textContent).toBe("Finished");
  });
  it("leaves on a step change, and with no points or unlocks shows only what applies", async () => {
    await mount("rust-book", { current_step: 7 });
    completion = { before: after, after, catalog, sectionTitle: "Coding" };
    q(".card-mark-done").click();
    await flush();
    expect(q(".completion-title").textContent).toBe("Finished: The Rust Book, chapters 1-3");
    expect(lesson.el.querySelector(".completion-open")).toBeNull();
    // The page the reader opened counts as read.
    expect(q(".completion-did").textContent).toBe("What you did: 1 step, 1 page");
    lesson.go(2);
    await flush();
    expect(lesson.el.querySelector(".completion")).toBeNull();
    expect(q(".card-finished").textContent).toBe("Finished");
  });
});
// ---- motivation in the Lesson ----
/** A fake of the motivation parts, recording sounds, reveals and skill floors. */
function fakeMotivation(o: { journal?: Journal; m?: Partial<Motivation>; rng?: number } = {}) {
  let j = o.journal ?? journalOf();
  const played: string[] = [];
  const reveals: string[] = [];
  const floors: Record<string, number>[] = [];
  const extrasDone: [string, boolean][] = [];
  const mot: LessonMotivation = {
    journal: { get: () => j, fresh: async () => j, set: (x) => (j = x), refreshSoon: () => {} },
    revealExtra: async (_a, e) => {
      reveals.push(e);
      return { revealed: 1000, done: false };
    },
    extraDone: async (_a, e, done) => {
      extrasDone.push([e, done]);
      return { revealed: 1000, done };
    },
    skillFloor: async (levels) => {
      floors.push(levels);
      j = { ...j, skill_floor: { ...j.skill_floor, ...levels } };
      return j;
    },
    settings: async () => ({ ...MOTIVATION_DEFAULTS, ...o.m }),
    sound: { play: (c) => void played.push(c) },
    rng: () => o.rng ?? 0.9,
    now: () => Date.UTC(2026, 2, 3, 19),
    flushLearning: async () => {},
    webVisible: () => {},
    pickPhoto: async () => null,
    builtSetPhoto: async () => Promise.reject(new Error("no photo")),
  };
  return { mot, played, reveals, floors, extrasDone, journal: () => j };
}
/** rust-book with a bonus extra after step 1 and a Built entry that asks for a photo. */
const rustWithExtras: Activity = {
  ...activity("rust-book"),
  built: { title: "Rust, chapters 1 to 3", kind: "program", ask: "photo" },
  extras: [{ id: "count", after_step: 1, kind: "bonus", title: "Count the guesses", text: "Print how many guesses it took.", read: `${RB}ch03-05-control-flow.html` }],
};
const rustCatalog: Catalog = { ...catalog, skills, activities: catalog.activities.map((a) => (a.id === "rust-book" ? rustWithExtras : a)) };
const notDone = progressView({ completed: [], setup_done: { "rust-book": "/home/me/HobbyHub/activities/rust-book" } }, 0);
const lineTexts = () => qq(".step-card > .card-line .card-line-text").map((e) => e.textContent);
describe("feedback after a pass or Done \u00b7 next step", () => {
  it("the worst case (level, finish line, surprise, next step) is exactly two lines under the status, in order", async () => {
    const f = fakeMotivation({ journal: journalOf({ surprise: { since: 5 } }) });
    // 4 Rust units (level 1); passing step 6 makes 5: level 2. Step 7 is 1 step from the finish.
    await mount("rust-book", { current_step: 6, done_steps: [1, 2, 3, 5] }, { activity: rustWithExtras, motivation: f.mot, catalog: rustCatalog, view: () => notDone });
    q(".card-check").click();
    await flush();
    const status = q(".step-card > .card-status");
    expect(status.textContent).toBe("Passed");
    expect(status.classList.contains("just-passed")).toBe(true);
    expect(qq(".step-card > .card-line")).toHaveLength(2);
    expect(status.nextElementSibling).toBe(qq(".step-card > .card-line")[0]);
    expect(lineTexts()).toEqual(["Rust \u00b7 level 2", "Extra: Count the guesses"]);
    expect(qq(".step-card > .card-line")[1].classList.contains("card-surprise")).toBe(true);
    expect(f.reveals).toEqual(["count"]);
    // One reveal tone for the level and the surprise, after the pass tone.
    await vi.waitFor(() => expect(f.played).toEqual(["pass", "reveal"]));
    // The new level is kept, so it never falls.
    expect(f.floors).toEqual([{ rust: 2 }]);
    // The segment of the passed step fills and scales once.
    expect(q('.seg[data-step="6"]').classList.contains("seg-pop")).toBe(true);
    // No "+N" next to a skill anywhere.
    expect(lineTexts().some((t) => /\+\d/.test(t ?? ""))).toBe(false);
  });
  it("an activity surprise says what the activity is, with Start", async () => {
    const f = fakeMotivation({ journal: journalOf({ surprise: { since: 5 } }) });
    const withActivity: Activity = {
      ...rustWithExtras,
      extras: [{ id: "aoc", after_step: 1, kind: "activity", activity: "aoc-archive", title: "Advent of Code", text: "Small daily puzzles in Python." }],
    };
    const cat: Catalog = { ...rustCatalog, activities: rustCatalog.activities.map((a) => (a.id === "rust-book" ? withActivity : a)) };
    await mount("rust-book", { current_step: 4, done_steps: [1, 2, 3] }, { activity: withActivity, motivation: f.mot, catalog: cat, view: () => notDone });
    q(".card-check").click();
    await flush();
    const title = cat.activities.find((a) => a.id === "aoc-archive")!.title;
    expect(lineTexts()).toContain(`${title}: Small daily puzzles in Python.`);
    expect(q(".card-surprise .card-extra-start").textContent).toBe("Start");
  });
  it("without a level or surprise: the nearest milestone, then Next", async () => {
    const f = fakeMotivation();
    await mount("rust-book", { current_step: 4, done_steps: [1, 2, 3] }, { activity: rustWithExtras, motivation: f.mot, catalog: rustCatalog, view: () => notDone });
    q(".card-check").click();
    await flush();
    // 4 units of 5: the next Rust level is 1 step away, nearer than the finish (3 steps).
    expect(lineTexts()).toEqual(["1 step to Rust level 2", "Next: Work through chapters 3.2 to 3.5."]);
    expect(f.reveals).toEqual([]);
    await new Promise((r) => setTimeout(r, 300));
    expect(f.played).toEqual(["pass"]);
  });
  it("Done \u00b7 next step: the segment fills, the tone plays, and the next card names nothing further", async () => {
    const f = fakeMotivation();
    await mount("rust-book", { current_step: 2, done_steps: [1] }, { activity: rustWithExtras, motivation: f.mot, catalog: rustCatalog, view: () => notDone });
    q(".card-done-next").click();
    await flush();
    expect(stepText()).toContain("Step 3 of 7");
    // 2 units: Rust level 1 reached.
    expect(lineTexts()).toEqual(["Rust \u00b7 level 1"]);
    expect(q('.seg[data-step="2"]').classList.contains("seg-pop")).toBe(true);
    // A level reached: the reveal tone follows the pass tone.
    await vi.waitFor(() => expect(f.played).toEqual(["pass", "reveal"]));
    lesson.go(4);
    await flush();
    expect(qq(".step-card > .card-line")).toHaveLength(0);
  });
  it("no surprise with Surprises off, or on the final Mark done", async () => {
    const off = fakeMotivation({ journal: journalOf({ surprise: { since: 5 } }), m: { surprises: false }, rng: 0 });
    await mount("rust-book", { current_step: 4, done_steps: [1, 2, 3] }, { activity: rustWithExtras, motivation: off.mot, catalog: rustCatalog, view: () => notDone });
    q(".card-check").click();
    await flush();
    expect(off.reveals).toEqual([]);
    lesson.dispose();
    host.remove();
    const last = fakeMotivation({ journal: journalOf({ surprise: { since: 5 } }), rng: 0 });
    await mount("rust-book", { current_step: 7, done_steps: [1, 2, 3, 4, 5, 6] }, { activity: rustWithExtras, motivation: last.mot, catalog: rustCatalog, view: () => notDone });
    q(".card-mark-done").click();
    await flush();
    expect(marks).toBe(1);
    expect(last.reveals).toEqual([]);
  });
  it("a revealed bonus is listed under its step and opens in the card with a done mark", async () => {
    const f = fakeMotivation({ journal: journalOf({ extras: { "rust-book/count": { revealed: 1000, done: false } } }) });
    await mount("rust-book", { current_step: 2, done_steps: [1] }, { activity: rustWithExtras, motivation: f.mot, catalog: rustCatalog, view: () => notDone });
    q(".lesson-step").click();
    const picks = texts(".step-pick-text");
    expect(picks.slice(0, 3)).toEqual(["Press Run.", "Extra \u00b7 Count the guesses", "Read chapter 1.3 below."]);
    qq(".step-pick-extra")[0].click();
    await flush();
    expect(q(".card-extra-label").textContent).toBe("Extra");
    // The title on its own line, then the text.
    expect(q(".card-extra-title").textContent).toBe("Count the guesses");
    expect(q(".card-extra-text").textContent).toBe("Print how many guesses it took.");
    // Its read opens like a step's: the bundled page in the reader.
    expect(page()).toBe("3.5 Control Flow");
    // Extras are not segments: the denominator stays.
    expect(qq(".seg")).toHaveLength(7);
    // A visible Done like a step's; the small mark still toggles it.
    expect(q(".card-extra-mark").textContent).toBe("Done");
    q(".card-extra-mark").click();
    await flush();
    expect(f.extrasDone).toEqual([["count", true]]);
    expect(f.played).toEqual(["pass"]);
    expect(q(".card-top .step-mark-toggle").getAttribute("aria-pressed")).toBe("true");
    expect(document.querySelector(".card-extra-mark")).toBeNull();
    expect(q(".card-extra-done").textContent).toBe("Done");
    q(".card-extra-back").click();
    await flush();
    expect(q(".card-num").textContent).toBe("2");
  });
});
describe("the completion card of a course part", () => {
  const part = (id: string) => courseCatalog.activities.find((a) => a.id === id)!;
  it("shows the course set, the next chapter first, and goes back to the course", async () => {
    await mount("ch3", { current_step: 4, done_steps: [1, 2, 3] }, { activity: part("ch3"), catalog: courseCatalog });
    completion = { before: midCourse(), after: courseProgressView(afterChapter3().progress, 50), catalog: courseCatalog, sectionTitle: "Coding" };
    q(".card-mark-done").click();
    await flush();
    expect(q(".completion-set").textContent).toBe("The Rust Book: 3 of 5 chapters finished");
    // 20 more points open Rustlings too; the chapter this one opens comes first.
    expect(qq(".completion-unlocks li").map((li) => li.dataset.id)).toEqual(["ch4", "rl1"]);
    expect(document.querySelector(".completion-keep-going")).toBeNull();
    expect(q(".completion-back").textContent).toBe("Back to The Rust Book");
    q(".completion-back").click();
    expect(window.location.hash).toBe("#/coding/the-rust-book");
  });
  it("on the last part, lists every way to keep going", async () => {
    await mount("ch5", { current_step: 4, done_steps: [1, 2, 3] }, { activity: part("ch5"), catalog: courseCatalog });
    const before = courseProgressView({ completed: ["ch1", "ch2", "ch3", "ch4"] });
    completion = { before, after: courseProgressView({ completed: ["ch1", "ch2", "ch3", "ch4", "ch5"] }), catalog: courseCatalog, sectionTitle: "Coding" };
    q(".card-mark-done").click();
    await flush();
    expect(q(".completion-set").textContent).toBe("The Rust Book: all 5 chapters finished");
    expect(q(".completion-keep-going").textContent).toBe("Keep going: Rust by Example \u00b7 Rustlings");
    // Before "What you did".
    expect(q(".completion-keep-going").nextElementSibling?.classList.contains("completion-did")).toBe(true);
  });
  it("a single on a track that also holds a course has no set line, and keeps its own links", async () => {
    await mount("node-web-server", { current_step: 4, done_steps: [1, 2, 3] }, { activity: part("node-web-server"), catalog: courseCatalog });
    completion = { before: courseProgressView(), after: courseProgressView({ completed: ["node-web-server"] }), catalog: courseCatalog, sectionTitle: "Coding" };
    q(".card-mark-done").click();
    await flush();
    expect(document.querySelector(".completion-set")).toBeNull();
    expect(q(".completion-keep-going").textContent).toBe("Keep going: Node's HTTP docs");
    expect(q(".completion-back").textContent).toBe("Back to Coding");
  });
});
describe("the completion card's motivation lines", () => {
  it("adds Built with Add a photo, one skill line and the summary of what opened; fades in; plays the finish cue", async () => {
    const f = fakeMotivation();
    const setUp = { "rust-book": "/home/me/HobbyHub/activities/rust-book" };
    const before = progressView({ completed: [], setup_done: setUp }, 30);
    const after = progressView({ completed: ["rust-book", "repair-01-safety"], setup_done: setUp }, 60);
    const withSummaries: Catalog = { ...rustCatalog, activities: rustCatalog.activities.map((a) => ({ ...a, built: a.built ?? { summary: `What ${a.title} makes.` } })) };
    await mount("rust-book", { current_step: 7, done_steps: [1, 2, 3, 4, 5, 6] }, { activity: rustWithExtras, motivation: f.mot, catalog: withSummaries, view: () => before });
    completion = { before, after, catalog: withSummaries, sectionTitle: "Coding" };
    q(".card-mark-done").click();
    await flush();
    expect(q(".completion").classList.contains("completion-in")).toBe(true);
    expect(q(".completion-built").textContent).toBe("Built: Rust, chapters 1 to 3 \u00b7 Add a photo");
    // 7 Rust units: level 2, and 2 steps from level 3.
    expect(qq(".completion-skill").map((e) => e.textContent)).toEqual(["Rust \u00b7 2 steps to level 3"]);
    expect(/\+\d/.test(q(".completion-skill").textContent ?? "")).toBe(false);
    // Each "Now open" row says what it builds.
    expect(qq(".completion-unlocks .completion-unlock-summary").map((e) => e.textContent)).toEqual([
      "What you'll build: What Set up WireGuard yourself makes.",
      "What you'll build: What Find something free to fix makes.",
    ]);
    // Two previews fit, so no "N more" line.
    expect(document.querySelector(".completion-more")).toBeNull();
    expect(f.played).toContain("finish");
  });
});
describe("the pause sheet's overlay", () => {
  it("setOverlay hides the web view and shows it again without webPaneOpen", async () => {
    await mount("n2t-01-logic", { current_step: 2 });
    q(".link-open").click();
    await flush();
    events.webPane!({ payload: { url: SIMULATOR, loading: false } });
    expect(counts()).toEqual({ open: 1, hide: 0, show: 0 });
    lesson.setOverlay(true);
    expect(counts()).toEqual({ open: 1, hide: 1, show: 0 });
    // A popover closing meanwhile does not bring it back.
    lesson.go(3);
    await flush();
    expect(counts().show).toBe(0);
    lesson.setOverlay(false);
    await flush();
    expect(counts()).toEqual({ open: 1, hide: 1, show: 1 });
  });
});
describe("the weekly goal", () => {
  it("meeting it in this session plays the reveal tone once; Weekly rhythm off plays none", async () => {
    const now = Date.now();
    const week = weekKey(eveningDate(now));
    // No earlier evening this week; this session is working, so the goal of 1 is met now.
    const met = journalOf({ goals: { [week]: 1 }, sessions: [session({ start: now - 60_000, end: now, active_min: 1, steps: { "rust-book": 1 } })] });
    const noSkills = { ...rustCatalog, skills: [] };
    const off = fakeMotivation({ journal: met, m: { weekly: false } });
    await mount("rust-book", { current_step: 2, done_steps: [1] }, { activity: rustWithExtras, motivation: off.mot, catalog: noSkills, view: () => notDone });
    q(".card-done-next").click();
    await flush();
    await new Promise((r) => setTimeout(r, 300));
    expect(off.played).toEqual(["pass"]);
    lesson.dispose();
    host.remove();
    const on = fakeMotivation({ journal: met });
    await mount("rust-book", { current_step: 2, done_steps: [1] }, { activity: rustWithExtras, motivation: on.mot, catalog: noSkills, view: () => notDone });
    q(".card-done-next").click();
    await vi.waitFor(() => expect(on.played).toEqual(["pass", "reveal"]));
    lesson.go(5);
    q(".card-done-next").click();
    await flush();
    await new Promise((r) => setTimeout(r, 300));
    expect(on.played).toEqual(["pass", "reveal", "pass"]);
  });
});
