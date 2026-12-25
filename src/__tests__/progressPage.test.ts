import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const zone = process.env.TZ;
process.env.TZ = "Europe/Berlin";
const invoke = vi.hoisted(() => vi.fn());
const open = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn(() => Promise.resolve()) }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open }));
import { MOTIVATION_DEFAULTS, type BuiltEntry, type Journal, type Learning, type Motivation, type ProgressView } from "../api";
import { resetJournalForTests } from "../journal";
import { resetLearningForTests } from "../learning";
import { recordsSetIn, renderMonth } from "../views/month";
import { BUILT_EMPTY, excerptLines, RECORDS_EMPTY, renderProgress } from "../views/progress";
import { courseCatalog, courseIndex, courseProgressView, journalOf, progressView, session, skillCatalog } from "./fixtures";

let root: HTMLElement;
let journal: Journal;
let learningData: Learning;
let view: ProgressView;
let motivation: Motivation;
const at = (m: number, d: number, hh = 20) => new Date(2026, m - 1, d, hh).getTime();
const entry = (more: Partial<BuiltEntry>): BuiltEntry => ({
  key: "rust-book",
  kind: "program",
  title: "Rust, chapters 1 to 3",
  activity: "rust-book",
  created: at(5, 12),
  updated: at(5, 12),
  backfilled: false,
  hidden: false,
  output: null,
  code: null,
  files: [],
  excerpt: null,
  photo: null,
  link: null,
  note: null,
  ...more,
});
const calls = (cmd: string) => invoke.mock.calls.filter(([c]) => c === cmd).map(([, a]) => a);
const flush = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(at(6, 10, 20));
  root = document.createElement("main");
  document.body.append(root);
  resetJournalForTests();
  resetLearningForTests();
  localStorage.clear();
  open.mockReset();
  journal = journalOf();
  learningData = { version: 1, pages: {}, activities: {} };
  view = progressView({ completed: ["rust-book"], setup_done: { "rust-book": "/x" } });
  motivation = { ...MOTIVATION_DEFAULTS };
  invoke.mockReset();
  invoke.mockImplementation(async (cmd: string, args?: Record<string, unknown>) => {
    const key = String(args?.key);
    const update = (patch: Partial<BuiltEntry>) => {
      journal = { ...journal, built: journal.built.map((b) => (b.key === key ? { ...b, ...patch } : b)) };
      return journal.built.find((b) => b.key === key);
    };
    switch (cmd) {
      case "get_catalog":
        return skillCatalog;
      case "get_progress":
        return view;
      case "learning_get":
      case "learning_import":
        return structuredClone(learningData);
      case "content_index":
        return courseIndex;
      case "journal_get":
      case "journal_seen":
        return structuredClone(journal);
      case "get_settings":
        return { motivation };
      case "built_photo":
        return "data:image/jpeg;base64,AAAA";
      case "built_set_photo":
        return update({ photo: "0123456789abcdef.jpg" });
      case "built_set_link":
        return update({ link: (args?.url as string | null) ?? null });
      case "built_set_note":
        return update({ note: String(args?.note) });
      case "built_hide":
        return update({ hidden: true });
      default:
        throw new Error(`unexpected command ${cmd}`);
    }
  });
});
afterEach(() => {
  root.remove();
  vi.useRealTimers();
});
afterAll(() => {
  if (zone === undefined) delete process.env.TZ;
  else process.env.TZ = zone;
});

describe("the Progress page", () => {
  it("shows empty states, and the skills not started on one line", async () => {
    view = progressView({ completed: [] });
    await renderProgress(root);
    expect(root.querySelector("h1")!.textContent).toBe("Progress");
    expect([...root.querySelectorAll("h2")].map((h) => h.textContent)).toEqual(["Built", "Skills", "Records"]);
    expect(root.querySelector(".built p")!.textContent).toBe(BUILT_EMPTY);
    expect(root.querySelector(".records p")!.textContent).toBe(RECORDS_EMPTY);
    expect(root.querySelector(".skill-list")).toBeNull();
    expect(root.querySelector(".skills-later")!.textContent).toBe("Not started: Rust, Puzzles, Writing");
  });
  it("lists what was built, newest first, never a removed entry, with what was captured", async () => {
    journal = journalOf({
      built: [
        entry({ key: "rust-book", created: at(5, 12), output: "1\n4\n9", code: { path: "src/main.rs", text: "fn main() {}", truncated: false } }),
        entry({ key: "bandit", activity: "bandit", kind: "other", title: "Bandit notes", created: at(6, 2), excerpt: "Level 0: ssh in." }),
        entry({ key: "old", activity: null, title: "Gone", hidden: true }),
        entry({ key: "writing:on-cities", activity: null, kind: "essay", title: "On Cities", created: at(4, 1), backfilled: true, words: 1240, excerpt: "Cities are big." }),
        entry({ key: "repair-01-safety", activity: "repair-01-safety", kind: "device", title: "First repair", created: at(6, 5), files: ["Not.hdl", "And.hdl"] }),
      ],
    });
    await renderProgress(root);
    const cards = [...root.querySelectorAll<HTMLElement>(".built-card")];
    expect(cards.map((c) => c.dataset.key)).toEqual(["repair-01-safety", "bandit", "rust-book", "writing:on-cities"]);
    const rust = cards[2];
    expect(rust.querySelector(".built-meta")!.textContent).toBe("Program \u00b7 12 May");
    expect(rust.querySelector(".built-output")!.textContent).toBe("1\n4\n9");
    expect(rust.querySelector(".built-code summary")!.textContent).toBe("src/main.rs");
    expect(cards[3].querySelector(".built-meta")!.textContent).toBe("Essay \u00b7 Before March 2026 \u00b7 1240 words");
    expect(cards[1].querySelector(".built-excerpt")!.textContent).toBe("Level 0: ssh in.");
    expect(cards[0].querySelector(".built-files")!.textContent).toBe("Not.hdl \u00b7 And.hdl");
    // A repair asks for a photo; the others do not.
    expect([...cards[0].querySelectorAll(".built-actions .btn")].map((b) => b.textContent)).toEqual(["Add a photo"]);
    expect(rust.querySelectorAll(".built-actions .btn")).toHaveLength(0);
    // No primary buttons on the page.
    expect(root.querySelectorAll(".btn-primary")).toHaveLength(0);
  });
  it("shows the authored summary when nothing was captured", async () => {
    journal = journalOf({ built: [entry({ key: "bandit", activity: "bandit", kind: "other", title: "Bandit" })] });
    await renderProgress(root);
    expect(root.querySelector(".built-summary")!.textContent).toBe("What OverTheWire Bandit makes.");
  });
  it("adds a photo, a link and a note, and removes an entry after one confirmation", async () => {
    journal = journalOf({ built: [entry({ key: "repair-01-safety", activity: "repair-01-safety", kind: "device", title: "First repair" })] });
    await renderProgress(root);
    const card = () => root.querySelector<HTMLElement>(".built-card")!;
    open.mockResolvedValueOnce("/home/me/photos/fan.png");
    card().querySelector<HTMLButtonElement>(".built-actions .btn")!.click();
    await vi.waitFor(() => expect(card().querySelector<HTMLImageElement>(".built-photo")?.getAttribute("src")).toBe("data:image/jpeg;base64,AAAA"));
    expect(calls("built_set_photo")).toEqual([{ key: "repair-01-safety", path: "/home/me/photos/fan.png" }]);
    // The menu has the rest.
    card().querySelector<HTMLButtonElement>(".built-more")!.click();
    expect([...card().querySelectorAll(".built-menu-item")].map((b) => b.textContent)).toEqual(["Replace photo", "Add a link", "Add a note", "Remove from Built"]);
    [...card().querySelectorAll<HTMLButtonElement>(".built-menu-item")][1].click();
    const input = card().querySelector<HTMLInputElement>(".built-edit input")!;
    input.value = "http://example.com/";
    card().querySelector<HTMLFormElement>(".built-edit")!.dispatchEvent(new Event("submit", { cancelable: true }));
    await flush();
    expect(card().querySelector(".card-status")!.textContent).toBe("Use a link that starts with https://");
    input.value = "https://example.com/fan";
    card().querySelector<HTMLFormElement>(".built-edit")!.dispatchEvent(new Event("submit", { cancelable: true }));
    await vi.waitFor(() => expect(card().querySelector(".built-link")!.textContent).toBe("example.com"));
    card().querySelector<HTMLButtonElement>(".built-more")!.click();
    [...card().querySelectorAll<HTMLButtonElement>(".built-menu-item")][2].click();
    card().querySelector<HTMLTextAreaElement>(".built-edit textarea")!.value = "The fan was full of dust.";
    card().querySelector<HTMLFormElement>(".built-edit")!.dispatchEvent(new Event("submit", { cancelable: true }));
    await vi.waitFor(() => expect(card().querySelector(".built-note")!.textContent).toBe("The fan was full of dust."));
    card().querySelector<HTMLButtonElement>(".built-more")!.click();
    [...card().querySelectorAll<HTMLButtonElement>(".built-menu-item")][3].click();
    expect(card().querySelector(".built-confirm")!.textContent).toBe("Remove First repair from Built?RemoveCancel");
    [...card().querySelectorAll<HTMLButtonElement>(".built-confirm button")][0].click();
    await vi.waitFor(() => expect(root.querySelector(".built-card")).toBeNull());
    expect(calls("built_hide")).toEqual([{ key: "repair-01-safety" }]);
  });
  it("lists ideas revealed so far", async () => {
    journal = journalOf({ extras: { "rust-book/fib": { revealed: at(6, 1), done: false }, "rust-book/temps": { revealed: at(6, 1), done: false } } });
    await renderProgress(root);
    expect(root.querySelector(".built-ideas")!.textContent).toBe("Ideas you can build now: The nth Fibonacci number");
  });
  it("shows started skills with their level, distance and next level, expanding in place", async () => {
    await renderProgress(root);
    const rows = [...root.querySelectorAll<HTMLElement>(".progress-skill")];
    expect(rows).toHaveLength(1);
    const summary = rows[0].querySelector<HTMLButtonElement>(".progress-skill-summary")!;
    expect(summary.querySelector(".progress-skill-name")!.textContent).toBe("Rust");
    expect(summary.querySelector(".progress-skill-level")!.textContent).toBe("Level 2");
    expect(summary.querySelector(".progress-skill-distance")!.textContent).toBe("4 steps to level 3");
    expect(summary.querySelector(".progress-skill-can")!.textContent).toBe("Level 3: Build a small app");
    expect(rows[0].querySelector<HTMLElement>(".progress-skill-detail")!.hidden).toBe(true);
    summary.click();
    expect(summary.getAttribute("aria-expanded")).toBe("true");
    expect([...rows[0].querySelectorAll(".skill-level-row")].map((r) => r.className)).toEqual(["skill-level-row reached", "skill-level-row reached", "skill-level-row next"]);
    expect([...rows[0].querySelectorAll(".skill-activities li")].map((l) => l.textContent)).toEqual(["The Rust Book, chapters 1-3Finished"]);
    expect(root.querySelector(".skills-later")!.textContent).toBe("Not started: Puzzles, Writing");
    // Levels have numbers, never titles; no gains as "+N".
    expect(root.textContent).not.toMatch(/\+\d/);
  });
  it("shows records and months", async () => {
    journal = journalOf({
      sessions: [
        session({ start: at(5, 4), end: at(5, 4, 21), active_min: 85, steps: { "rust-book": 3 }, pages: ["a", "b"] }),
        session({ start: at(5, 5), end: at(5, 5, 21), active_min: 20, steps: { "rust-book": 1 } }),
        session({ start: at(6, 2), end: at(6, 2, 21), active_min: 30, steps: { "rust-book": 1 } }),
      ],
      built: [entry({ created: at(6, 2) })],
    });
    await renderProgress(root);
    expect([...root.querySelectorAll(".record")].map((r) => [r.querySelector("dt")!.textContent, r.querySelector("dd")!.textContent])).toEqual([
      ["Best week", "2 evenings \u00b7 week of 4 May"],
      ["Most pages in an evening", "2 \u00b7 4 May"],
      ["Longest working session", "1 h 25 min \u00b7 4 May"],
    ]);
    const months = [...root.querySelectorAll<HTMLElement>(".month-row")];
    expect(months.map((m) => [m.querySelector(".month-name")!.textContent, m.querySelector(".month-stats")!.textContent])).toEqual([
      ["June so far", "1 evening \u00b7 30 min \u00b7 1 step \u00b7 1 built"],
      ["May", "2 evenings \u00b7 1 h 45 min \u00b7 4 steps"],
    ]);
    expect(months[1].querySelector("a")!.getAttribute("href")).toBe("#/progress/2026-05");
    expect(months[1].querySelector("a")!.textContent).toBe("See May");
  });
});

describe("a month summary", () => {
  it("marks the month seen and says when it had no evenings", async () => {
    await renderMonth(root, "2026-02");
    expect(root.querySelector("h1")!.textContent).toBe("February 2026");
    expect(root.querySelector(".month-page > p.muted")!.textContent).toBe("No evenings in February 2026.");
    expect(root.querySelector<HTMLAnchorElement>(".month-back a")!.getAttribute("href")).toBe("#/progress");
    expect(calls("journal_seen")).toEqual([{ kind: "month", key: "2026-02" }]);
  });
  it("shows the numbers, what was built and finished, skills that moved, records and goals", async () => {
    view = progressView({ completed: ["rust-book", "bandit"], setup_done: { "rust-book": "/x" } });
    journal = journalOf({
      sessions: [
        session({ start: at(4, 28), end: at(4, 28, 21), active_min: 30, pages: ["x"], steps: { "rust-book": 1 } }),
        session({ start: at(5, 4), end: at(5, 4, 21), active_min: 60, steps: { "rust-book": 3 }, pages: ["a", "b"], finished: ["rust-book"] }),
        session({ start: at(5, 5), end: at(5, 5, 21), active_min: 30, steps: {}, finished: ["bandit"], checks: 1 }),
      ],
      built: [entry({ created: at(5, 4) }), entry({ key: "april", created: at(4, 28), title: "April thing" })],
      goals: { "2026-W19": 2 },
    });
    await renderMonth(root, "2026-05");
    expect(root.querySelector("h1")!.textContent).toBe("May 2026");
    expect([...root.querySelectorAll(".month-number")].map((n) => [n.querySelector(".month-label")!.textContent, n.querySelector(".month-value")!.textContent])).toEqual([
      ["Evenings", "2"],
      ["Time", "1 h 30 min"],
      ["Steps", "3"],
      ["Pages", "2"],
    ]);
    expect([...root.querySelectorAll<HTMLElement>(".built-card")].map((c) => c.dataset.key)).toEqual(["rust-book"]);
    expect([...root.querySelectorAll(".month-finished li")].map((l) => l.textContent)).toEqual(["The Rust Book, chapters 1-3Coding \u00b7 Rust: 1 of 1 finished", "OverTheWire BanditPuzzles \u00b7 Wargames: 1 of 1 finished"]);
    // Rust: no units when May started (its steps came in May), 5 at its end.
    expect([...root.querySelectorAll(".month-skill .month-skill-name")].map((s) => s.textContent)).toEqual(["Rust: level 2", "Puzzles: level 1"]);
    expect(root.querySelector(".month-records")!.textContent).toContain("New record: most pages in an evening (2)");
    expect(root.querySelector(".month-goals")!.textContent).toBe("Weekly goal met: 1 time");
    await flush();
  });
  it("states a record at its value when the month ended, not when it first fell", () => {
    const evening = (m: number, d: number) => session({ start: at(m, d), end: at(m, d, 21), active_min: 30, steps: { "rust-book": 1 } });
    // Two evenings in the week of 27 April; the next week passes it on its third and keeps going.
    const j = journalOf({ sessions: [evening(4, 27), evening(4, 28), evening(5, 4), evening(5, 5), evening(5, 6), evening(5, 7)] });
    expect(recordsSetIn(j, "2026-05")).toEqual(["New record: best week (4 evenings)"]);
  });
  it("says nothing about goals with Weekly rhythm off, and calls the current month so far", async () => {
    motivation = { ...MOTIVATION_DEFAULTS, weekly: false };
    journal = journalOf({ sessions: [session({ start: at(6, 1), end: at(6, 1, 21), steps: { "rust-book": 1 } }), session({ start: at(6, 2), end: at(6, 2, 21), steps: { "rust-book": 1 } })], goals: { "2026-W23": 1 } });
    await renderMonth(root, "2026-06");
    expect(root.querySelector("h1")!.textContent).toBe("June 2026 so far");
    expect(root.querySelector(".month-goals")).toBeNull();
    expect(root.textContent).not.toMatch(/goal/i);
  });
});

describe("with courses", () => {
  const withSkills = { ...courseCatalog, skills: [{ id: "rust", title: "Rust", tracks: ["coding/Rust", "coding/Networking"], activities: [], writing: false, levels: [{ at: 2, can: "Build and run a Cargo project" }, { at: 50, can: "Build a small app" }] }] };
  const withCatalog = () => {
    const base = invoke.getMockImplementation()!;
    invoke.mockImplementation(async (cmd: string, args?: Record<string, unknown>) => (cmd === "get_catalog" ? withSkills : base(cmd, args)));
  };
  it("a skill lists each course that feeds it, linking to its page, then the singles", async () => {
    withCatalog();
    view = courseProgressView({ completed: ["ch1", "ch2"], setup_done: { ch1: "/x" } });
    learningData = { version: 1, pages: {}, activities: { ch1: { current_step: 4, done_steps: [1, 2, 3, 4], visited_steps: [], last_url: null, updated: 1 } } };
    await renderProgress(root);
    const row = root.querySelector<HTMLElement>(".progress-skill")!;
    row.querySelector<HTMLButtonElement>(".progress-skill-summary")!.click();
    const items = [...row.querySelectorAll(".skill-activities li")];
    expect(items.map((l) => [l.firstElementChild!.textContent, l.lastElementChild!.textContent])).toEqual([
      ["The Rust Book", "2 of 5 chapters finished"],
      ["Rustlings", "0 of 2 parts finished"],
      ["Fetch a web page with a socket", "Not started"],
      ["A chat room", "Not started"],
      ["A DNS lookup by hand", "Not started"],
    ]);
    expect(items[0].querySelector("a")!.getAttribute("href")).toBe("#/coding/the-rust-book");
  });
  it("a month's finished part shows its course set; a single next to a course only its section", async () => {
    withCatalog();
    view = courseProgressView({ completed: ["ch1", "ch2", "ch3", "node-web-server", "net-1"] });
    journal = journalOf({ sessions: [session({ start: at(5, 4), end: at(5, 4, 21), active_min: 60, steps: { ch3: 2 }, finished: ["ch3", "node-web-server", "net-1"] })] });
    await renderMonth(root, "2026-05");
    expect([...root.querySelectorAll(".month-finished li")].map((l) => l.lastElementChild!.textContent)).toEqual([
      "Coding \u00b7 The Rust Book: 3 of 5 chapters finished",
      "Coding",
      "Coding \u00b7 Networking: 1 of 3 finished",
    ]);
    await flush();
  });
});
describe("Built previews of notes", () => {
  it("drop markdown markers, join wrapped items and never put an ellipsis after a stop", () => {
    const md = "## Challenge: a practice photo\n- **Clues I can see**: cars drive on the right,\n  a church tower.\n- *Answer*: the square, see [the map](https://example.com/).\n";
    expect(excerptLines(md)).toEqual([
      { text: "Challenge: a practice photo", heading: true },
      { text: "Clues I can see: cars drive on the right, a church tower.", heading: false },
      { text: "Answer: the square, see the map.", heading: false },
    ]);
    // Cut at a word with an ellipsis; a cut that ends a sentence keeps only its stop.
    expect(excerptLines("one two three four", 12)).toEqual([{ text: "one two\u2026", heading: false }]);
    expect(excerptLines("Ends here. More text", 12)).toEqual([{ text: "Ends here.", heading: false }]);
    expect(excerptLines("the roofs.\u2026")).toEqual([{ text: "the roofs.", heading: false }]);
    // A line that would be cut to a stub is left out; the one before ends the preview.
    expect(excerptLines("- Not: one Nand.\n- Or8Way: Or pairs, then pairs of pairs.", 20)).toEqual([{ text: "Not: one Nand.", heading: false }]);
  });
});
