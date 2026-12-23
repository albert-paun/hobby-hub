import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Activity } from "../api";
import { catalog, courseIndex, coursePages } from "./fixtures";

const invoke = vi.hoisted(() => vi.fn());
const events = vi.hoisted(() => ({ cb: null as null | ((e: { payload: unknown }) => void) }));
vi.mock("@tauri-apps/api/core", () => ({
  invoke,
  Channel: class<T> {
    onmessage: (msg: T) => void = () => {};
  },
}));
vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async (_name: string, cb: (e: { payload: unknown }) => void) => {
    events.cb = cb;
    return () => {
      events.cb = null;
    };
  }),
}));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn(() => Promise.resolve()) }));

import type { ActivityPatch, PagePatch } from "../api";
import { setExtraBrowserHosts } from "../browserHosts";
import { applyActivityPatch, applyPagePatch, learning, resetLearningForTests } from "../learning";
import { createReader, opensInBrowser, readLabel, resolveCourseUrl, slugify, unwrapParagraphs, type Reader, type ReaderOptions } from "../workbench/coursePane";

const BOOK = "https://doc.rust-lang.org/book/";
const HELLO = `${BOOK}ch01-03-hello-cargo.html`;
const VARS = `${BOOK}ch03-01-variables-and-mutability.html`;
const rustBook = catalog.activities.find((a) => a.id === "rust-book")!;

let reader: Reader;
let host: HTMLElement;
let statuses: [string, boolean | undefined][];
let links: string[];

const flush = async () => {
  for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0));
};
const calls = (cmd: string) => invoke.mock.calls.filter((c) => c[0] === cmd);
const q = <T extends HTMLElement = HTMLElement>(sel: string) => host.querySelector<T>(sel)!;

function make(activity: Activity = rustBook, extra: Partial<ReaderOptions> = {}) {
  host = document.createElement("div");
  document.body.append(host);
  reader = createReader(host, { activity, index: courseIndex, onStatus: (m, e) => statuses.push([m, e]), onLink: (url) => links.push(url), ...extra });
}

/** Pages a test adds to the fixture pages. */
let extraPages: Record<string, string> = {};
beforeEach(() => {
  localStorage.clear();
  resetLearningForTests();
  extraPages = {};
  statuses = [];
  links = [];
  invoke.mockReset();
  invoke.mockImplementation(async (cmd: string, args?: Record<string, unknown>) => {
    switch (cmd) {
      case "content_page": {
        const pages = { ...coursePages, ...extraPages };
        if (!(String(args?.page) in pages)) throw new Error("no such page");
        return pages[String(args?.page)];
      }
      case "learning_set_page":
        return applyPagePatch(undefined, args?.patch as PagePatch, 1);
      case "learning_set_activity":
        return applyActivityPatch(learning.activity(String(args?.id)), args?.patch as ActivityPatch, 1);
      case "content_licence":
        return `${String(args?.file)} text`;
      case "open_link":
        return undefined;
      default:
        throw new Error(`unexpected command ${cmd}`);
    }
  });
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(() => {
  reader?.dispose();
  host?.remove();
  vi.restoreAllMocks();
});

describe("course URLs", () => {
  it("resolves bundled pages, the bare base and anchors", () => {
    expect(resolveCourseUrl(courseIndex, HELLO)).toEqual({ source: "rust-book", page: "ch01-03-hello-cargo", anchor: null });
    expect(resolveCourseUrl(courseIndex, `${VARS}#shadowing`)).toEqual({ source: "rust-book", page: "ch03-01-variables-and-mutability", anchor: "shadowing" });
    expect(resolveCourseUrl(courseIndex, BOOK)?.page).toBe("title-page");
    expect(resolveCourseUrl(courseIndex, `${BOOK}index.html`)?.page).toBe("title-page");
    expect(resolveCourseUrl(courseIndex, `${BOOK}print.html`)).toBeNull();
    expect(resolveCourseUrl(courseIndex, "https://doc.rust-lang.org/cargo/")).toBeNull();
    expect(resolveCourseUrl(courseIndex, "not a url")).toBeNull();
  });
  it("makes mdBook heading ids", () => {
    expect(slugify("Looping Through a Collection with for")).toBe("looping-through-a-collection-with-for");
    expect(slugify("Hello, Cargo!")).toBe("hello-cargo");
    expect(slugify("Storing UTF-8 Encoded Text with Strings")).toBe("storing-utf-8-encoded-text-with-strings");
  });
  it("labels Read buttons by chapter, section or link", () => {
    expect(readLabel(courseIndex, rustBook, VARS)).toEqual({ text: "Read 3.1 Variables and Mutability", title: "The Rust Book, 3.1 Variables and Mutability" });
    expect(readLabel(courseIndex, rustBook, `${VARS}#shadowing`).text).toBe("Read Shadowing");
    expect(readLabel(courseIndex, rustBook, "https://www.ifixit.com/Guide").text).toBe("Open ifixit.com");
    const aoc = catalog.activities.find((a) => a.id === "aoc-archive")!;
    expect(readLabel(courseIndex, aoc, "https://adventofcode.com/2015").text).toBe("Open 2015");
    expect(readLabel(courseIndex, aoc, "https://discord.gg/x").title).toBe("discord.gg opens in your browser");
  });
  it("keeps browser-only hosts and non-https pages out of the pane", () => {
    expect(opensInBrowser("https://canary.discord.com/x")).toBe(true);
    expect(opensInBrowser("http://example.com/")).toBe(true);
    expect(opensInBrowser("https://notdiscord.com/")).toBe(false);
    expect(opensInBrowser(HELLO)).toBe(false);
  });
  it("adds the user's extra browser-only hosts from Settings", () => {
    expect(opensInBrowser("https://wiki.intranet.example/x")).toBe(false);
    setExtraBrowserHosts(["intranet.example"]);
    expect(opensInBrowser("https://wiki.intranet.example/x")).toBe(true);
    expect(opensInBrowser("https://example.org/")).toBe(false);
    setExtraBrowserHosts([]);
    expect(opensInBrowser("https://wiki.intranet.example/x")).toBe(false);
  });
});

describe("reader", () => {
  it("renders a page with the attribution footer and its Licence link", async () => {
    make();
    await reader.show(HELLO);
    await flush();
    expect(reader.url()).toBe(HELLO);
    expect(calls("content_page")[0][1]).toEqual({ source: "rust-book", page: "ch01-03-hello-cargo" });
    expect(q(".course-text h2").textContent).toBe("Hello, Cargo!");
    expect(q(".course-text h2").id).toBe("hello-cargo");
    expect(q(".cp-page").textContent).toBe("1.3 Hello, Cargo!");
    // The Lesson owns the column: no Close button and no resize handle.
    expect(host.querySelector(".cp-close")).toBeNull();
    expect(host.querySelector(".course-resize")).toBeNull();
    const footer = q(".cp-attrib").textContent!;
    expect(footer).toContain("From The Rust Programming Language by Steve Klabnik, Carol Nichols and Chris Krycho");
    expect(footer).toContain("MIT or Apache-2.0");
    q(".cp-licence").click();
    await flush();
    expect(calls("content_licence").map((c) => c[1])).toEqual([
      { source: "rust-book", file: "LICENSE-MIT" },
      { source: "rust-book", file: "LICENSE-APACHE" },
    ]);
    expect(q(".cp-licence-text").textContent).toContain("LICENSE-MIT text");
    q(".cp-back").click();
    await flush();
    expect(q(".course-text h2").textContent).toBe("Hello, Cargo!");
  });

  it("Next and Previous follow the contents", async () => {
    make();
    await reader.show(HELLO);
    await flush();
    expect(q<HTMLButtonElement>(".cp-prev").disabled).toBe(false);
    expect(q(".cp-nav-next").textContent).toBe("Next: 3.1 Variables and Mutability");
    q(".cp-next").click();
    await flush();
    expect(q(".cp-page").textContent).toBe("3.1 Variables and Mutability");
    expect(q<HTMLButtonElement>(".cp-next").disabled).toBe(true);
    expect(host.querySelector(".cp-nav-next")).toBeNull();
    q(".cp-nav-prev").click();
    await flush();
    expect(q(".cp-page").textContent).toBe("1.3 Hello, Cargo!");
    q(".cp-contents").click();
    expect(q(".cp-toc").hidden).toBe(false);
    expect(q('.cp-toc-item[aria-current="page"]').textContent).toBe("1.3 Hello, Cargo!");
    [...host.querySelectorAll<HTMLElement>(".cp-toc-item")][0].click();
    await flush();
    expect(q(".cp-toc").hidden).toBe(true);
    expect(q(".course-text h1").textContent).toBe("The Rust Programming Language");
  });

  it("scrolls to the anchor", async () => {
    make();
    await reader.show(`${VARS}#shadowing`);
    await flush();
    const shadowing = q("#shadowing");
    expect(shadowing.textContent).toBe("Shadowing");
    expect(vi.mocked(Element.prototype.scrollIntoView).mock.contexts).toContain(shadowing);
    expect(reader.url()).toBe(VARS);
  });

  it("a link to another bundled page stays in the reader; other links go to the Lesson", async () => {
    make();
    await reader.show(HELLO);
    await flush();
    q('.course-text a[href$="#shadowing"]').click();
    await flush();
    expect(calls("content_page").at(-1)![1]).toEqual({ source: "rust-book", page: "ch03-01-variables-and-mutability" });
    expect(learning.activity("rust-book")?.last_url).toBe(`${VARS}#shadowing`);
    q('.cp-prev').click();
    await flush();
    q('.course-text a[href="https://doc.rust-lang.org/cargo/"]').click();
    expect(links).toEqual(["https://doc.rust-lang.org/cargo/"]);
    // The reader never writes the old hh.course.* key.
    expect(localStorage.length).toBe(0);
  });

  it("offers Back to <host> while a hidden web view exists, and Back to steps when asked", async () => {
    let webHost: string | null = null;
    const back: string[] = [];
    make(rustBook, { webHost: () => webHost, onBackToWeb: () => back.push("web") });
    await reader.show(HELLO);
    await flush();
    expect(host.querySelector(".cp-back-web")).toBeNull();
    webHost = "nand2tetris.github.io";
    reader.refreshBar();
    expect(q(".cp-back-web").textContent).toBe("Back to nand2tetris.github.io");
    q(".cp-back-web").click();
    expect(back).toEqual(["web"]);
    expect(host.querySelector(".cp-back-steps")).toBeNull();
    reader.dispose();
    host.remove();
    make(rustBook, { onBackToSteps: () => back.push("steps") });
    await reader.show(HELLO);
    await flush();
    q(".cp-back-steps").click();
    expect(back).toEqual(["web", "steps"]);
  });
});
describe("reading progress", () => {
  const HELLO_KEY = "rust-book/ch01-03-hello-cargo";
  /** What the reader's scroll area measures, since jsdom has no layout. */
  let layout: { scrollHeight: number; clientHeight: number; tops: Record<string, number> };
  const scroller = () => q(".cp-scroll");
  const scrollTo = (top: number) => {
    scroller().scrollTop = top;
    scroller().dispatchEvent(new Event("scroll"));
  };
  beforeEach(() => {
    layout = { scrollHeight: 2000, clientHeight: 500, tops: { "hello-cargo": 0, "creating-a-project-with-cargo": 1000 } };
    const inScroll = (el: Element) => el.classList.contains("cp-scroll");
    vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockImplementation(function (this: HTMLElement) {
      return inScroll(this) ? layout.scrollHeight : 0;
    });
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(function (this: HTMLElement) {
      return inScroll(this) ? layout.clientHeight : 0;
    });
    // A heading's top on screen is its place in the text minus how far the text is scrolled.
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      const top = layout.tops[this.id];
      const scroll = this.closest(".cp-scroll");
      const y = top === undefined || !scroll ? 0 : top - scroll.scrollTop;
      return { x: 0, y, top: y, left: 0, right: 0, bottom: y, width: 0, height: 0, toJSON: () => ({}) } as DOMRect;
    });
  });

  it("code blocks get a Copy button", async () => {
    extraPages = { "ch01-03-hello-cargo": "## Hello, Cargo!\n\n```console\n$ cargo new hello_cargo\n```\n\nText.\n" };
    make();
    await reader.show(HELLO);
    await flush();
    const block = q(".course-text .code-block");
    expect(block.querySelector("pre code")?.textContent).toContain("$ cargo new hello_cargo");
    expect(block.querySelector(".code-copy")?.getAttribute("aria-label")).toBe("Copy code");
  });

  it("the bar follows the scroll, and the position is saved and comes back", async () => {
    make();
    await reader.show(HELLO);
    await flush();
    const bar = q(".cp-progress");
    expect(bar.hidden).toBe(false);
    expect(bar.getAttribute("role")).toBe("progressbar");
    expect(bar.title).toBe("0% read");
    scrollTo(1200);
    expect(bar.title).toBe("80% read");
    expect(q(".cp-progress-fill").style.width).toBe("80%");
    // Changing page saves where the reader was.
    q(".cp-next").click();
    await flush();
    expect(learning.page(HELLO_KEY)).toMatchObject({ pos: 0.8, anchor: "creating-a-project-with-cargo", anchor_offset: 0.2, max: 0.8, read: false });
    expect(await learning.flush()).toEqual([]);
    expect(calls("learning_set_page").map((c) => c[1])).toContainEqual({
      key: HELLO_KEY,
      patch: { pos: 0.8, anchor: "creating-a-project-with-cargo", anchor_offset: 0.2, max: 0.8, read: false },
    });
    // A narrower column makes the text longer; the heading keeps the place.
    layout = { scrollHeight: 3000, clientHeight: 500, tops: { "hello-cargo": 0, "creating-a-project-with-cargo": 1500 } };
    q(".cp-prev").click();
    await flush();
    expect(scroller().scrollTop).toBe(1800);
    expect(bar.title).toBe("72% read");
  });

  it("a page without its heading falls back to the saved fraction", async () => {
    learning.setPage(HELLO_KEY, { pos: 0.5, anchor: "gone", anchor_offset: 0.3, max: 0.5, read: false });
    make();
    await reader.show(HELLO);
    await flush();
    expect(scroller().scrollTop).toBe(750);
  });

  it("a page read to the end, or one that fits, counts as read", async () => {
    make();
    await reader.show(HELLO);
    await flush();
    scrollTo(1500);
    scrollTo(150);
    reader.hide();
    // Scrolling back up keeps max and read.
    expect(learning.page(HELLO_KEY)).toMatchObject({ pos: 0.1, max: 1, read: true });
    layout.scrollHeight = 500;
    await reader.show(VARS);
    await flush();
    expect(learning.page("rust-book/ch03-01-variables-and-mutability")).toMatchObject({ read: true, pos: 1 });
    expect(q(".cp-progress").title).toBe("100% read");
  });

  it("Contents marks read and started pages and counts them", async () => {
    learning.setPage(HELLO_KEY, { pos: 1, anchor: null, anchor_offset: 0, max: 1, read: true });
    learning.setPage("rust-book/ch03-01-variables-and-mutability", { pos: 0.3, anchor: null, anchor_offset: 0, max: 0.3, read: false });
    make({ ...rustBook, reading: [{ source: "rust-book", from: "ch01-03-hello-cargo", to: "ch03-01-variables-and-mutability" }] });
    await reader.show(HELLO);
    await flush();
    q(".cp-contents").click();
    expect(q(".cp-toc-summary").textContent).toBe("This activity: 1 of 2 pages read \u00b7 The Rust Book: 1 of 3");
    const items = [...host.querySelectorAll<HTMLElement>(".cp-toc-item")];
    expect(items.map((i) => i.classList.contains("in-scope"))).toEqual([false, true, true]);
    expect(items[0].querySelector(".cp-toc-mark")).toBeNull();
    expect(items[1].querySelector(".cp-toc-mark.read")?.getAttribute("aria-label")).toBe("Read");
    expect(items[2].querySelector(".cp-toc-mark.started")?.getAttribute("aria-label")).toBe("Started");
    expect(items[1].textContent).toBe("1.3 Hello, Cargo!");
  });

  it("an activity without reading counts only the source", async () => {
    const web = catalog.activities.find((a) => a.id === "repair-01-safety")!;
    make(web);
    await reader.show(HELLO);
    await flush();
    q(".cp-contents").click();
    expect(q(".cp-toc-summary").textContent).toBe("The Rust Book: 0 of 3 pages read");
  });

  it("the page shown goes to the learning data as last_url", async () => {
    make();
    await reader.show(`${VARS}#shadowing`);
    await flush();
    expect(learning.activity("rust-book")?.last_url).toBe(`${VARS}#shadowing`);
    scrollTo(600);
    reader.hide();
    expect(learning.page("rust-book/ch03-01-variables-and-mutability")?.pos).toBeGreaterThan(0);
  });
});
describe("licence text", () => {
  it("joins hard-wrapped paragraphs", () => {
    expect(unwrapParagraphs("Permission is hereby\ngranted, free\n\n  THE SOFTWARE IS\r\n  PROVIDED\n")).toBe("Permission is hereby granted, free\n\nTHE SOFTWARE IS PROVIDED");
  });
});
