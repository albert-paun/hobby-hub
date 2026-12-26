import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const invoke = vi.hoisted(() => vi.fn());
const openUrl = vi.hoisted(() => vi.fn(() => Promise.resolve()));
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl }));
import { PROGRESS_EVENT, type ActivityState, type Catalog, type Learning, type ProgressView } from "../api";
import { resetLearningForTests } from "../learning";
import { parseRoute } from "../router";
import { renderCourse } from "../views/course";
import { afterChapter3, afterTypeScript, courseCatalog, courseProgressView, midCourse, pathCatalog } from "./fixtures";
let root: HTMLElement;
let view: ProgressView;
let stored: Learning;
let catalog: Catalog;
const state = (more: Partial<ActivityState>): ActivityState => ({ current_step: 0, done_steps: [], visited_steps: [], last_url: null, updated: 1, ...more });
beforeEach(() => {
  root = document.createElement("main");
  document.body.append(root);
  localStorage.clear();
  resetLearningForTests();
  view = midCourse();
  catalog = courseCatalog;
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
      case "learning_set_activity":
        return state({ current_step: 2 });
      default:
        throw new Error(`unexpected command ${cmd}`);
    }
  });
});
afterEach(() => root.remove());
const rows = () =>
  [...root.querySelectorAll<HTMLElement>(".course-parts > li")].map((li) => [
    li.querySelector(".course-part-n")?.textContent,
    li.querySelector(".course-part-title")?.textContent,
    li.querySelector(".course-part-time")?.textContent,
    li.querySelector(".course-part-state")?.textContent,
  ]);
describe("the course page", () => {
  it("is the route #/{section}/{courseId}", () => {
    expect(parseRoute("#/coding/the-rust-book")).toEqual({ name: "coding", param: "the-rust-book" });
    expect(parseRoute("#/nand2tetris/part-2")).toEqual({ name: "nand2tetris", param: "part-2" });
    expect(parseRoute("#/coding/%E0%A4%A")).toEqual({ name: "coding" });
    expect(parseRoute("#/coding")).toEqual({ name: "coding" });
  });
  it("lists every chapter with its state, time and preview", async () => {
    await renderCourse(root, "coding", "the-rust-book");
    expect(root.querySelector(".back")?.getAttribute("href")).toBe("#/coding");
    expect(root.querySelector("h1")?.textContent).toBe("The Rust Book");
    expect(root.querySelector(".course-meta")?.textContent).toBe("Beginner · 5 chapters · about 6 evenings · by The Rust community · doc.rust-lang.org");
    expect(root.querySelector(".course-source")?.getAttribute("title")).toBe("https://doc.rust-lang.org/book/ opens in your browser");
    expect(root.querySelector(".course-progress-label")?.textContent).toBe("2 of 5 chapters finished");
    expect([...root.querySelectorAll("h2")].map((h) => h.textContent)).toEqual(["Chapters", "After this course"]);
    expect(rows()).toEqual([
      ["1", "Getting Started", "1 evening", "Finished"],
      ["2", "Programming a Guessing Game", "1 evening", "Finished"],
      ["3", "Common Programming Concepts", "1 evening", "Step 2 of 4"],
      ["4", "Understanding Ownership", "1 evening", "After chapter 3"],
      // Later locked parts say nothing, so the list does not repeat lock reasons.
      ["5", "Using Structs to Structure Related Data", "2 evenings", ""],
    ]);
    const li = [...root.querySelectorAll<HTMLElement>(".course-parts > li")];
    expect(li.map((l) => l.getAttribute("aria-disabled"))).toEqual([null, null, null, "true", "true"]);
    expect(li.map((l) => !!l.querySelector("button"))).toEqual([true, true, true, false, false]);
    expect(li[1].querySelector(".course-part-build")?.textContent).toBe("What you'll build: A guessing game");
    expect(li[3].querySelector(".course-part-build")?.textContent).toBe("What you'll build: Strings that move and borrow");
    li[0].querySelector("button")!.click();
    expect(window.location.hash).toBe("#/workbench/ch1");
  });
  it("has one primary button: Tonight's for this course", async () => {
    await renderCourse(root, "coding", "the-rust-book");
    const primary = root.querySelectorAll(".btn-primary");
    expect(primary).toHaveLength(1);
    expect(primary[0].textContent).toBe("Continue step 2");
    expect(root.querySelector(".course-now-block .course-now")?.textContent).toBe("Chapter 3: Common Programming Concepts");
    expect(root.querySelector(".course-now-block .course-step")?.textContent).toBe("Step 2 of 4 · Type the listing.");
    (primary[0] as HTMLButtonElement).click();
    await vi.waitFor(() => expect(window.location.hash).toBe("#/workbench/ch3"));
  });
  it("after a chapter is finished, the next one starts and is Ready", async () => {
    view = afterChapter3();
    await renderCourse(root, "coding", "the-rust-book");
    expect(root.querySelector(".btn-primary")?.textContent).toBe("Start chapter 4");
    expect(root.querySelector(".course-now-block .course-step")?.textContent).toBe("4 steps · 1 evening");
    expect(rows().map((r) => r[3])).toEqual(["Finished", "Finished", "Finished", "Ready", "After chapter 4"]);
  });
  it("hides the Now block once finished, and links where to go next", async () => {
    view = courseProgressView({ completed: ["ch1", "ch2", "ch3", "ch4", "ch5"] });
    await renderCourse(root, "coding", "the-rust-book");
    expect(root.querySelector(".course-now-block")).toBeNull();
    expect(root.querySelectorAll(".btn-primary")).toHaveLength(0);
    expect(root.querySelector(".course-progress-label")?.textContent).toBe("All 5 chapters finished");
    const links = [...root.querySelectorAll<HTMLButtonElement>(".course-continue button")];
    expect(links.map((b) => b.textContent)).toEqual(["Rust by Example", "Rustlings"]);
    expect(root.querySelector(".course-continue li:last-child .muted")?.textContent).toBe("Small exercises.");
    links[0].click();
    expect(openUrl).toHaveBeenCalledWith("https://example.com/rust-by-example");
    links[1].click();
    expect(window.location.hash).toBe("#/coding/rustlings-exercises");
  });
  it("a locked course shows the lock line in the Now block, and pairs_with on its parts", async () => {
    await renderCourse(root, "coding", "rustlings-exercises");
    expect(root.querySelector(".course-now-block .lock")?.textContent).toBe("Unlocks at 40 points · 10 to go");
    expect(root.querySelectorAll(".btn-primary")).toHaveLength(0);
    expect([...root.querySelectorAll("h2")].map((h) => h.textContent)).toEqual(["Parts"]);
    expect(root.querySelector('[data-id="rl2"] .course-part-pairs')?.textContent).toBe("With The Rust Book, chapters 4 and 5");
  });
  it("numbers parts from number_from", async () => {
    view = courseProgressView({ completed: ["p1", "p2"] });
    await renderCourse(root, "nand2tetris", "part-2");
    expect(rows().map((r) => r[0])).toEqual(["6", "7"]);
    expect([...root.querySelectorAll("h2")].map((h) => h.textContent)).toEqual(["Projects"]);
    expect(root.querySelector(".btn-primary")?.textContent).toBe("Start project 6");
  });
  it("redraws when progress changes", async () => {
    await renderCourse(root, "coding", "the-rust-book");
    window.dispatchEvent(new CustomEvent(PROGRESS_EVENT, { detail: afterChapter3() }));
    expect(root.querySelector(".course-progress-label")?.textContent).toBe("3 of 5 chapters finished");
  });
  it("a course in a path says which step it is, linking to the section", async () => {
    catalog = pathCatalog;
    view = afterTypeScript();
    await renderCourse(root, "coding", "node-api");
    const line = root.querySelector(".course-path")!;
    expect(line.textContent).toBe("Full-stack path, step 2 of 3");
    expect(line.querySelector("a")?.getAttribute("href")).toBe("#/coding");
    // Right under the meta row.
    expect(root.querySelector(".course-meta")?.nextElementSibling).toBe(line);
  });
  it("a course in no path has no path line", async () => {
    catalog = pathCatalog;
    await renderCourse(root, "coding", "the-rust-book");
    expect(root.querySelector(".course-path")).toBeNull();
  });
  it("says so for an unknown course", async () => {
    await renderCourse(root, "coding", "no-such-course");
    expect(root.querySelector(".back")?.getAttribute("href")).toBe("#/coding");
    expect(root.querySelector("h1")?.textContent).toBe("Course");
    expect(root.querySelector("p")?.textContent).toBe('No course called "no-such-course".');
    // A course of another section is not found here either.
    await renderCourse(root, "homelab", "the-rust-book");
    expect(root.querySelector("h1")?.textContent).toBe("Course");
  });
});
