import { afterEach, describe, expect, it, vi } from "vitest";
import type { ISearchOptions, ISearchResultChangeEvent } from "@xterm/addon-search";
import { countLabel, createFindBar, domTextBackend, findMatches, step, textareaBackend, xtermBackend, type SearchLike } from "../ui/findBar";

afterEach(() => {
  vi.useRealTimers();
  window.getSelection()?.removeAllRanges();
  document.body.replaceChildren();
});

const key = (el: Element, k: string, shiftKey = false) => el.dispatchEvent(new KeyboardEvent("keydown", { key: k, shiftKey, bubbles: true }));
const typeInto = (input: HTMLInputElement, value: string) => {
  input.value = value;
  input.dispatchEvent(new Event("input"));
};

describe("findMatches", () => {
  it("matches case-insensitively without overlaps", () => {
    expect(findMatches("Rust rust RUST", "rust")).toEqual([0, 5, 10]);
    expect(findMatches("aaaa", "aa")).toEqual([0, 2]);
    expect(findMatches("abc", "")).toEqual([]);
    expect(findMatches("abc", "x")).toEqual([]);
  });

  it("falls back to case-sensitive matching when lower-casing changes the length", () => {
    // "İ" lower-cases to two code units, which would shift every offset after it.
    const text = "İstanbul istanbul Istanbul";
    expect(text.toLowerCase().length).not.toBe(text.length);
    expect(findMatches(text, "istanbul")).toEqual([9]);
    expect(findMatches(text, "Istanbul")).toEqual([18]);
  });
});

describe("step", () => {
  it("wraps around in both directions", () => {
    expect(step(0, 3, 1)).toBe(1);
    expect(step(2, 3, 1)).toBe(0);
    expect(step(0, 3, -1)).toBe(2);
    expect(step(-1, 3, 1)).toBe(0);
    expect(step(-1, 3, -1)).toBe(2);
    expect(step(5, 3, 1)).toBe(0);
    expect(step(0, 0, 1)).toBe(-1);
  });

  it("labels the count", () => {
    expect(countLabel("", { index: -1, count: 0 })).toBe("");
    expect(countLabel("x", { index: -1, count: 0 })).toBe("No results");
    expect(countLabel("x", { index: 1, count: 5 })).toBe("2 of 5");
  });
});

describe("find bar over a textarea", () => {
  const setup = (text: string) => {
    const column = document.body.appendChild(document.createElement("div"));
    const textarea = column.appendChild(document.createElement("textarea"));
    textarea.value = text;
    const host = document.body.appendChild(document.createElement("div"));
    return { column, textarea, host };
  };
  const parts = (host: HTMLElement) => ({
    input: host.querySelector<HTMLInputElement>(".find-input")!,
    count: () => host.querySelector(".find-count")?.textContent,
  });

  it("steps through matches, wrapping, and Esc selects the current match", () => {
    const { column, textarea, host } = setup("one two One three one");
    const onClose = vi.fn();
    createFindBar(host, textareaBackend(textarea), onClose);
    const { input, count } = parts(host);
    expect(document.activeElement).toBe(input);
    expect(column.classList.contains("find-anchor")).toBe(true);
    typeInto(input, "one");
    expect(count()).toBe("1 of 3");
    key(input, "Enter");
    expect(count()).toBe("2 of 3");
    key(input, "Enter");
    key(input, "Enter");
    expect(count()).toBe("1 of 3");
    key(input, "Enter", true);
    expect(count()).toBe("3 of 3");
    host.querySelector<HTMLButtonElement>(".find-prev")!.click();
    expect(count()).toBe("2 of 3");
    // Editing the text recomputes the matches.
    textarea.value = "one two One";
    textarea.dispatchEvent(new Event("input"));
    expect(count()).toBe("2 of 2");
    typeInto(input, "zzz");
    expect(count()).toBe("No results");
    typeInto(input, "two");
    expect(count()).toBe("1 of 1");
    key(input, "Escape");
    expect(host.querySelector(".find-bar")).toBeNull();
    expect(column.querySelector(".find-layer")).toBeNull();
    expect(column.classList.contains("find-anchor")).toBe(false);
    expect(document.activeElement).toBe(textarea);
    expect([textarea.selectionStart, textarea.selectionEnd]).toEqual([4, 7]);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("prefills the selected text and searches it", () => {
    const { textarea, host } = setup("alpha beta alpha");
    textarea.setSelectionRange(0, 5);
    createFindBar(host, textareaBackend(textarea));
    const { input, count } = parts(host);
    expect(input.value).toBe("alpha");
    expect(count()).toBe("1 of 2");
    host.querySelector<HTMLButtonElement>(".find-close")!.click();
    expect(host.querySelector(".find-bar")).toBeNull();
  });
});

describe("find bar over a terminal", () => {
  const fakeSearch = () => {
    let listener: ((e: ISearchResultChangeEvent) => void) | null = null;
    const dispose = vi.fn();
    const search = {
      findNext: vi.fn<(term: string, options?: ISearchOptions) => boolean>(() => true),
      findPrevious: vi.fn<(term: string, options?: ISearchOptions) => boolean>(() => true),
      clearDecorations: vi.fn(),
      onDidChangeResults: (cb: (e: ISearchResultChangeEvent) => void) => {
        listener = cb;
        return { dispose };
      },
    } satisfies SearchLike;
    return { search, dispose, fire: (e: ISearchResultChangeEvent) => listener?.(e) };
  };

  it("searches case-insensitively with the terminal's colours and shows the count", () => {
    const { search, dispose, fire } = fakeSearch();
    const term = { focus: vi.fn(), getSelection: () => "" };
    const host = document.body.appendChild(document.createElement("div"));
    createFindBar(host, xtermBackend(term, search));
    const input = host.querySelector<HTMLInputElement>(".find-input")!;
    const count = () => host.querySelector(".find-count")?.textContent;
    typeInto(input, "error");
    const colours = {
      matchBackground: "#3a3a3a",
      matchOverviewRuler: "#3a3a3a",
      activeMatchBackground: "#7a6520",
      activeMatchColorOverviewRuler: "#ffd23f",
    };
    expect(search.findNext).toHaveBeenLastCalledWith("error", { caseSensitive: false, incremental: true, decorations: colours });
    key(input, "Enter");
    expect(search.findNext).toHaveBeenLastCalledWith("error", { caseSensitive: false, incremental: false, decorations: colours });
    key(input, "Enter", true);
    expect(search.findPrevious).toHaveBeenLastCalledWith("error", { caseSensitive: false, incremental: false, decorations: colours });
    fire({ resultIndex: -1, resultCount: 0 });
    expect(count()).toBe("No results");
    fire({ resultIndex: 1, resultCount: 3 });
    expect(count()).toBe("2 of 3");
    key(input, "Escape");
    expect(search.clearDecorations).toHaveBeenCalled();
    expect(dispose).toHaveBeenCalled();
    expect(term.focus).toHaveBeenCalled();
    expect(host.querySelector(".find-bar")).toBeNull();
  });

  it("prefills the terminal selection", () => {
    const { search } = fakeSearch();
    const host = document.body.appendChild(document.createElement("div"));
    createFindBar(host, xtermBackend({ focus: () => {}, getSelection: () => "cargo" }, search));
    expect(host.querySelector<HTMLInputElement>(".find-input")!.value).toBe("cargo");
    expect(search.findNext).toHaveBeenCalledWith("cargo", expect.objectContaining({ caseSensitive: false }));
  });
});
describe("find bar over a page", () => {
  const page = (html: string) => {
    const root = document.body.appendChild(document.createElement("main"));
    root.innerHTML = html;
    const dock = document.createElement("div");
    root.prepend(dock);
    return { root, dock };
  };
  const open = (root: HTMLElement, dock: HTMLElement) => {
    const backend = domTextBackend(root, { keep: dock });
    const bar = createFindBar(dock, backend);
    const input = dock.querySelector<HTMLInputElement>(".find-input")!;
    const count = () => dock.querySelector(".find-count")?.textContent;
    return { backend, bar, input, count };
  };
  const selected = () => window.getSelection()?.toString();
  it("outlines the current match's button, where WebKit paints no highlight, and only while it is current", () => {
    class FakeHighlight extends Set<Range> {
      constructor(...ranges: Range[]) {
        super(ranges);
      }
    }
    vi.stubGlobal("Highlight", FakeHighlight);
    vi.stubGlobal("CSS", { highlights: new Map() });
    vi.stubGlobal("requestAnimationFrame", (cb: () => void) => setTimeout(cb, 0));
    try {
      const { root, dock } = page("<button>Rust one</button><p>Rust two</p>");
      const { input } = open(root, dock);
      typeInto(input, "rust");
      const button = root.querySelector(":scope > button")!;
      expect(button.hasAttribute("data-hh-find-current")).toBe(true);
      key(input, "Enter");
      expect(button.hasAttribute("data-hh-find-current")).toBe(false);
      key(input, "Enter");
      expect(button.hasAttribute("data-hh-find-current")).toBe(true);
      key(input, "Escape");
      expect(button.hasAttribute("data-hh-find-current")).toBe(false);
    } finally {
      vi.unstubAllGlobals();
    }
  });
  it("clips ellipsized lines while open, so the current match paints, and stops on close", () => {
    const { root, dock } = page("<p>Rust</p>");
    const { input } = open(root, dock);
    expect(root.classList.contains("hh-finding")).toBe(true);
    key(input, "Escape");
    expect(root.classList.contains("hh-finding")).toBe(false);
  });
  it("matches across nodes and selects the current match without changing the DOM", () => {
    const { root, dock } = page("<p>The <b>Rust</b>acean book</p><p>rustacean</p>");
    const before = root.innerHTML;
    const { input, count, bar } = open(root, dock);
    typeInto(input, "rustacean");
    expect(count()).toBe("1 of 2");
    // jsdom has no CSS.highlights, so the fallback selects the current match.
    expect(selected()).toBe("Rustacean");
    key(input, "Enter");
    expect(count()).toBe("2 of 2");
    bar.next();
    expect(count()).toBe("1 of 2");
    bar.prev();
    expect(count()).toBe("2 of 2");
    key(input, "Escape");
    expect(dock.querySelector(".find-bar")).toBeNull();
    dock.remove();
    expect(root.innerHTML).toBe(before.replace("<div></div>", ""));
  });
  it("skips hidden content, field values, other finds, editors and terminals", () => {
    const { root, dock } = page(
      [
        "<p>cargo one</p>",
        "<p hidden>cargo hidden</p>",
        "<details><summary>cargo summary</summary><p>cargo closed</p></details>",
        "<details open><summary>s</summary><p>cargo open</p></details>",
        '<div class="find-bar">cargo bar</div>',
        '<div class="monaco-editor">cargo editor</div>',
        '<div class="xterm">cargo terminal</div>',
        "<textarea>cargo field</textarea>",
        "<script>cargo</script>",
      ].join(""),
    );
    const { input, count } = open(root, dock);
    typeInto(input, "cargo");
    // one, summary, open
    expect(count()).toBe("1 of 3");
  });
  it("re-searches after a content change without scrolling and keeps the current match", async () => {
    vi.useFakeTimers();
    const { root, dock } = page("<p>step one</p><p>step two</p><p>step three</p>");
    const { input, count } = open(root, dock);
    typeInto(input, "step");
    key(input, "Enter");
    expect(count()).toBe("2 of 3");
    const scrollBy = vi.spyOn(window, "scrollBy").mockImplementation(() => {});
    root.append(Object.assign(document.createElement("p"), { textContent: "step four" }));
    await vi.advanceTimersByTimeAsync(200);
    expect(count()).toBe("2 of 4");
    expect(selected()).toBe("step");
    expect(scrollBy).not.toHaveBeenCalled();
    // A view re-render removes the bar's host; it is put back first.
    root.replaceChildren(Object.assign(document.createElement("p"), { textContent: "step again" }));
    await vi.advanceTimersByTimeAsync(200);
    expect(root.firstElementChild).toBe(dock);
    expect(count()).toBe("1 of 1");
    scrollBy.mockRestore();
  });
  it("never loops: its own count changes trigger no search", async () => {
    vi.useFakeTimers();
    const { root, dock } = page("<p>alpha beta alpha</p>");
    const backend = domTextBackend(root, { keep: dock });
    const search = vi.spyOn(backend, "search");
    createFindBar(dock, backend);
    const input = dock.querySelector<HTMLInputElement>(".find-input")!;
    typeInto(input, "alpha");
    expect(search).toHaveBeenCalledTimes(1);
    const runs = vi.fn();
    backend.onResults(runs);
    dock.querySelector(".find-count")!.textContent = "changed";
    await vi.advanceTimersByTimeAsync(1000);
    expect(search).toHaveBeenCalledTimes(1);
    expect(runs).not.toHaveBeenCalled();
  });
  it("closing returns focus and ignores later changes", async () => {
    vi.useFakeTimers();
    const { root, dock } = page('<p>word</p><button id="b">x</button>');
    const button = root.querySelector<HTMLButtonElement>("#b")!;
    button.focus();
    const backend = domTextBackend(root, { keep: dock });
    const bar = createFindBar(dock, backend);
    const runs = vi.fn();
    backend.onResults(runs);
    bar.close();
    expect(document.activeElement).toBe(button);
    root.append("word");
    await vi.advanceTimersByTimeAsync(500);
    expect(runs).not.toHaveBeenCalled();
  });
});
