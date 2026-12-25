import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { books, catalog, courseIndex, drafts, progressView } from "./fixtures";
import { PROGRESS_EVENT, SCORE_FROM_SNIPPET, type ActivityState, type Learning } from "../api";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn(() => Promise.resolve()) }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn(() => Promise.resolve(null)) }));

import { renderCoding } from "../views/coding";
import { renderHome } from "../views/home";
import { renderHomelab } from "../views/homelab";
import { renderPuzzles } from "../views/puzzles";
import { renderReading } from "../views/reading";
import { renderSection } from "../views/section";
import { continueOrder, cutText, recentlyUnlocked } from "../views/home";
import { nextUnlock, pointsFooter } from "../components/pointsFooter";
import { resetLearningForTests } from "../learning";
import { renderUnderstand } from "../views/understand";
import { AUTOSAVE_MS, composeText, countWords, parseText, renderWriting, slugify } from "../views/writing";
import { parseRoute } from "../router";

let root: HTMLElement;
/** learning.json as learning_get returns it. */
let stored: Learning;
const state = (more: Partial<ActivityState>): ActivityState => ({ current_step: 0, done_steps: [], visited_steps: [], last_url: null, updated: 1, ...more });
/** Answers learning_get and content_index, then `rest` for everything else. */
const withLearning = (rest: (cmd: string) => unknown) => async (cmd: string) => {
  if (cmd === "learning_get" || cmd === "learning_import") return structuredClone(stored);
  if (cmd === "content_index") return courseIndex;
  return rest(cmd);
};

beforeEach(() => {
  root = document.createElement("main");
  document.body.append(root);
  stored = { version: 1, pages: {}, activities: {} };
  localStorage.clear();
  resetLearningForTests();
  invoke.mockReset();
  invoke.mockImplementation(async (cmd: string, args?: Record<string, unknown>) => {
    switch (cmd) {
      case "learning_get":
      case "learning_import":
        return structuredClone(stored);
      case "content_index":
        return courseIndex;
      case "get_catalog":
        return catalog;
      case "get_progress":
        return progressView();
      case "get_books":
        return books;
      case "list_writing":
        return drafts;
      case "load_writing":
        return "# On Cities\n\nCities are big and loud.";
      case "save_writing":
        return undefined;
      case "set_activity_done":
        return progressView({ completed: args?.done ? ["rust-book", String(args.id)] : [] });
      default:
        throw new Error(`unexpected command ${cmd}`);
    }
  });
});

afterEach(() => {
  root.remove();
  vi.useRealTimers();
});

const buttons = (el: Element) => [...el.querySelectorAll("button")].map((b) => b.textContent);

describe("views", () => {
  it("home shows Try next and no Continue when nothing is set up", async () => {
    await renderHome(root);
    expect(root.querySelector("h1")?.textContent).toBe("Home");
    expect([...root.querySelectorAll("h2")].map((h) => h.textContent)).toEqual(["Try next"]);
    // Tonight starts the first of Try next, which then leaves the list.
    expect(root.querySelector(".tonight .tonight-go")?.textContent).toBe("Start Advent of Code in Python");
    const next = [...root.querySelectorAll<HTMLElement>(".try-next .card")];
    // One per section first, so every hobby shows up.
    expect(next.map((c) => c.dataset.id)).toEqual(["pihole-by-hand", "repair-01-safety"]);
    expect(next[0].querySelector(".meta")?.textContent).toBe("Beginner · 1-2 evenings · +40 points");
    expect(next.map((c) => c.querySelector(".card-section")?.textContent)).toEqual(["Homelab", "Electronics repair"]);
    expect(buttons(next[0])).toEqual(["Start"]);
    // Tonight's button is the screen's one primary.
    expect(root.querySelectorAll(".btn-primary")).toHaveLength(1);
    expect(root.querySelector(".intro")).toBeNull();
    // The two cards' meta lines.
    expect(root.querySelectorAll(".try-next p")).toHaveLength(2);
    expect(root.querySelector(".home-strip")?.textContent).toBe("Steps done 0 · Pages read 0 · Activities finished 1");
  });

  it("home shows Tonight for the activity in progress, then Try next and Recently unlocked", async () => {
    invoke.mockImplementation(async (cmd: string) => {
      if (cmd === "get_catalog") return catalog;
      if (cmd === "get_progress") return progressView({ setup_done: { "aoc-archive": "/x" } }, 300);
      throw new Error(`unexpected command ${cmd}`);
    });
    await renderHome(root);
    // The only activity in progress is Tonight's, so Continue has no heading.
    expect([...root.querySelectorAll("h2")].map((h) => h.textContent)).toEqual(["Try next", "Recently unlocked"]);
    expect(root.querySelector(".continue-list")).toBeNull();
    const row = root.querySelector<HTMLElement>(".tonight")!;
    expect(row.textContent).toContain("Advent of Code in Python");
    expect(row.textContent).toContain("Puzzles");
    expect([...root.querySelectorAll<HTMLElement>(".try-next .card")].map((c) => c.dataset.id)).toEqual([
      "python-tool-calling",
      "bandit",
      "pihole-by-hand",
      "repair-01-safety",
    ]);
    // Nothing shown in Try next appears again under Recently unlocked.
    expect([...root.querySelectorAll<HTMLElement>(".recently-unlocked .card")].map((c) => c.dataset.id)).toEqual(["wireguard-by-hand"]);
    row.querySelector<HTMLButtonElement>(".tonight-go")!.click();
    await vi.waitFor(() => expect(window.location.hash).toBe("#/workbench/aoc-archive"));
  });
  it("home lists a second activity from a section under Recently unlocked", async () => {
    invoke.mockImplementation(async (cmd: string) => {
      if (cmd === "get_catalog") return catalog;
      if (cmd === "get_progress") return progressView({ setup_done: { "aoc-archive": "/x" } }, 50);
      throw new Error(`unexpected command ${cmd}`);
    });
    await renderHome(root);
    expect([...root.querySelectorAll("h2")].map((h) => h.textContent)).toEqual(["Try next", "Recently unlocked"]);
    expect([...root.querySelectorAll<HTMLElement>(".try-next .card")].map((c) => c.dataset.id)).toEqual([
      "bandit",
      "pihole-by-hand",
      "repair-01-safety",
    ]);
    expect([...root.querySelectorAll<HTMLElement>(".recently-unlocked .card")].map((c) => c.dataset.id)).toEqual(["wireguard-by-hand"]);
  });

  it("coding groups cards by track and locks by threshold", async () => {
    await renderCoding(root);
    expect(root.querySelector("h1")?.textContent).toBe("Coding");
    expect(root.querySelector(".intro")).toBeNull();
    expect([...root.querySelectorAll(".track h2")].map((h) => h.textContent)).toEqual(["Rust", "AI from scratch"]);
    const open = root.querySelector<HTMLElement>('[data-id="rust-book"]')!;
    expect(open.querySelector(".meta")?.textContent).toBe("Beginner · 3-4 evenings · +30 points");
    expect(buttons(open)).toEqual(["Start", "Done"]);
    expect(open.querySelector("[aria-pressed]")?.getAttribute("aria-pressed")).toBe("true");
    expect(open.classList.contains("is-done")).toBe(true);
    expect(open.querySelector(".card-links")).toBeNull();
    const locked = root.querySelector<HTMLElement>('[data-id="python-tool-calling"]')!;
    expect(locked.classList.contains("locked")).toBe(true);
    expect(locked.querySelector(".lock")?.textContent).toBe("Unlocks at 250 points · 220 to go");
    expect(locked.querySelector(".lock svg")).not.toBeNull();
    expect(locked.querySelectorAll("button")).toHaveLength(0);
  });

  it("start opens the workbench and says Continue once set up", async () => {
    invoke.mockImplementation(async (cmd: string) => {
      if (cmd === "get_catalog") return catalog;
      if (cmd === "get_progress") return progressView({ completed: [], setup_done: { "rust-book": "/x" } });
      throw new Error(`unexpected command ${cmd}`);
    });
    await renderCoding(root);
    const card = root.querySelector<HTMLElement>('[data-id="rust-book"]')!;
    expect(buttons(card)).toEqual(["Continue", "Mark done"]);
    card.querySelector<HTMLButtonElement>(".btn-primary")!.click();
    expect(window.location.hash).toBe("#/workbench/rust-book");
  });

  it("mark done calls the backend and redraws", async () => {
    await renderCoding(root);
    const card = root.querySelector<HTMLElement>('[data-id="rust-book"]')!;
    const done = [...card.querySelectorAll("button")].find((b) => b.textContent === "Done")!;
    done.click();
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledWith("set_activity_done", { id: "rust-book", done: false }));
    await vi.waitFor(() =>
      expect(buttons(root.querySelector('[data-id="rust-book"]')!)).toEqual(["Start", "Mark done"]),
    );
    expect(root.querySelector('[data-id="rust-book"]')!.classList.contains("is-done")).toBe(false);
  });

  it("puzzles lists its activities", async () => {
    await renderPuzzles(root);
    expect(root.querySelector("h1")?.textContent).toBe("Puzzles");
    expect(root.querySelector('[data-id="aoc-archive"]')).not.toBeNull();
    expect(root.querySelector('[data-id="bandit"]')).not.toBeNull();
    expect(root.querySelector('[data-id="rust-book"]')).toBeNull();
  });

  it("homelab lists its activities", async () => {
    await renderHomelab(root);
    expect(root.querySelector("h1")?.textContent).toBe("Homelab");
    expect(root.querySelector('[data-id="pihole-by-hand"]')).not.toBeNull();
    expect(root.querySelector('[data-id="wireguard-by-hand"] .lock')?.textContent).toContain("Unlocks at 40 points");
  });

  it("a course section shows its notice and opens each step after the one before", async () => {
    await renderSection(root, "repair");
    expect(root.querySelector("h1")?.textContent).toBe("Electronics repair");
    const notice = root.querySelector(".section-notice")!;
    expect(notice.querySelector("h2")?.textContent).toBe("Safety");
    expect([...notice.querySelectorAll("li")].map((li) => li.textContent)).toEqual(["Unplug it first.", "Never open microwaves."]);
    expect(buttons(root.querySelector('[data-id="repair-01-safety"]')!)).toEqual(["Start", "Mark done"]);
    const next = root.querySelector<HTMLElement>('[data-id="repair-02-find"]')!;
    expect(next.classList.contains("locked")).toBe(true);
    expect(next.querySelector(".lock")?.textContent).toBe("Unlocks when you finish Safety and a basic toolkit");
    // Sections without a notice show none.
    root.replaceChildren();
    await renderHomelab(root);
    expect(root.querySelector(".section-notice")).toBeNull();
  });
  it("open source shows its notice and the Start here and Git by hand tracks", async () => {
    const start = catalog.activities.find((a) => a.id === "repair-01-safety")!;
    const opensource = {
      ...catalog,
      sections: [
        ...catalog.sections,
        { id: "opensource" as const, title: "Open source", blurb: "Learn git by hand.", notice: { title: "Before you contribute", items: ["Read the CONTRIBUTING file."] } },
      ],
      activities: [
        ...catalog.activities,
        { ...start, id: "oss-start", section: "opensource" as const, track: "Start here", title: "How contributing to open source works", folder: "oss-notes" },
        { ...start, id: "git-learn-branching", section: "opensource" as const, track: "Git by hand", title: "Learn Git Branching", after: "oss-start", folder: "oss-notes" },
      ],
    };
    invoke.mockImplementation(async (cmd: string) => {
      if (cmd === "get_catalog") return opensource;
      if (cmd === "get_progress") {
        // progressView only knows the fixture catalog; oss-start has no `after`, so it is open.
        const view = progressView();
        view.unlocked.push("oss-start");
        return view;
      }
      throw new Error(`unexpected command ${cmd}`);
    });
    await renderSection(root, "opensource");
    expect(root.querySelector("h1")?.textContent).toBe("Open source");
    expect(root.querySelector(".section-notice h2")?.textContent).toBe("Before you contribute");
    expect([...root.querySelectorAll(".track > h2")].map((h) => h.textContent)).toEqual(["Start here", "Git by hand"]);
    expect(buttons(root.querySelector('[data-id="oss-start"]')!)).toEqual(["Start", "Mark done"]);
    expect(root.querySelector('[data-id="git-learn-branching"] .lock')?.textContent).toBe("Unlocks when you finish How contributing to open source works");
  });
  it("a section's notice gets the user's own lines and links from Settings", async () => {
    const { openUrl } = await import("@tauri-apps/plugin-opener");
    const settings = {
      version: 1,
      onboarded: true,
      profile: { skills: [], beginner_at: "", reading_interests: "", books_enjoyed: [], books_read: [], languages: [], writing_topics: [] },
      claude: { mode: "claude_code", program: null },
      local: {
        notices: [
          { section: "repair", items: ["Ask before using the shared bench."], links: [{ label: "Bench rules", url: "https://example.com/bench" }] },
          { section: "coding", items: ["Use the work laptop only for work."], links: [] },
          { section: "homelab", items: ["Not here."], links: [] },
        ],
        browser_only_hosts: [],
        understand_mcp_tools: [],
        sign_in_hint: "",
      },
    };
    invoke.mockImplementation(async (cmd: string) => {
      if (cmd === "get_catalog") return catalog;
      if (cmd === "get_progress") return progressView();
      if (cmd === "get_settings") return settings;
      throw new Error(`unexpected command ${cmd}`);
    });
    await renderSection(root, "repair");
    const notice = root.querySelector(".section-notice")!;
    expect([...notice.querySelectorAll("li")].map((li) => li.textContent)).toEqual([
      "Unplug it first.",
      "Never open microwaves.",
      "Ask before using the shared bench.",
    ]);
    const link = notice.querySelector<HTMLButtonElement>(".notice-links button")!;
    expect(link.textContent).toBe("Bench rules");
    link.click();
    expect(openUrl).toHaveBeenCalledWith("https://example.com/bench");
    // A section with only extras gets a box of its own.
    await renderSection(root, "coding");
    expect(root.querySelector(".section-notice h2")?.textContent).toBe("Notes");
    expect(root.querySelector(".section-notice li")?.textContent).toBe("Use the work laptop only for work.");
    expect(root.textContent).not.toContain("Not here.");
  });
  it("finishing a course step unlocks the next one", async () => {
    invoke.mockImplementation(async (cmd: string) => {
      if (cmd === "get_catalog") return catalog;
      if (cmd === "get_progress") return progressView({ completed: ["repair-01-safety"] });
      throw new Error(`unexpected command ${cmd}`);
    });
    await renderSection(root, "repair");
    const next = root.querySelector<HTMLElement>('[data-id="repair-02-find"]')!;
    expect(next.classList.contains("locked")).toBe(false);
    expect(buttons(next)).toEqual(["Start", "Mark done"]);
  });
  it("understand starts with a picker of four kinds", async () => {
    await renderUnderstand(root);
    expect(root.querySelector("h1")?.textContent).toBe("Understand my code");
    const segments = [...root.querySelectorAll<HTMLButtonElement>(".target-kind button")];
    expect(segments.map((b) => b.textContent)).toEqual(["Folder", "File", "Git URL", "Paste code"]);
    expect(segments.map((b) => b.dataset.kind)).toEqual(["folder", "file", "git", "paste"]);
    expect(segments.map((b) => b.getAttribute("aria-pressed"))).toEqual(["true", "false", "false", "false"]);
    expect(root.querySelector(".choose")?.textContent).toBe("Choose folder…");
    expect(root.querySelector(".load")?.textContent).toBe("Open");
    expect(root.querySelector<HTMLElement>(".understand-chat")!.hidden).toBe(true);
    expect(root.querySelector(".intro")).toBeNull();
    segments[3].click();
    expect(segments[3].getAttribute("aria-pressed")).toBe("true");
    expect(root.querySelector<HTMLTextAreaElement>(".target-paste")!.hidden).toBe(false);
    expect(root.querySelector<HTMLSelectElement>(".target-language")!.hidden).toBe(false);
    expect(root.querySelector<HTMLElement>(".target-row")!.hidden).toBe(true);
    segments[2].click();
    expect(root.querySelector<HTMLElement>(".target-row")!.hidden).toBe(false);
    expect(root.querySelector<HTMLElement>(".choose")!.hidden).toBe(true);
    expect(root.querySelector<HTMLElement>(".target-hint")!.hidden).toBe(false);
  });

  it("writing is a quiet editor that counts words and autosaves", async () => {
    vi.useFakeTimers();
    await renderWriting(root);
    expect(root.querySelector("h1")?.textContent).toBe("Writing");
    expect(root.textContent).not.toContain("Make an argument");
    expect(root.querySelector(".intro")).toBeNull();
    expect(root.querySelector(".drafts .draft-title")?.textContent).toBe("On Cities");
    expect(root.querySelector(".drafts .draft-meta")?.textContent).toBe("5 words");
    const body = root.querySelector<HTMLTextAreaElement>(".writing-body")!;
    expect(body.getAttribute("spellcheck")).toBe("true");
    expect(body.placeholder).toBe("Start writing");
    expect(buttons(root)).toContain("New draft");
    expect(buttons(root)).toContain("Mark as finished");
    const topic = root.querySelector<HTMLButtonElement>(".topic-button")!;
    expect(topic.textContent).toBe("Suggest a topic");
    expect(topic.hidden).toBe(false);
    const title = root.querySelector<HTMLInputElement>(".writing-title")!;
    title.value = "Pubs Are Overrated";
    title.dispatchEvent(new Event("input"));
    expect(topic.hidden).toBe(true);
    body.value = "  three  little\nwords ";
    body.dispatchEvent(new Event("input"));
    expect(root.querySelector(".word-count")?.textContent).toBe("3 words · 1 min read");
    expect(root.querySelector(".save-state")?.textContent).toBe("Saving…");
    expect(invoke).not.toHaveBeenCalledWith("save_writing", expect.anything());
    await vi.advanceTimersByTimeAsync(AUTOSAVE_MS);
    expect(invoke).toHaveBeenCalledWith("save_writing", {
      name: "pubs-are-overrated",
      text: composeText("Pubs Are Overrated", "  three  little\nwords "),
    });
    expect(root.querySelector(".save-state")?.textContent).toBe("Saved");
  });

  it("writing suggests a topic only on an empty draft and opens drafts", async () => {
    await renderWriting(root);
    const topic = root.querySelector<HTMLButtonElement>(".topic-button")!;
    topic.click();
    expect(root.querySelector<HTMLInputElement>(".writing-title")!.value).not.toBe("");
    expect(topic.hidden).toBe(true);
    root.querySelector<HTMLButtonElement>(".drafts .draft")!.click();
    await vi.waitFor(() => expect(root.querySelector<HTMLInputElement>(".writing-title")!.value).toBe("On Cities"));
    expect(root.querySelector<HTMLTextAreaElement>(".writing-body")!.value).toBe("Cities are big and loud.");
    expect(root.querySelector(".drafts .draft.active")).not.toBeNull();
    expect(topic.hidden).toBe(true);
    root.querySelector<HTMLButtonElement>(".new-draft")!.click();
    await vi.waitFor(() => expect(root.querySelector<HTMLInputElement>(".writing-title")!.value).toBe(""));
    expect(topic.hidden).toBe(false);
  });
  it("writing deletes an unfinished draft after asking once", async () => {
    let list = drafts;
    invoke.mockImplementation(async (cmd: string, args?: Record<string, unknown>) => {
      if (cmd === "list_writing") return list;
      if (cmd === "load_writing") return "# On Cities\n\nCities are big and loud.";
      if (cmd === "delete_writing") {
        list = list.filter((d) => d.name !== args?.name);
        return undefined;
      }
      throw new Error(`unexpected command ${cmd}`);
    });
    await renderWriting(root);
    const del = root.querySelector<HTMLButtonElement>(".delete-draft")!;
    expect(del.hidden).toBe(true);
    root.querySelector<HTMLButtonElement>(".drafts .draft")!.click();
    await vi.waitFor(() => expect(del.hidden).toBe(false));
    del.click();
    const confirm = root.querySelector<HTMLElement>(".delete-confirm")!;
    expect(confirm.hidden).toBe(false);
    expect(confirm.textContent).toBe("Delete this draft?DeleteCancel");
    expect(del.hidden).toBe(true);
    root.querySelector<HTMLButtonElement>(".cancel-delete")!.click();
    expect(confirm.hidden).toBe(true);
    expect(invoke).not.toHaveBeenCalledWith("delete_writing", expect.anything());
    del.click();
    root.querySelector<HTMLButtonElement>(".confirm-delete")!.click();
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledWith("delete_writing", { name: drafts[0].name }));
    await vi.waitFor(() => expect(root.querySelector(".drafts .empty")?.textContent).toBe("No drafts yet."));
    expect(root.querySelector<HTMLInputElement>(".writing-title")!.value).toBe("");
    expect(del.hidden).toBe(true);
  });

  it("reading hides books at 4.0, marks books read before and shows graded readers", async () => {
    invoke.mockImplementation(async (cmd: string) => {
      if (cmd === "get_books") return books;
      if (cmd === "get_progress") return progressView();
      if (cmd === "get_settings") return { profile: { languages: ["fr", "ru", "xx"] } };
      throw new Error(`unexpected command ${cmd}`);
    });
    await renderReading(root);
    expect(root.querySelector("h1")?.textContent).toBe("Reading");
    expect(root.querySelector(".intro")).toBeNull();
    const sayNothing = root.querySelector<HTMLElement>('[data-id="say-nothing"]')!;
    const score = sayNothing.querySelector<HTMLAnchorElement>("a.goodreads")!;
    expect(score.textContent).toBe("Goodreads 4.47");
    expect(buttons(sayNothing)).toEqual(["Mark as read"]);
    expect(sayNothing.querySelector(".score-source")).toBeNull();
    const readBefore = root.querySelector<HTMLElement>('[data-id="bad-blood"]')!;
    expect(readBefore.querySelector(".read-badge")?.textContent).toBe("Read");
    expect(readBefore.querySelectorAll("button")).toHaveLength(0);
    expect(readBefore.classList.contains("is-done")).toBe(true);
    expect(root.querySelector('[data-id="exactly-four"]')).toBeNull();
    expect(buttons(root)).toContain("More suggestions");
    expect([...root.querySelectorAll(".graded-shelf h3")].map((h) => h.textContent)).toEqual(["French", "Russian", "xx"]);
    expect(root.querySelector('.graded-shelf[data-lang="xx"] .muted')?.textContent).toBe("No graded readers for xx yet.");
    expect(root.querySelector(".no-languages")).toBeNull();
    expect(root.textContent).not.toMatch(/\p{Extended_Pictographic}|Pimsleur/u);
    expect(root.querySelector('.graded-shelf[data-lang="fr"]')?.textContent).toContain("Olly Richards");
    expect(root.querySelector('.graded-shelf[data-lang="ru"]')?.textContent).toContain("Lingo Mastery");
    expect(root.querySelector(".reading-now")?.textContent).toContain("nothing yet");
    const order = [...root.children].map((c) => c.tagName === "H1" ? "h1" : c.className);
    expect(order).toEqual(["h1", "suggest", "suggestions", "my-list", "graded"]);
    expect(root.querySelector(".my-list h2")?.textContent).toBe("Your list");
  });

  it("reading labels snippet-sourced books and toggles read", async () => {
    const added = {
      ...books.books[0],
      id: "the-man-who-solved-the-market",
      title: "The Man Who Solved the Market",
      score_source: SCORE_FROM_SNIPPET,
    };
    invoke.mockImplementation(async (cmd: string, args?: Record<string, unknown>) => {
      if (cmd === "get_books") return { ...books, books: [...books.books, added] };
      if (cmd === "get_progress") return progressView({ added_books: [added] });
      if (cmd === "set_book_finished") return progressView({ added_books: [added], finished_books: [String(args?.id)] });
      throw new Error(`unexpected command ${cmd}`);
    });
    await renderReading(root);
    const card = root.querySelector<HTMLElement>(`[data-id="${added.id}"]`)!;
    expect(card.querySelector(".score-source")?.textContent).toBe("Score from a Goodreads search snippet");
    root.querySelector<HTMLButtonElement>('[data-id="say-nothing"] .read-toggle')!.click();
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledWith("set_book_finished", { id: "say-nothing", finished: true }));
    await vi.waitFor(() => expect(buttons(root.querySelector('[data-id="say-nothing"]')!)).toEqual(["Read"]));
    expect(root.querySelector('[data-id="say-nothing"] .read-toggle')?.getAttribute("aria-pressed")).toBe("true");
  });
  it("reading asks for languages in Settings when there are none", async () => {
    await renderReading(root);
    expect(root.querySelector(".no-languages")?.textContent).toBe("Add the languages you are learning in Settings to see graded readers.");
    expect(root.querySelectorAll(".graded-shelf")).toHaveLength(0);
  });
});

describe("course progress and the next unlock", () => {
  const empty = () => root.replaceChildren();
  it("cards show a step bar once set up or started, and nothing when fresh", async () => {
    stored.activities["aoc-archive"] = state({ done_steps: [1] });
    stored.pages["rust-book/ch01-03-hello-cargo"] = { pos: 1, anchor: null, anchor_offset: 0, max: 1, read: true, updated: 1 };
    invoke.mockImplementation(
      withLearning((cmd) => {
        if (cmd === "get_catalog") return catalog;
        if (cmd === "get_progress") return progressView({ completed: [], setup_done: { "rust-book": "/x" } });
        throw new Error(`unexpected command ${cmd}`);
      }),
    );
    await renderCoding(root);
    const rust = root.querySelector<HTMLElement>('[data-id="rust-book"]')!;
    // Set up, no step marked yet; its one bundled page was read. Setup is
    // one part done before the steps (the head start): 1 / 6.
    expect(rust.querySelector(".fill-bar")?.getAttribute("aria-valuenow")).toBe("17");
    expect(rust.querySelector(".course-progress-label")?.textContent).toBe("Setup done · 0 of 5 steps done · 1 of 1 page read");
    expect(rust.textContent).not.toMatch(/Step \d+ of/);
    // The bar sits under the meta line.
    expect(rust.querySelector(".meta")?.nextElementSibling?.classList.contains("course-progress")).toBe(true);
    // Locked cards have no bar.
    expect(root.querySelector('[data-id="python-tool-calling"] .fill-bar')).toBeNull();
    empty();
    await renderPuzzles(root);
    const aoc = root.querySelector<HTMLElement>('[data-id="aoc-archive"]')!;
    // Learning state alone shows the bar too, with no pages when there is no bundled reading.
    expect(aoc.querySelector(".course-progress-label")?.textContent).toBe("1 of 3 steps done");
    expect(aoc.querySelector(".fill-bar")?.getAttribute("aria-valuenow")).toBe("33");
    expect(root.querySelector('[data-id="bandit"] .fill-bar')).toBeNull();
  });
  it("a done card shows a full bar and Finished; a card locked by finishing has no points to go", async () => {
    await renderCoding(root);
    const rust = root.querySelector<HTMLElement>('[data-id="rust-book"]')!;
    expect(rust.querySelector(".fill-bar")?.getAttribute("aria-valuenow")).toBe("100");
    expect(rust.querySelector(".course-progress-label")?.textContent).toBe("Finished");
    empty();
    await renderSection(root, "repair");
    expect(root.querySelector('[data-id="repair-02-find"] .lock')?.textContent).toBe("Unlocks when you finish Safety and a basic toolkit");
  });
  it("Continue puts started activities first, newest first, with a bar and the next step; the newest is Tonight", async () => {
    stored.activities["bandit"] = state({ done_steps: [1], updated: 5 });
    stored.activities["rust-book"] = state({ done_steps: [1, 2], updated: 9 });
    stored.pages["rust-book/ch01-03-hello-cargo"] = { pos: 1, anchor: null, anchor_offset: 0, max: 1, read: true, updated: 1 };
    invoke.mockImplementation(
      withLearning((cmd) => {
        if (cmd === "get_catalog") return catalog;
        if (cmd === "get_progress") return progressView({ completed: [], setup_done: { "aoc-archive": "/x", bandit: "/x", "rust-book": "/x" } }, 30);
        throw new Error(`unexpected command ${cmd}`);
      }),
    );
    await renderHome(root);
    // The newest is Tonight's, so it leaves the list.
    expect(root.querySelector(".tonight-step")?.textContent).toBe("Step 3 of 5 · Second terminal.");
    const rows = [...root.querySelectorAll<HTMLElement>(".continue-list li")];
    expect(rows.map((r) => r.dataset.id)).toEqual(["bandit", "aoc-archive"]);
    expect(rows[0].querySelector(".continue-next")?.textContent).toBe("1 of 3 steps done · Next: Write it down.");
    // Head start: (1 + 1) / (1 + 3).
    expect(rows[0].querySelector(".fill-bar")?.getAttribute("aria-valuenow")).toBe("50");
    expect(rows[1].querySelector(".continue-next")?.textContent).toBe("0 of 3 steps done · Next: Read the page.");
    // Tonight's button is the one primary; every Open is quiet.
    expect(rows.map((r) => r.querySelector("button")!.className)).toEqual(["btn btn-quiet", "btn btn-quiet"]);
    expect(root.querySelectorAll(".btn-primary")).toHaveLength(1);
    // Cumulative totals only, right under Continue.
    expect(root.querySelector(".home-strip")?.textContent).toBe("Steps done 3 · Pages read 1 · Activities finished 0");
    expect(root.querySelector(".continue")?.nextElementSibling?.classList.contains("home-strip")).toBe(true);
  });
  it("without learning state Continue keeps catalog order, and a strip of zeros is not shown", async () => {
    invoke.mockImplementation(
      withLearning((cmd) => {
        if (cmd === "get_catalog") return catalog;
        if (cmd === "get_progress") return progressView({ completed: [], setup_done: { bandit: "/x", "aoc-archive": "/x" } });
        throw new Error(`unexpected command ${cmd}`);
      }),
    );
    await renderHome(root);
    // Tonight takes the first in catalog order.
    expect(root.querySelector(".tonight-title")?.textContent).toBe("Advent of Code in Python");
    expect([...root.querySelectorAll<HTMLElement>(".continue-list li")].map((r) => r.dataset.id)).toEqual(["bandit"]);
    expect(root.querySelector(".home-strip")).toBeNull();
  });
  it("the footer's bar is filled to points / next threshold and redraws on progress", () => {
    const footer = pointsFooter(catalog, progressView({}, 30));
    const bar = () => footer.querySelector<HTMLElement>(".next-unlock-bar")!;
    expect(footer.querySelector(".next-unlock")?.textContent).toBe("Next unlock: Set up WireGuard yourself at 40");
    expect(bar().getAttribute("aria-valuenow")).toBe("75");
    expect(bar().getAttribute("role")).toBe("progressbar");
    const first = bar();
    window.dispatchEvent(new CustomEvent(PROGRESS_EVENT, { detail: progressView({}, 100) }));
    expect(footer.querySelector(".next-unlock")?.textContent).toBe("Next unlock: Let the model call your Python functions at 250");
    expect(bar().getAttribute("aria-valuenow")).toBe("40");
    // The same element, so the width change animates.
    expect(bar()).toBe(first);
    expect(bar().querySelector<HTMLElement>(".fill-bar-fill")!.style.width).toBe("40%");
  });
});

describe("helpers", () => {
  it("next unlock skips course steps, which open by finishing, not by points", () => {
    expect(nextUnlock(catalog, progressView({}, 0))).toEqual({ title: "Set up WireGuard yourself", at: 40 });
  });
  it("recently unlocked lists course steps opened by finishing before ones opened by points", () => {
    const find = catalog.activities.find((a) => a.id === "repair-02-find")!;
    const withDiagnose = { ...catalog, activities: [...catalog.activities, { ...find, id: "repair-03-diagnose", title: "Work out what is wrong first" }] };
    const view = progressView({ completed: ["rust-book", "repair-01-safety"], setup_done: { "aoc-archive": "/x" } }, 300);
    view.unlocked.push("repair-03-diagnose");
    // Try next holds repair-02-find, the first open repair step.
    expect(recentlyUnlocked(withDiagnose, view).map((a) => a.id)).toEqual(["repair-03-diagnose", "wireguard-by-hand"]);
  });
  it("recently unlocked shows at most 2 per section", () => {
    const find = catalog.activities.find((a) => a.id === "repair-02-find")!;
    const more = ["a", "b", "c"].map((x) => ({ ...find, id: `repair-03-${x}` }));
    const wide = { ...catalog, activities: [...catalog.activities, ...more] };
    const view = progressView({ completed: ["rust-book", "repair-01-safety"], setup_done: { "aoc-archive": "/x" } }, 300);
    view.unlocked.push(...more.map((a) => a.id));
    expect(recentlyUnlocked(wide, view).map((a) => a.id)).toEqual(["repair-03-a", "repair-03-b", "wireguard-by-hand"]);
  });
  it("Continue order: learning state first by updated, newest first, the rest as listed", () => {
    const list = catalog.activities.slice(0, 4);
    const l: Learning = { version: 1, pages: {}, activities: { bandit: state({ updated: 2 }), "python-tool-calling": state({ updated: 7 }) } };
    expect(continueOrder(list, l).map((a) => a.id)).toEqual(["python-tool-calling", "bandit", "rust-book", "aoc-archive"]);
    expect(continueOrder(list, { version: 1, pages: {}, activities: {} })).toEqual(list);
  });
  it("Next: is cut at a word within 70 characters, with an ellipsis", () => {
    expect(cutText("Press `Run`.")).toBe("Press Run.");
    const cut = cutText("Read chapter 3.2 below and type each example into src/main.rs, then press Run to see it compile.");
    expect(cut).toBe("Read chapter 3.2 below and type each example into src/main.rs, then\u2026");
    expect(cut.length).toBeLessThanOrEqual(71);
  });
  it("count words", () => {
    expect(countWords("")).toBe(0);
    expect(countWords("  one two\nthree\t four ")).toBe(4);
  });

  it("slugify matches the Rust rules", () => {
    expect(slugify("Why Cats Purr (Loudly)!")).toBe("why-cats-purr-loudly");
    expect(slugify("../x")).toBe("x");
    expect(slugify("!!!")).toBe("");
    expect(slugify("a".repeat(200))).toHaveLength(80);
  });

  it("compose and parse round trip", () => {
    const text = composeText("On Cities", "Cities are big.");
    expect(parseText(text)).toEqual({ title: "On Cities", body: "Cities are big." });
    expect(parseText("no title")).toEqual({ title: "", body: "no title" });
  });

  it("parses routes", () => {
    expect(parseRoute("#/reading")).toEqual({ name: "reading" });
    expect(parseRoute("#/opensource")).toEqual({ name: "opensource" });
    expect(parseRoute("#/workbench/rust-book")).toEqual({ name: "workbench", param: "rust-book" });
    // A course page sits in its section.
    expect(parseRoute("#/coding/the-rust-book")).toEqual({ name: "coding", param: "the-rust-book" });
    expect(parseRoute("#/nope")).toEqual({ name: "home" });
    expect(parseRoute("#/progress")).toEqual({ name: "progress" });
    expect(parseRoute("#/progress/2026-11")).toEqual({ name: "progress", param: "2026-11" });
    // Anything but yyyy-mm with a month from 01 to 12 is the Progress page.
    for (const bad of ["2026-13", "2026-00", "2026-1", "26-11", "2026-11x", "..%2F"]) expect(parseRoute(`#/progress/${bad}`)).toEqual({ name: "progress" });
    expect(parseRoute("")).toEqual({ name: "home" });
  });
});
