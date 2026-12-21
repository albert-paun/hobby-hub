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

import { setExtraBrowserHosts } from "../browserHosts";
import { createCoursePane, LOAD_TIMEOUT_MS, opensInBrowser, readLabel, resolveCourseUrl, slugify, startUrl, type CoursePane } from "../workbench/coursePane";

const BOOK = "https://doc.rust-lang.org/book/";
const HELLO = `${BOOK}ch01-03-hello-cargo.html`;
const VARS = `${BOOK}ch03-01-variables-and-mutability.html`;
const rustBook = catalog.activities.find((a) => a.id === "rust-book")!;

let pane: CoursePane;
let statuses: [string, boolean | undefined][];
let browserFor: (url: string) => boolean;

const flush = async () => {
  for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0));
};
const calls = (cmd: string) => invoke.mock.calls.filter((c) => c[0] === cmd);
const q = <T extends HTMLElement = HTMLElement>(sel: string) => pane.el.querySelector<T>(sel)!;

function make(activity: Activity = rustBook) {
  pane = createCoursePane({ activity, index: courseIndex, onStatus: (m, e) => statuses.push([m, e]) });
  document.body.append(pane.el);
}

beforeEach(() => {
  localStorage.clear();
  statuses = [];
  browserFor = opensInBrowser;
  invoke.mockReset();
  invoke.mockImplementation(async (cmd: string, args?: Record<string, unknown>) => {
    switch (cmd) {
      case "content_page":
        if (!(String(args?.page) in coursePages)) throw new Error("no such page");
        return coursePages[String(args?.page)];
      case "content_licence":
        return `${String(args?.file)} text`;
      case "web_pane_open":
        return browserFor(String(args?.url)) ? "browser" : "pane";
      case "web_pane_bounds":
      case "web_pane_hide":
      case "web_pane_close":
      case "web_pane_back":
      case "web_pane_reload":
        return undefined;
      default:
        throw new Error(`unexpected command ${cmd}`);
    }
  });
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(() => {
  pane?.dispose();
  pane?.el.remove();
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

describe("Course pane", () => {
  it("renders a page with the attribution footer and its Licence link", async () => {
    make();
    await pane.open(HELLO);
    await flush();
    expect(pane.isOpen()).toBe(true);
    expect(pane.el.hidden).toBe(false);
    expect(calls("content_page")[0][1]).toEqual({ source: "rust-book", page: "ch01-03-hello-cargo" });
    expect(q(".course-text h2").textContent).toBe("Hello, Cargo!");
    expect(q(".course-text h2").id).toBe("hello-cargo");
    expect(q(".cp-page").textContent).toBe("1.3 Hello, Cargo!");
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
    await pane.open(HELLO);
    await flush();
    expect(q<HTMLButtonElement>(".cp-prev").disabled).toBe(false);
    expect(q(".cp-nav-next").textContent).toBe("Next: 3.1 Variables and Mutability");
    q(".cp-next").click();
    await flush();
    expect(q(".cp-page").textContent).toBe("3.1 Variables and Mutability");
    expect(q<HTMLButtonElement>(".cp-next").disabled).toBe(true);
    expect(pane.el.querySelector(".cp-nav-next")).toBeNull();
    q(".cp-nav-prev").click();
    await flush();
    expect(q(".cp-page").textContent).toBe("1.3 Hello, Cargo!");
    q(".cp-contents").click();
    expect(q(".cp-toc").hidden).toBe(false);
    expect(q('.cp-toc-item[aria-current="page"]').textContent).toBe("1.3 Hello, Cargo!");
    [...pane.el.querySelectorAll<HTMLElement>(".cp-toc-item")][0].click();
    await flush();
    expect(q(".cp-toc").hidden).toBe(true);
    expect(q(".course-text h1").textContent).toBe("The Rust Programming Language");
  });

  it("scrolls to the anchor", async () => {
    make();
    await pane.open(`${VARS}#shadowing`);
    await flush();
    const shadowing = q("#shadowing");
    expect(shadowing.textContent).toBe("Shadowing");
    expect(shadowing.scrollIntoView).toHaveBeenCalled();
    expect(vi.mocked(Element.prototype.scrollIntoView).mock.contexts).toContain(shadowing);
  });

  it("a link to another bundled page stays in the reader", async () => {
    make();
    await pane.open(HELLO);
    await flush();
    q('.course-text a[href$="#shadowing"]').click();
    await flush();
    expect(calls("content_page").at(-1)![1]).toEqual({ source: "rust-book", page: "ch03-01-variables-and-mutability" });
    expect(calls("web_pane_open")).toHaveLength(0);
    expect(localStorage.getItem("hh.course.rust-book")).toBe(`${VARS}#shadowing`);
  });

  it("an external link shows in the embedded browser view", async () => {
    make();
    await pane.open(HELLO);
    await flush();
    q('.course-text a[href="https://doc.rust-lang.org/cargo/"]').click();
    await flush();
    const [, args] = calls("web_pane_open")[0];
    // The page height lets the backend place the view below the title bar.
    expect(args).toEqual({ url: "https://doc.rust-lang.org/cargo/", bounds: { x: 0, y: 0, width: 0, height: 0, viewportHeight: 768 } });
    expect(q(".cp-web-host").hidden).toBe(false);
    expect(q(".cp-scroll").hidden).toBe(true);
    expect(q(".cp-source").textContent).toBe("doc.rust-lang.org");
    // Page events fill in the title; a refused browser-only page offers the browser.
    events.cb!({ payload: { url: "https://doc.rust-lang.org/cargo/", loading: false } });
    events.cb!({ payload: { title: "The Cargo Book" } });
    expect(q(".cp-page").textContent).toBe("The Cargo Book");
    events.cb!({ payload: { blocked: "https://discord.com/invite/x" } });
    expect(q(".cp-notice").hidden).toBe(false);
    expect(q(".cp-notice").textContent).toContain("discord.com opens in your browser.");
    // Back to the book from the web view.
    q(".cp-to-reader").click();
    await flush();
    expect(calls("web_pane_hide")).toHaveLength(1);
    expect(q(".cp-scroll").hidden).toBe(false);
  });

  it("a page that never finishes loading offers Reload and Open in browser", async () => {
    make();
    await pane.open("https://learngitbranching.js.org/");
    await flush();
    events.cb!({ payload: { url: "https://learngitbranching.js.org/", loading: false } });
    vi.useFakeTimers();
    try {
      events.cb!({ payload: { url: "https://learngitbranching.js.org/", loading: true } });
      vi.advanceTimersByTime(LOAD_TIMEOUT_MS - 1);
      expect(q(".cp-notice").hidden).toBe(true);
      expect(q(".cp-page").textContent).toBe("Loading...");
      vi.advanceTimersByTime(1);
      expect(q(".cp-notice").hidden).toBe(false);
      expect(q(".cp-notice").textContent).toContain("This page has not loaded.");
      expect(q(".cp-page").textContent).toBe("Not loaded");
      q(".cp-notice-reload").click();
      expect(calls("web_pane_reload")).toHaveLength(1);
      // A late finish clears it.
      events.cb!({ payload: { url: "https://learngitbranching.js.org/", loading: false } });
      expect(q(".cp-notice").hidden).toBe(true);
      expect(q(".cp-page").textContent).toBe("");
    } finally {
      vi.useRealTimers();
    }
  });
  it("web pages open wider than the reader, unless the user sized the pane", async () => {
    pane = createCoursePane({
      activity: rustBook,
      index: courseIndex,
      onStatus: () => {},
      defaultWidth: (kind) => (kind === "web" ? 600 : 400),
      maxWidth: () => 560,
    });
    document.body.append(pane.el);
    await pane.open(HELLO);
    await flush();
    expect(pane.el.style.width).toBe("400px");
    await pane.open("https://learngitbranching.js.org/");
    await flush();
    // Capped by the widest the pane may be.
    expect(pane.el.style.width).toBe("560px");
  });
  it("a page that opens in the browser leaves the reader as it was", async () => {
    make();
    await pane.open(HELLO);
    await flush();
    // A browser-only host never flips the pane.
    await pane.open("https://discord.gg/abc");
    expect(calls("web_pane_open")[0][1]).toMatchObject({ url: "https://discord.gg/abc" });
    expect(q(".cp-scroll").hidden).toBe(false);
    expect(q(".cp-web-host").hidden).toBe(true);
    expect(statuses).toEqual([["Opened in your browser", undefined]]);
    // The backend has the last word: a "browser" answer puts the reader back.
    browserFor = () => true;
    await pane.open("https://example.org/");
    expect(q(".cp-scroll").hidden).toBe(false);
    expect(q(".cp-web-host").hidden).toBe(true);
    expect(q(".cp-page").textContent).toBe("1.3 Hello, Cargo!");
    expect(localStorage.getItem("hh.course.rust-book")).toBe(HELLO);
  });

  it("a browser page asked for while closed keeps the pane closed", async () => {
    make();
    await pane.open("https://discord.gg/abc");
    expect(pane.isOpen()).toBe(false);
    expect(pane.el.hidden).toBe(true);
  });

  it("closing hides the web view and remembers it was closed", async () => {
    make();
    await pane.open("https://portswigger.net/web-security");
    await flush();
    expect(pane.isOpen()).toBe(true);
    q(".cp-close").click();
    expect(calls("web_pane_hide")).toHaveLength(1);
    expect(pane.isOpen()).toBe(false);
    expect(localStorage.getItem("hh.course.rust-book")).toBe("");
    expect(startUrl(rustBook, courseIndex)).toBeNull();
    // Read in the title bar brings the same page back.
    await pane.toggle();
    expect(calls("web_pane_open").at(-1)![1]).toMatchObject({ url: "https://portswigger.net/web-security" });
    pane.dispose();
    expect(calls("web_pane_close")).toHaveLength(1);
  });

  it("starts at the page last read, else the first bundled read target", () => {
    expect(startUrl(rustBook, courseIndex)).toBe(HELLO);
    localStorage.setItem("hh.course.rust-book", `${VARS}#shadowing`);
    expect(startUrl(rustBook, courseIndex)).toBe(`${VARS}#shadowing`);
    // A web page never loads unasked.
    localStorage.setItem("hh.course.rust-book", "https://portswigger.net/");
    expect(startUrl(rustBook, courseIndex)).toBeNull();
    const repair = catalog.activities.find((a) => a.id === "repair-01-safety")!;
    expect(startUrl(repair, courseIndex)).toBeNull();
  });
});
