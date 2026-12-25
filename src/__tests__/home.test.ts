/// <reference types="node" />
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const zone = process.env.TZ;
process.env.TZ = "Europe/Berlin";
const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn(() => Promise.resolve()) }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn(() => Promise.resolve(null)) }));
import { MOTIVATION_DEFAULTS, type ActivityState, type Journal, type Learning, type Motivation, type ProgressView } from "../api";
import { resetJournalForTests } from "../journal";
import { resetLearningForTests } from "../learning";
import { renderHome } from "../views/home";
import { afterChapter3, courseCatalog, courseIndex, journalOf, midCourse, progressView, session, skillCatalog } from "./fixtures";

let root: HTMLElement;
let journal: Journal;
let stored: Learning;
let view: ProgressView;
let motivation: Motivation;
const state = (more: Partial<ActivityState>): ActivityState => ({ current_step: 0, done_steps: [], visited_steps: [], last_url: null, updated: 1, ...more });
const at = (m: number, d: number, hh = 20, mm = 0) => new Date(2026, m - 1, d, hh, mm).getTime();
const worked = (start: number, more: Parameters<typeof session>[0] = {}) => session({ start, end: start + 3_600_000, active_min: 42, steps: { "rust-book": 2 }, ...more });
const rowsAround = () => {
  const card = root.querySelector(".tonight")!;
  const kids = [...card.children];
  const button = kids.findIndex((k) => k.classList.contains("tonight-actions"));
  const rows = (list: Element[]) => list.filter((k) => k.classList.contains("tonight-row"));
  return { above: rows(kids.slice(0, button)), below: rows(kids.slice(button + 1)) };
};
const flush = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  root = document.createElement("main");
  document.body.append(root);
  resetJournalForTests();
  resetLearningForTests();
  localStorage.clear();
  journal = journalOf();
  stored = { version: 1, pages: {}, activities: { "rust-book": state({ done_steps: [1, 2, 3], updated: 9 }) } };
  view = progressView({ completed: [], setup_done: { "rust-book": "/x" } });
  motivation = { ...MOTIVATION_DEFAULTS };
  invoke.mockReset();
  invoke.mockImplementation(async (cmd: string, args?: Record<string, unknown>) => {
    switch (cmd) {
      case "get_catalog":
        return skillCatalog;
      case "get_progress":
        return view;
      case "learning_get":
      case "learning_import":
        return structuredClone(stored);
      case "learning_set_activity":
        return state({ ...stored.activities[String(args?.id)], current_step: Number((args?.patch as { current_step: number }).current_step) });
      case "content_index":
        return courseIndex;
      case "journal_get":
        return structuredClone(journal);
      case "get_settings":
        return { motivation };
      case "journal_seen":
        return structuredClone(journal);
      case "journal_set_goal":
        journal = { ...journal, goals: { ...journal.goals, [String(args?.week)]: Number(args?.evenings) } };
        return structuredClone(journal);
      default:
        throw new Error(`unexpected command ${cmd}`);
    }
  });
});
afterEach(() => {
  root.remove();
  document.head.querySelectorAll("style").forEach((s) => s.remove());
  vi.useRealTimers();
});
afterAll(() => {
  if (zone === undefined) delete process.env.TZ;
  else process.env.TZ = zone;
});
const calls = (cmd: string) => invoke.mock.calls.filter(([c]) => c === cmd).map(([, a]) => a);

describe("the Tonight card", () => {
  it("comes first on Home with the one primary button, the exact step and the finish line", async () => {
    vi.setSystemTime(at(6, 4, 20));
    stored.activities["rust-book"] = state({ done_steps: [1, 2, 3], updated: 9, editor: { path: "src/main.rs", line: 14, col: 3 } });
    await renderHome(root);
    const card = root.querySelector(".tonight")!;
    expect(root.querySelector("h1")!.nextElementSibling).toBe(card);
    expect(card.querySelector(".tonight-label")!.textContent).toBe("Tonight");
    expect(card.querySelector(".tonight-title")!.textContent).toBe("The Rust Book, chapters 1-3");
    expect(card.querySelector(".tonight-step")!.textContent).toBe("Step 4 of 5 \u00b7 Log in. \u00b7 src/main.rs:14");
    // Head start: (1 + 3) / (1 + 5); the finish line is 2 steps away.
    expect(card.querySelector(".fill-bar")!.getAttribute("aria-valuenow")).toBe("67");
    expect(card.querySelector(".tonight-bar-label")!.textContent).toBe(
      "Setup done \u00b7 3 of 5 steps done \u00b7 about 10 min \u00b7 2 steps to finish",
    );
    const go = card.querySelector<HTMLButtonElement>(".tonight-go")!;
    expect(go.textContent).toBe("Continue step 4");
    expect(go.title).toBe("Opens src/main.rs at line 14");
    expect(root.querySelectorAll(".btn-primary")).toEqual(root.querySelectorAll(".tonight-go"));
    // Not shown twice: Continue has nothing else.
    expect(root.querySelector(".continue")).toBeNull();
    go.click();
    await vi.waitFor(() => expect(window.location.hash).toBe("#/workbench/rust-book"));
    expect(calls("learning_set_activity")).toEqual([{ id: "rust-book", patch: { current_step: 4 } }]);
  });
  it('says "Today" before 17:00, and Finish when every step is done', async () => {
    vi.setSystemTime(at(6, 4, 10));
    stored.activities["rust-book"] = state({ done_steps: [1, 2, 3, 4, 5], current_step: 5, updated: 9 });
    await renderHome(root);
    expect(root.querySelector(".tonight-label")!.textContent).toBe("Today");
    expect(root.querySelector(".tonight-go")!.textContent).toBe("Finish The Rust Book, chapters 1-3");
  });
  it("leaves a far milestone off the bar label", async () => {
    vi.setSystemTime(at(6, 4, 20));
    stored.activities["rust-book"] = state({ done_steps: [], updated: 9 });
    journal = journalOf({ skill_floor: { rust: 3 } });
    await renderHome(root);
    expect(root.querySelector(".tonight-bar-label")!.textContent).toBe("Setup done \u00b7 0 of 5 steps done \u00b7 about 10 min");
  });
  it("shows the week: dots, the evenings and a goal set in its popover", async () => {
    vi.setSystemTime(at(6, 4, 20));
    journal = journalOf({ sessions: [worked(at(6, 1)), worked(at(6, 2))], seen: { recap_session: at(6, 2), months: ["2026-05"], pause_answered: null, evening_offer: false } });
    await renderHome(root);
    const week = root.querySelector(".tonight-week")!;
    expect(week.querySelector(".week-label")!.textContent).toBe("This week");
    expect([...week.querySelectorAll(".week-dot")].map((d) => d.className)).toEqual([
      "week-dot evening",
      "week-dot evening",
      "week-dot",
      "week-dot today",
      "week-dot",
      "week-dot",
      "week-dot",
    ]);
    expect(week.querySelector(".week-count")!.textContent).toBe("2 evenings");
    const goal = week.querySelector<HTMLButtonElement>(".week-goal")!;
    expect(goal.textContent).toBe("Set a goal");
    goal.click();
    const pop = root.querySelector(".tonight-popover")!;
    expect(pop.querySelector(".goal-title")!.textContent).toBe("Evenings this week");
    expect([...pop.querySelectorAll(".segment")].map((b) => b.textContent)).toEqual(["1", "2", "3", "4", "5", "6", "7"]);
    expect(pop.querySelector(".goal-none")!.textContent).toBe("No goal");
    [...pop.querySelectorAll<HTMLButtonElement>(".segment")][2].click();
    await vi.waitFor(() => expect(root.querySelector(".week-goal")!.textContent).toBe("2 of 3 evenings"));
    expect(calls("journal_set_goal")).toEqual([{ week: "2026-W23", evenings: 3 }]);
    expect(root.querySelector(".tonight-popover")).toBeNull();
    expect(root.querySelector(".week-count")).toBeNull();
  });
  it("marks a met goal with a check", async () => {
    vi.setSystemTime(at(6, 4, 20));
    journal = journalOf({ sessions: [worked(at(6, 1)), worked(at(6, 2))], goals: { "2026-W20": 2 }, seen: { recap_session: at(6, 2), months: ["2026-05"], pause_answered: null, evening_offer: false } });
    await renderHome(root);
    const goal = root.querySelector(".week-goal")!;
    expect(goal.textContent).toBe("2 of 2 evenings");
    expect(goal.classList.contains("is-met")).toBe(true);
    expect(goal.querySelector("svg")).not.toBeNull();
  });
  it('says "New week" on a Monday without an evening, and nothing about missed days', async () => {
    vi.setSystemTime(at(6, 8, 19, 30));
    journal = journalOf({ sessions: [worked(at(6, 1))], seen: { recap_session: at(6, 1), months: ["2026-05"], pause_answered: null, evening_offer: false } });
    await renderHome(root);
    expect(root.querySelector(".week-label")!.textContent).toBe("New week");
    expect(root.querySelectorAll(".week-dot.evening")).toHaveLength(0);
    expect(root.querySelector(".week-count")).toBeNull();
  });
  it("has no week row with Weekly rhythm off", async () => {
    vi.setSystemTime(at(6, 4, 20));
    motivation = { ...MOTIVATION_DEFAULTS, weekly: false };
    journal = journalOf({ sessions: [worked(at(6, 1))], goals: { "2026-W23": 3 }, seen: { recap_session: at(6, 1), months: ["2026-05"], pause_answered: null, evening_offer: false } });
    await renderHome(root);
    expect(root.querySelector(".tonight-week")).toBeNull();
    expect(rowsAround().below).toHaveLength(0);
  });
  it("shows an unseen recap as one line that opens in full and closes for good", async () => {
    vi.setSystemTime(at(6, 4, 20));
    const last = worked(at(6, 3), { pages: ["rust-book/ch01-03-hello-cargo"] });
    journal = journalOf({ sessions: [last], seen: { recap_session: null, months: ["2026-05"], pause_answered: null, evening_offer: false } });
    await renderHome(root);
    const line = root.querySelector<HTMLButtonElement>(".tonight-recap-line")!;
    expect(line.textContent).toBe("Last session \u00b7 yesterday \u00b7 Rust \u00b7 level 1 \u00b7 42 min \u00b7 2 steps");
    line.click();
    const pop = root.querySelector(".tonight-popover .recap")!;
    expect(pop.querySelector(".recap-win")!.textContent).toBe("Rust \u00b7 level 1");
    // The one-time offer: shown once, and marked as shown.
    expect(pop.querySelector(".recap-offer")!.textContent).toBe("Remind me at a set time");
    expect(calls("journal_seen")).toEqual([{ kind: "evening_offer", key: "" }]);
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    expect(root.querySelector(".tonight-popover")).toBeNull();
    line.click();
    expect(root.querySelector(".tonight-popover .recap-offer")).toBeNull();
    // Close marks the session seen and the row goes.
    root.querySelector<HTMLButtonElement>(".tonight-recap-close")!.click();
    expect(calls("journal_seen").at(-1)).toEqual({ kind: "recap", key: String(last.start) });
    expect(root.querySelector(".tonight-recap")).toBeNull();
    expect(root.querySelector(".tonight-label")).not.toBeNull();
  });
  it("leaves the evening offer out when the evening prompt is on", async () => {
    vi.setSystemTime(at(6, 4, 20));
    motivation = { ...MOTIVATION_DEFAULTS, evening: true };
    journal = journalOf({ sessions: [worked(at(6, 3))], seen: { recap_session: null, months: ["2026-05"], pause_answered: null, evening_offer: false } });
    await renderHome(root);
    root.querySelector<HTMLButtonElement>(".tonight-recap-line")!.click();
    expect(root.querySelector(".recap-offer")).toBeNull();
    expect(calls("journal_seen")).toEqual([]);
  });
  it("has at most 5 rows above the button and 1 below, with row 5 on one line", async () => {
    // Worst case: Monday 1 June, an unseen recap from Sunday, a finish line, and May's summary due.
    vi.setSystemTime(at(6, 1, 19, 30));
    document.head.append(Object.assign(document.createElement("style"), { textContent: readFileSync(join(process.cwd(), "src/styles.css"), "utf8") }));
    journal = journalOf({ sessions: [worked(at(5, 31))] });
    await renderHome(root);
    const { above, below } = rowsAround();
    expect(above.map((r) => r.classList[1])).toEqual(["tonight-label", "tonight-recap", "tonight-head", "tonight-step", "tonight-progress"]);
    // The month line waits while the recap shows.
    expect(below.map((r) => r.classList[1])).toEqual(["tonight-week"]);
    expect(root.querySelector(".tonight-bar-label")!.textContent).toContain("2 steps to finish");
    const label = root.querySelector<HTMLElement>(".tonight-bar-label")!;
    expect(getComputedStyle(label).whiteSpace).toBe("nowrap");
    expect(getComputedStyle(label).textOverflow).toBe("ellipsis");
    expect(label.title).toBe(label.textContent);
    expect(getComputedStyle(root.querySelector(".tonight-step")!).whiteSpace).toBe("nowrap");
  });
  it("shows last month's line in place of the week row in the first 7 days, until seen", async () => {
    vi.setSystemTime(at(6, 3, 19, 30));
    journal = journalOf({ sessions: [worked(at(5, 20)), worked(at(5, 31))], seen: { recap_session: at(5, 31), months: [], pause_answered: null, evening_offer: false } });
    await renderHome(root);
    const month = root.querySelector(".tonight-month")!;
    expect(month.querySelector(".tonight-month-text")!.textContent).toBe("Your May: 2 evenings");
    expect([...month.querySelectorAll("button")].map((b) => b.textContent)).toEqual(["See May", ""]);
    expect(root.querySelector(".tonight-week")).toBeNull();
    root.querySelector<HTMLButtonElement>(".tonight-month-close")!.click();
    expect(calls("journal_seen")).toEqual([{ kind: "month", key: "2026-05" }]);
    expect(root.querySelector(".tonight-month")).toBeNull();
    expect(root.querySelector(".tonight-week")).not.toBeNull();
    await flush();
  });
  it("has no month line after the 7th or once the month was opened", async () => {
    vi.setSystemTime(at(6, 8, 19, 30));
    journal = journalOf({ sessions: [worked(at(5, 20))], seen: { recap_session: at(5, 20), months: [], pause_answered: null, evening_offer: false } });
    await renderHome(root);
    expect(root.querySelector(".tonight-month")).toBeNull();
    root.replaceChildren();
    resetJournalForTests();
    vi.setSystemTime(at(6, 2, 19, 30));
    journal = journalOf({ sessions: [worked(at(5, 20))], seen: { recap_session: at(5, 20), months: ["2026-05"], pause_answered: null, evening_offer: false } });
    await renderHome(root);
    expect(root.querySelector(".tonight-month")).toBeNull();
  });
  it("links Built N in the strip to Progress", async () => {
    vi.setSystemTime(at(6, 4, 20));
    const entry = (key: string, hidden: boolean) => ({ key, kind: "program" as const, title: key, activity: null, created: 1, updated: 1, backfilled: false, hidden, output: null, code: null, files: [], excerpt: null, photo: null, link: null, note: null });
    journal = journalOf({ built: [entry("a", false), entry("b", true), entry("c", false)] });
    await renderHome(root);
    const link = root.querySelector<HTMLAnchorElement>(".home-strip a")!;
    expect(link.textContent).toBe("Built 2");
    expect(link.getAttribute("href")).toBe("#/progress");
    expect(root.querySelector(".home-strip")!.textContent).toBe("Steps done 3 \u00b7 Pages read 0 \u00b7 Activities finished 0 \u00b7 Built 2");
  });
  it("still renders when the journal cannot be read", async () => {
    vi.setSystemTime(at(6, 4, 20));
    const base = invoke.getMockImplementation()!;
    invoke.mockImplementation(async (cmd: string, args?: Record<string, unknown>) => {
      if (cmd === "journal_get" || cmd === "get_settings") throw new Error("not available");
      return base(cmd, args);
    });
    await renderHome(root);
    expect(root.querySelector(".tonight-go")!.textContent).toBe("Continue step 4");
    expect(root.querySelector(".tonight-week .week-label")!.textContent).toBe("This week");
  });
});
describe("Home with courses", () => {
  const withCourses = () => {
    const base = invoke.getMockImplementation()!;
    invoke.mockImplementation(async (cmd: string, args?: Record<string, unknown>) => (cmd === "get_catalog" ? courseCatalog : base(cmd, args)));
  };
  const withSingle = (v: ProgressView): ProgressView => ({ ...v, progress: { ...v.progress, setup_done: { ...v.progress.setup_done, "net-1": "/x" } } });
  const ids = (sel: string) => [...root.querySelectorAll<HTMLElement>(sel)].map((el) => el.dataset.course ?? el.dataset.id);
  it("Tonight resumes the current chapter; Try next shows a course as the course, never a later part", async () => {
    vi.setSystemTime(at(6, 4, 20));
    withCourses();
    view = withSingle(midCourse());
    stored = { version: 1, pages: {}, activities: { ch3: state({ current_step: 2, done_steps: [1], updated: 9 }), "net-1": state({ updated: 3 }) } };
    await renderHome(root);
    expect(root.querySelector(".tonight-title")?.textContent).toBe("The Rust Book, chapter 3: Common Programming Concepts");
    expect(root.querySelector(".tonight-go")?.textContent).toBe("Continue step 2");
    expect(ids(".continue-list li")).toEqual(["net-1"]);
    const course = root.querySelector<HTMLElement>('.try-next [data-course="javascript-with-node"]')!;
    expect(course.querySelector("h3")?.textContent).toBe("JavaScript with Node");
    expect(course.querySelector(".meta")?.textContent).toBe("Beginner \u00b7 2 parts");
    expect(course.dataset.id).toBe("js1");
    expect(ids(".try-next .card").some((id) => /^ch|^js2$|^rl2$/.test(id ?? ""))).toBe(false);
  });
  it("after a chapter is finished, Tonight starts the next one ahead of an older single", async () => {
    vi.setSystemTime(at(6, 4, 20));
    withCourses();
    view = withSingle(afterChapter3());
    stored = { version: 1, pages: {}, activities: { ch3: state({ done_steps: [1, 2, 3, 4], updated: 50 }), "net-1": state({ updated: 10 }) } };
    await renderHome(root);
    expect(root.querySelector(".tonight-title")?.textContent).toBe("The Rust Book, chapter 4: Understanding Ownership");
    expect(root.querySelector(".tonight-go")?.textContent).toBe("Start chapter 4");
    root.querySelector<HTMLButtonElement>(".tonight-go")!.click();
    await vi.waitFor(() => expect(window.location.hash).toBe("#/workbench/ch4"));
  });
  it("a chapter not set up yet has a Continue row with an empty bar and its first step; Recently unlocked leaves it out", async () => {
    vi.setSystemTime(at(6, 4, 20));
    withCourses();
    view = withSingle(afterChapter3());
    stored = { version: 1, pages: {}, activities: { ch3: state({ done_steps: [1, 2, 3, 4], updated: 5 }), "net-1": state({ updated: 99 }) } };
    await renderHome(root);
    expect(root.querySelector(".tonight-title")?.textContent).toBe("Fetch a web page with a socket");
    const row = root.querySelector<HTMLElement>('.continue-list li[data-id="ch4"]')!;
    expect(row.querySelector(".continue-title")?.textContent).toBe("The Rust Book, chapter 4: Understanding Ownership");
    expect(row.querySelector(".continue-next")?.textContent).toBe("4 steps \u00b7 1 evening \u00b7 Next: Read the page.");
    expect(row.querySelector(".fill-bar")?.getAttribute("aria-valuenow")).toBe("0");
    expect(ids(".recently-unlocked .card")).not.toContain("ch4");
    expect(root.querySelectorAll('[data-id="ch4"]')).toHaveLength(1);
  });
});
