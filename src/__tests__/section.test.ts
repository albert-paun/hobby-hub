import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const invoke = vi.hoisted(() => vi.fn());
const openUrl = vi.hoisted(() => vi.fn(() => Promise.resolve()));
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl }));
import type { ActivityState, Catalog, Learning, ProgressView } from "../api";
import { resetLearningForTests } from "../learning";
import { FILTER_MIN_ENTRIES, renderSection, resetFiltersForTests } from "../views/section";
import { courseCatalog, courseIndex, courseProgressView, midCourse } from "./fixtures";
let root: HTMLElement;
let catalog: Catalog;
let view: ProgressView;
let stored: Learning;
const state = (more: Partial<ActivityState>): ActivityState => ({ current_step: 0, done_steps: [], visited_steps: [], last_url: null, updated: 1, ...more });
beforeEach(() => {
  root = document.createElement("main");
  document.body.append(root);
  localStorage.clear();
  resetLearningForTests();
  resetFiltersForTests();
  catalog = courseCatalog;
  view = midCourse();
  stored = { version: 1, pages: {}, activities: { ch3: state({ current_step: 2, done_steps: [1], updated: 5 }) } };
  invoke.mockReset();
  invoke.mockImplementation(async (cmd: string) => {
    switch (cmd) {
      case "get_catalog":
        return catalog;
      case "get_progress":
        return view;
      case "learning_get":
      case "learning_import":
        return structuredClone(stored);
      case "content_index":
        return courseIndex;
      case "learning_set_activity":
        return state({ current_step: 2 });
      default:
        throw new Error(`unexpected command ${cmd}`);
    }
  });
});
afterEach(() => root.remove());
const card = (id: string) => root.querySelector<HTMLElement>(`[data-course="${id}"]`)!;
const headings = () => [...root.querySelectorAll(".track h2")].map((h) => h.textContent);
const search = () => root.querySelector<HTMLInputElement>(".section-filter input[type=search]")!;
const type = (text: string) => {
  search().value = text;
  search().dispatchEvent(new Event("input"));
};
const status = (label: string) => [...root.querySelectorAll<HTMLButtonElement>(".section-filter .segment")].find((b) => b.textContent === label)!.click();
describe("a section page with courses", () => {
  it("shows one card per course with its Now and Next lines, and no later chapter", async () => {
    await renderSection(root, "coding");
    expect(root.querySelectorAll('[data-course="the-rust-book"]')).toHaveLength(1);
    // Parts are never cards of their own.
    expect(root.querySelector('[data-id="ch3"]')).toBeNull();
    const book = card("the-rust-book");
    expect(book.querySelector("h3 a")?.getAttribute("href")).toBe("#/coding/the-rust-book");
    expect(book.querySelector(".meta")?.textContent).toBe("Beginner · 5 chapters");
    expect(book.querySelector(".course-progress-label")?.textContent).toBe("2 of 5 chapters finished");
    expect(book.querySelector(".course-now")?.textContent).toBe("Chapter 3: Common Programming Concepts");
    expect(book.querySelector(".course-step")?.textContent).toBe("Step 2 of 4 · Type the listing.");
    expect(book.querySelector(".course-step")?.getAttribute("title")).toBe("Step 2 of 4 · Type the listing.");
    const next = book.querySelector(".course-next")!;
    expect(next.textContent).toBe("Chapter 4: Understanding Ownership · after chapter 3");
    expect(next.querySelector("svg")).not.toBeNull();
    expect(book.querySelector(".course-next-build")?.textContent).toBe("What you'll build: Strings that move and borrow");
    expect([...book.querySelectorAll("button, a.btn")].map((b) => b.textContent)).toEqual(["Continue", "All 5 chapters"]);
    // Started: the blurb gives way to the bar and the step.
    expect(book.querySelector(".blurb")).toBeNull();
    expect(root.textContent).not.toContain("Using Structs");
  });
  it("Continue saves the step to resume and opens the current chapter", async () => {
    await renderSection(root, "coding");
    card("the-rust-book").querySelector<HTMLButtonElement>(".course-go")!.click();
    await vi.waitFor(() => expect(window.location.hash).toBe("#/workbench/ch3"));
    expect(invoke).toHaveBeenCalledWith("learning_set_activity", { id: "ch3", patch: { current_step: 2 } });
  });
  it("a chapter that is open but not set up says how long it is and starts", async () => {
    view = courseProgressView({ completed: ["ch1", "ch2", "ch3"], setup_done: { ch1: "/x", ch2: "/x", ch3: "/x" } });
    await renderSection(root, "coding");
    const book = card("the-rust-book");
    expect(book.querySelector(".course-now")?.textContent).toBe("Chapter 4: Understanding Ownership");
    expect(book.querySelector(".course-step")?.textContent).toBe("4 steps · 1 evening");
    expect(book.querySelector(".course-go")?.textContent).toBe("Start");
  });
  it("a locked course shows its blurb, what part 1 builds, the lock and the way to all parts", async () => {
    await renderSection(root, "coding");
    const rl = card("rustlings-exercises");
    expect(rl.classList.contains("locked")).toBe(true);
    expect(rl.querySelector(".blurb")?.textContent).toBe("Small exercises that fix broken Rust.");
    expect(rl.querySelector(".preview")?.textContent).toBe("What you'll build: The first exercises, fixed");
    expect(rl.querySelector(".lock")?.textContent).toBe("Unlocks at 40 points · 10 to go");
    expect(rl.querySelectorAll("button")).toHaveLength(0);
    expect(rl.querySelector<HTMLAnchorElement>(".course-all")?.textContent).toBe("All 2 parts");
    expect(rl.querySelector<HTMLAnchorElement>(".course-all")?.getAttribute("href")).toBe("#/coding/rustlings-exercises");
  });
  it("a course not started shows where it starts", async () => {
    await renderSection(root, "coding");
    const js = card("javascript-with-node");
    expect(js.querySelector(".course-now")?.textContent).toBe("Start with Part 1: Basics");
    expect(js.querySelector(".course-go")?.textContent).toBe("Start");
  });
  it("a finished course shows the full bar and its first continuation", async () => {
    view = courseProgressView({ completed: ["ch1", "ch2", "ch3", "ch4", "ch5"] });
    await renderSection(root, "coding");
    const book = card("the-rust-book");
    expect(book.classList.contains("is-done")).toBe(true);
    expect(book.querySelector(".course-progress-label")?.textContent).toBe("All 5 chapters finished");
    expect(book.querySelector(".course-progress-label svg")).not.toBeNull();
    expect(book.querySelector(".keep-going")?.textContent).toBe("Keep going: Rust by Example");
    book.querySelector<HTMLButtonElement>(".keep-going button")!.click();
    expect(openUrl).toHaveBeenCalledWith("https://example.com/rust-by-example");
  });
  it("sets show only on tracks with no course", async () => {
    await renderSection(root, "coding");
    const track = (name: string) => [...root.querySelectorAll<HTMLElement>(".track")].find((t) => t.querySelector("h2")?.textContent === name)!;
    expect(track("Rust").querySelector(".track-set")).toBeNull();
    // A course and a single: no set either.
    expect(track("JavaScript").querySelector(".track-set")).toBeNull();
    expect(track("AI from scratch").querySelector(".track-set")?.textContent).toBe("0 of 2 finished");
  });
  it("a single shows its blurb until started, and its continuation once finished", async () => {
    view = courseProgressView({ completed: ["node-web-server"], setup_done: { "net-1": "/x" } });
    await renderSection(root, "coding");
    const single = (id: string) => root.querySelector<HTMLElement>(`[data-id="${id}"]`)!;
    expect(single("net-2").querySelector(".blurb")).not.toBeNull();
    expect(single("net-1").querySelector(".blurb")).toBeNull();
    expect(single("node-web-server").querySelector(".keep-going")?.textContent).toBe("Keep going: Node's HTTP docs");
  });
});
describe("the filter", () => {
  it("is there only on sections with 10 or more entries", async () => {
    expect(FILTER_MIN_ENTRIES).toBe(10);
    await renderSection(root, "coding");
    expect(search().placeholder).toBe("Filter courses and projects");
    expect(search().getAttribute("aria-label")).toBe("Filter courses and projects");
    expect(search().maxLength).toBe(80);
    expect([...root.querySelectorAll(".section-filter .segment")].map((b) => b.textContent)).toEqual(["All", "In progress", "Not started", "Finished"]);
    await renderSection(root, "homelab");
    expect(root.querySelector(".section-filter")).toBeNull();
    expect(headings()).toEqual(["Network", "Services"]);
  });
  it("finds a chapter by its title, names it on the card and hides the other tracks", async () => {
    await renderSection(root, "coding");
    type("ownership");
    expect(headings()).toEqual(["Rust"]);
    const book = card("the-rust-book");
    expect(book.querySelector(".course-match")?.textContent).toBe("Matches Chapter 4: Understanding Ownership");
    expect(book.querySelector(".course-match a")?.getAttribute("href")).toBe("#/coding/the-rust-book");
    // Rustlings' part 2 matches too.
    expect(card("rustlings-exercises").querySelector(".course-match")?.textContent).toBe("Matches Part 2: Ownership drills");
    expect(root.querySelector(".filter-count")?.textContent).toBe("2 of 11 shown");
  });
  it("Finished with nothing finished shows the empty message, and Clear restores everything", async () => {
    await renderSection(root, "coding");
    type("rust");
    status("Finished");
    expect(root.querySelectorAll(".card")).toHaveLength(0);
    expect(root.querySelector(".filter-count")?.textContent).toBe('Nothing matches "rust".');
    root.querySelector<HTMLButtonElement>(".filter-clear")!.click();
    expect(search().value).toBe("");
    expect(root.querySelector(".filter-summary")?.hasAttribute("hidden")).toBe(true);
    expect(root.querySelectorAll(".card")).toHaveLength(11);
    expect(root.querySelector('.segment[aria-pressed="true"]')?.textContent).toBe("All");
  });
  it("Escape clears the field", async () => {
    await renderSection(root, "coding");
    type("flask");
    expect(root.querySelectorAll(".card")).toHaveLength(1);
    search().dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    expect(search().value).toBe("");
    expect(root.querySelectorAll(".card")).toHaveLength(11);
  });
  it("In progress and Not started split the entries; open ones come before locked ones", async () => {
    await renderSection(root, "coding");
    status("In progress");
    expect([...root.querySelectorAll<HTMLElement>(".card")].map((c) => c.dataset.course ?? c.dataset.id)).toEqual(["the-rust-book"]);
    status("Not started");
    const rust = [...root.querySelectorAll<HTMLElement>(".track")][0];
    expect(rust.querySelector("h2")?.textContent).toBe("Rust");
    expect([...rust.querySelectorAll<HTMLElement>(".card")].map((c) => c.dataset.course)).toEqual(["rustlings-exercises"]);
    const ai = [...root.querySelectorAll<HTMLElement>(".track")].find((t) => t.querySelector("h2")?.textContent === "AI from scratch")!;
    // ai-1 is first in the catalog but locked.
    expect([...ai.querySelectorAll<HTMLElement>(".card")].map((c) => c.dataset.id)).toEqual(["ai-2", "ai-1"]);
  });
  it("keeps the filter for the session when the page is drawn again", async () => {
    await renderSection(root, "coding");
    type("socket");
    await renderSection(root, "coding");
    expect(search().value).toBe("socket");
    expect(root.querySelectorAll(".card")).toHaveLength(1);
  });
});
describe("a section with one track", () => {
  it("shows no track heading, and its courses as cards", async () => {
    view = courseProgressView();
    await renderSection(root, "nand2tetris");
    expect(headings()).toEqual([]);
    expect([...root.querySelectorAll<HTMLElement>(".card")].map((c) => c.dataset.course)).toEqual(["part-1", "part-2"]);
    expect(card("part-1").querySelector(".meta")?.textContent).toBe("Beginner · 2 projects");
    expect(card("part-2").querySelector(".lock")?.textContent).toBe("Unlocks when you finish Nand2Tetris, project 2: Boolean arithmetic");
  });
});
describe("the Coding page of the shipped catalog", () => {
  beforeEach(async () => {
    // The raw file, with its courses as written (no derived Activity.course).
    catalog = (await import("../../src-tauri/catalog/activities.json")).default as unknown as Catalog;
    const completed = ["rust-book", "rust-guessing-game"];
    const points = 30;
    view = {
      progress: { ...courseProgressView().progress, completed, setup_done: { "rust-book": "/home/me/HobbyHub/activities/rust-book", "rust-guessing-game": "/home/me/HobbyHub/activities/rust-guessing-game", "rust-book-ch3": "/home/me/HobbyHub/activities/rust-book" } },
      points,
      unlocked: catalog.activities.filter((a) => a.unlock_points <= points && (!a.after || completed.includes(a.after))).map((a) => a.id),
    };
    stored = { version: 1, pages: {}, activities: { "rust-book-ch3": state({ current_step: 2, done_steps: [1, 5], updated: 5 }) } };
  });
  it("shows the Rust Book as one card at chapter 3, with chapter 4 next and nothing later", async () => {
    await renderSection(root, "coding");
    expect(root.querySelectorAll('[data-course="the-rust-book"]')).toHaveLength(1);
    expect(root.querySelector('[data-id="rust-book-ch4"]')).toBeNull();
    const book = card("the-rust-book");
    expect(book.querySelector(".course-progress-label")?.textContent).toBe("2 of 21 chapters finished");
    expect(book.querySelector(".course-now")?.textContent).toBe("Chapter 3: Common Programming Concepts");
    const next = book.querySelector(".course-next")!;
    expect(next.textContent).toBe("Chapter 4: Understanding Ownership · after chapter 3");
    expect(next.querySelector("svg")).not.toBeNull();
    expect(root.textContent).not.toContain("Chapter 5");
    expect(root.textContent).not.toContain("Using Structs to Structure Related Data");
    expect(root.querySelector(".section-filter")).not.toBeNull();
    const rust = [...root.querySelectorAll<HTMLElement>(".track")].find((t) => t.querySelector("h2")?.textContent === "Rust")!;
    expect(rust.querySelector(".track-set")).toBeNull();
  });
  it("finds chapter 4 by its title and hides the tracks with no match", async () => {
    await renderSection(root, "coding");
    const all = headings();
    expect(all.length).toBeGreaterThan(1);
    type("ownership");
    expect(headings()).toEqual(["Rust"]);
    expect(card("the-rust-book").querySelector(".course-match")?.textContent).toBe("Matches Chapter 4: Understanding Ownership");
  });
  it("finds chapter 12 by the minigrep it builds", async () => {
    await renderSection(root, "coding");
    type("minigrep");
    expect([...root.querySelectorAll<HTMLElement>(".card")].map((c) => c.dataset.course ?? c.dataset.id)).toEqual(["the-rust-book"]);
    expect(card("the-rust-book").querySelector(".course-match")?.textContent).toBe("Matches Chapter 12: An I/O Project: Building a Command Line Program");
  });
  it("Finished with finished chapters but no finished course points to the course pages", async () => {
    await renderSection(root, "coding");
    status("Finished");
    expect(root.querySelectorAll(".card")).toHaveLength(0);
    expect(root.querySelector(".filter-count")?.textContent).toBe("No finished courses yet. Finished chapters are on each course page.");
  });
});
