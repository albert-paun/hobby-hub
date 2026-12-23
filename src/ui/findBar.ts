// One-line Find bar for the terminal, the Writing editor and the app's pages.
// The bar is the same for all; a FindBackend does the matching and the
// highlighting.
import type { ISearchOptions, ISearchResultChangeEvent } from "@xterm/addon-search";
import type { Terminal } from "@xterm/xterm";
import { h } from "./dom";
import { chevronDown, chevronUp, x } from "./icons";

export type FindDirection = "next" | "prev" | "same";

export interface FindResults {
  /** The current match, 0-based; -1 when there is none. */
  index: number;
  count: number;
}

export interface FindBackend {
  /** Updates the current match: the next, the previous, or the nearest for a changed query. */
  search(query: string, dir: FindDirection): void;
  onResults(cb: (r: FindResults) => void): void;
  /** Clears highlights and returns focus to the editor. */
  close(): void;
  /** The selected text, to prefill the search input. */
  selection?(): string;
}

export interface FindBar {
  el: HTMLElement;
  /** Focus the input and select its text (Cmd+F while the bar is open). */
  focus(): void;
  /** The next match (Cmd+G). */
  next(): void;
  /** The previous match (Cmd+Shift+G). */
  prev(): void;
  close(): void;
}

/**
 * Start offsets of `query` in `text`, case-insensitive. When lower-casing
 * changes a length (rare characters), matching is case-sensitive so the
 * offsets stay right.
 */
export function findMatches(text: string, query: string): number[] {
  if (!query) return [];
  let hay = text;
  let needle = query;
  const lowerText = text.toLowerCase();
  const lowerQuery = query.toLowerCase();
  if (lowerText.length === text.length && lowerQuery.length === query.length) {
    hay = lowerText;
    needle = lowerQuery;
  }
  const out: number[] = [];
  for (let i = hay.indexOf(needle); i !== -1; i = hay.indexOf(needle, i + needle.length)) out.push(i);
  return out;
}

/** The next (1) or previous (-1) match index, wrapping around; -1 when there are none. */
export function step(index: number, count: number, dir: 1 | -1): number {
  if (count <= 0) return -1;
  if (index < 0 || index >= count) return dir > 0 ? 0 : count - 1;
  return (index + dir + count) % count;
}

export function countLabel(query: string, r: FindResults): string {
  if (!query) return "";
  if (r.count === 0) return "No results";
  // The terminal add-on stops counting at its highlight limit.
  if (r.index < 0) return `${r.count}+ results`;
  return `${r.index + 1} of ${r.count}`;
}

export function createFindBar(host: HTMLElement, backend: FindBackend, onClose?: () => void): FindBar {
  const input = h("input", { type: "text", class: "find-input", placeholder: "Find", "aria-label": "Find", spellcheck: "false" });
  const count = h("span", { class: "find-count", role: "status", "aria-live": "polite" });
  const search = (dir: FindDirection) => backend.search(input.value, dir);
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    el.remove();
    backend.close();
    onClose?.();
  };
  const el = h(
    "div",
    { class: "find-bar", role: "search" },
    input,
    count,
    h("button", { class: "icon-btn find-prev", "aria-label": "Previous match", title: "Previous match (Shift+Enter)", onclick: () => search("prev") }, chevronUp(14)),
    h("button", { class: "icon-btn find-next", "aria-label": "Next match", title: "Next match (Enter)", onclick: () => search("next") }, chevronDown(14)),
    h("button", { class: "icon-btn find-close", "aria-label": "Close find", title: "Close (Esc)", onclick: close }, x(14)),
  );
  backend.onResults((r) => {
    count.textContent = countLabel(input.value, r);
  });
  input.addEventListener("input", () => search("same"));
  input.addEventListener("keydown", (ev) => {
    if (ev.key === "Enter") {
      ev.preventDefault();
      search(ev.shiftKey ? "prev" : "next");
    } else if (ev.key === "Escape") {
      ev.preventDefault();
      ev.stopPropagation();
      close();
    }
  });
  const selected = backend.selection?.() ?? "";
  if (selected && !selected.includes("\n")) input.value = selected;
  host.append(el);
  const focus = () => {
    input.focus();
    input.select();
  };
  focus();
  if (input.value) search("same");
  return { el, focus, next: () => search("next"), prev: () => search("prev"), close };
}

// Copied from the textarea so the mirror wraps its text the same way.
const MIRROR_PROPS = [
  "box-sizing",
  "width",
  "padding-top",
  "padding-right",
  "padding-bottom",
  "padding-left",
  "border-top-width",
  "border-right-width",
  "border-bottom-width",
  "border-left-width",
  "font-family",
  "font-size",
  "font-weight",
  "font-style",
  "letter-spacing",
  "line-height",
  "text-transform",
  "word-spacing",
  "tab-size",
];

interface Rect {
  top: number;
  left: number;
  width: number;
  height: number;
}

/** Rectangles of text[start, end) inside the textarea, in its parent's coordinates. */
function matchRects(textarea: HTMLTextAreaElement, start: number, end: number): Rect[] {
  const parent = textarea.parentElement;
  if (!parent) return [];
  const style = getComputedStyle(textarea);
  const mirror = document.createElement("div");
  for (const prop of MIRROR_PROPS) mirror.style.setProperty(prop, style.getPropertyValue(prop));
  Object.assign(mirror.style, {
    position: "absolute",
    visibility: "hidden",
    top: "0",
    left: "0",
    whiteSpace: "pre-wrap",
    overflowWrap: "break-word",
  });
  const mark = document.createElement("span");
  mark.textContent = textarea.value.slice(start, end);
  mirror.append(textarea.value.slice(0, start), mark, textarea.value.slice(end));
  parent.append(mirror);
  const base = mirror.getBoundingClientRect();
  const dx = textarea.offsetLeft - textarea.scrollLeft;
  const dy = textarea.offsetTop - textarea.scrollTop;
  const rects = [...mark.getClientRects()].map((r) => ({ top: r.top - base.top + dy, left: r.left - base.left + dx, width: r.width, height: r.height }));
  mirror.remove();
  return rects;
}

/** Find in a textarea. Focus stays in the bar, so an overlay shows the current match. */
export function textareaBackend(textarea: HTMLTextAreaElement): FindBackend {
  let query = "";
  let matches: number[] = [];
  let index = -1;
  let notify: (r: FindResults) => void = () => {};
  const anchor = textarea.selectionStart ?? 0;
  const parent = textarea.parentElement;
  const layer = h("div", { class: "find-layer", "aria-hidden": "true" });
  parent?.classList.add("find-anchor");
  parent?.append(layer);
  const draw = () => {
    layer.replaceChildren();
    if (index < 0) return;
    const start = matches[index];
    const marks = matchRects(textarea, start, start + query.length).map((r) => {
      const mark = h("div", { class: "find-mark" });
      Object.assign(mark.style, { top: `${r.top}px`, left: `${r.left}px`, width: `${r.width}px`, height: `${r.height}px` });
      return mark;
    });
    layer.append(...marks);
    marks[0]?.scrollIntoView?.({ block: "center" });
  };
  const run = (dir: FindDirection) => {
    const from = index >= 0 ? matches[index] : anchor;
    matches = findMatches(textarea.value, query);
    if (dir === "same") {
      index = matches.findIndex((m) => m >= from);
      if (index === -1 && matches.length) index = 0;
    } else {
      index = step(index, matches.length, dir === "next" ? 1 : -1);
    }
    draw();
    notify({ index, count: matches.length });
  };
  const onInput = () => run("same");
  textarea.addEventListener("input", onInput);
  return {
    search(q, dir) {
      if (q !== query) index = -1;
      query = q;
      run(dir);
    },
    onResults(cb) {
      notify = cb;
    },
    selection: () => textarea.value.slice(textarea.selectionStart, textarea.selectionEnd),
    close() {
      textarea.removeEventListener("input", onInput);
      layer.remove();
      parent?.classList.remove("find-anchor");
      textarea.focus();
      if (index >= 0) textarea.setSelectionRange(matches[index], matches[index] + query.length);
    },
  };
}

/** The parts of the xterm SearchAddon the backend uses. */
export interface SearchLike {
  findNext(term: string, options?: ISearchOptions): boolean;
  findPrevious(term: string, options?: ISearchOptions): boolean;
  clearDecorations(): void;
  onDidChangeResults(listener: (e: ISearchResultChangeEvent) => void): { dispose(): void };
}

/** Colours are #RRGGBB, as the add-on requires: the selection grey and the cursor yellow darkened. */
export const TERMINAL_DECORATIONS: NonNullable<ISearchOptions["decorations"]> = {
  matchBackground: "#3a3a3a",
  matchOverviewRuler: "#3a3a3a",
  activeMatchBackground: "#7a6520",
  activeMatchColorOverviewRuler: "#ffd23f",
};

/** Find in a terminal's output and scrollback. */
export function xtermBackend(term: Pick<Terminal, "focus" | "getSelection">, search: SearchLike): FindBackend {
  let subscription: { dispose(): void } | null = null;
  let notify: (r: FindResults) => void = () => {};
  return {
    search(query, dir) {
      if (!query) {
        search.clearDecorations();
        notify({ index: -1, count: 0 });
        return;
      }
      const options: ISearchOptions = { caseSensitive: false, incremental: dir === "same", decorations: TERMINAL_DECORATIONS };
      if (dir === "prev") search.findPrevious(query, options);
      else search.findNext(query, options);
    },
    onResults(cb) {
      notify = cb;
      subscription?.dispose();
      subscription = search.onDidChangeResults((e) => cb({ index: e.resultIndex, count: e.resultCount }));
    },
    selection: () => term.getSelection(),
    close() {
      subscription?.dispose();
      subscription = null;
      search.clearDecorations();
      term.focus();
    },
  };
}
/** Subtrees the page find never reads: other finds, editors, terminals, field values and non-content. */
const DOM_SKIP = ".find-bar, .monaco-editor, .xterm, textarea, script, style, [hidden]";
/** Mutations here never re-run the page find: they are the bar itself, or views with their own find. */
const DOM_IGNORE = ".find-bar, .monaco-editor, .xterm";
interface TextMap {
  nodes: Text[];
  /** Offset of each node's first character in `text`. */
  starts: number[];
  text: string;
}
/** Content of a closed <details> other than its summary is not displayed. */
function inClosedDetails(node: Node): boolean {
  const parent = node.parentElement;
  return parent instanceof HTMLDetailsElement && !parent.open && !(node instanceof HTMLElement && node.tagName === "SUMMARY");
}
/** The displayed text under `root`, in document order. */
function collectText(root: HTMLElement): TextMap {
  // Without layout (tests) every node reports no rectangles, so the check is skipped.
  const layout = root.getClientRects().length > 0;
  const probe = document.createRange();
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      if (node instanceof Element) return node.matches(DOM_SKIP) || inClosedDetails(node) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_SKIP;
      if (!node.nodeValue || inClosedDetails(node)) return NodeFilter.FILTER_SKIP;
      if (layout) {
        probe.selectNodeContents(node);
        if (probe.getClientRects().length === 0) return NodeFilter.FILTER_SKIP;
      }
      return NodeFilter.FILTER_ACCEPT;
    },
  });
  const nodes: Text[] = [];
  const starts: number[] = [];
  let text = "";
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    nodes.push(n as Text);
    starts.push(text.length);
    text += n.nodeValue ?? "";
  }
  return { nodes, starts, text };
}
/** The node and offset of character `offset`; an end offset stays in the node it ends. */
function locate(map: TextMap, offset: number, end: boolean): [Text, number] {
  let lo = 0;
  let hi = map.nodes.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (end ? map.starts[mid] < offset : map.starts[mid] <= offset) lo = mid;
    else hi = mid - 1;
  }
  return [map.nodes[lo], offset - map.starts[lo]];
}
function toRange(map: TextMap, start: number, end: number): Range {
  const range = document.createRange();
  range.setStart(...locate(map, start, false));
  range.setEnd(...locate(map, end, true));
  return range;
}
function scrollParent(node: Node): HTMLElement | null {
  for (let el = node.parentElement; el; el = el.parentElement) {
    const overflow = getComputedStyle(el).overflowY;
    if ((overflow === "auto" || overflow === "scroll") && el.scrollHeight > el.clientHeight) return el;
  }
  return null;
}
/** The visible band of the nearest scrolling ancestor, in viewport coordinates. */
function viewBand(node: Node): { top: number; bottom: number; scroller: HTMLElement | null } {
  const scroller = scrollParent(node);
  if (!scroller) return { top: 0, bottom: window.innerHeight, scroller: null };
  const r = scroller.getBoundingClientRect();
  return { top: r.top, bottom: r.bottom, scroller };
}
function hasRects(range: Range): boolean {
  return typeof range.getBoundingClientRect === "function" && range.getClientRects().length > 0;
}
/** Set on the element of the current match while it is outlined instead of highlighted. */
const CURRENT_HOST = "data-hh-find-current";
/**
 * WebKit paints no custom highlight in text that is a direct child of a
 * button or of a flex or grid container (an anonymous item): a smoke-app
 * capture showed a span in a button painted and the button's own text not.
 */
function unpainted(el: HTMLElement): boolean {
  if (el instanceof HTMLButtonElement) return true;
  const display = getComputedStyle(el).display;
  return display.includes("flex") || display.includes("grid");
}
export interface DomFindOptions {
  /** An element of the find (its host) that must stay in `root`: put back first when a view re-renders. */
  keep?: HTMLElement;
  /** Where focus returns on close; defaults to the element focused when the find opened. */
  returnTo?: HTMLElement | null;
}
/**
 * Find in the displayed text of a page. Highlights with the CSS Custom
 * Highlight API, or selects the current match where it is missing; the DOM is
 * never changed. Re-runs on DOM changes without scrolling.
 */
export function domTextBackend(root: HTMLElement, options: DomFindOptions = {}): FindBackend {
  const { keep } = options;
  const returnTo = options.returnTo !== undefined ? options.returnTo : document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const registry = typeof CSS !== "undefined" && typeof Highlight === "function" ? CSS.highlights : undefined;
  let query = "";
  let map: TextMap = { nodes: [], starts: [], text: "" };
  let matches: number[] = [];
  let index = -1;
  let selected = false;
  let notify: (r: FindResults) => void = () => {};
  let timer: ReturnType<typeof setTimeout> | undefined;
  // Ellipsized lines are clipped while the find is open (styles.css), so a match in a cut-off part shows.
  root.classList.add("hh-finding");
  const range = (i: number) => toRange(map, matches[i], matches[i] + query.length);
  /** The first match below the top of its visible band, else the first. */
  const firstInView = () => {
    if (!matches.length) return -1;
    for (let i = 0; i < matches.length; i++) {
      const r = range(i);
      if (!hasRects(r)) return 0;
      if (r.getBoundingClientRect().bottom > viewBand(r.startContainer).top) return i;
    }
    return 0;
  };
  const reveal = (r: Range) => {
    if (!hasRects(r)) return;
    const box = r.getBoundingClientRect();
    const band = viewBand(r.startContainer);
    if (box.top >= band.top && box.bottom <= band.bottom) return;
    const by = box.top - (band.top + (band.bottom - band.top) / 3);
    if (band.scroller) band.scroller.scrollBy({ top: by });
    else window.scrollBy({ top: by });
  };
  let outlined: HTMLElement | null = null;
  /** Outlines the current match's element when WebKit cannot paint the highlight in it. */
  const outline = (current: Range | null) => {
    const host = current && registry ? current.startContainer.parentElement : null;
    const next = host && unpainted(host) ? host : null;
    if (outlined === next) return;
    outlined?.removeAttribute(CURRENT_HOST);
    next?.setAttribute(CURRENT_HOST, "");
    outlined = next;
  };
  const paint = (scroll: boolean) => {
    const current = index >= 0 ? range(index) : null;
    outline(current);
    if (registry) {
      if (matches.length) registry.set("hh-find", new Highlight(...matches.map((_, i) => (i === index && current ? current : range(i)))));
      else registry.delete("hh-find");
      if (current) registry.set("hh-find-current", new Highlight(current));
      else registry.delete("hh-find-current");
    } else {
      const sel = window.getSelection();
      if (sel && current) {
        sel.removeAllRanges();
        sel.addRange(current);
        selected = true;
      } else if (sel && selected) {
        sel.removeAllRanges();
        selected = false;
      }
    }
    if (scroll && current) reveal(current);
    notify({ index, count: matches.length });
  };
  /** "keep" is a re-run after a DOM change: same match if it is still there, never scrolls. */
  const run = (dir: FindDirection | "keep") => {
    const from = index >= 0 ? matches[index] : -1;
    map = collectText(root);
    matches = findMatches(map.text, query);
    if (dir === "keep") {
      index = matches.indexOf(from);
      if (index === -1) index = firstInView();
    } else if (dir === "same") {
      index = from >= 0 ? matches.findIndex((m) => m >= from) : firstInView();
      if (index === -1 && matches.length) index = 0;
    } else {
      index = step(index, matches.length, dir === "next" ? 1 : -1);
    }
    paint(dir !== "keep");
  };
  const ignored = (n: Node) => {
    const el = n instanceof Element ? n : n.parentElement;
    return !el || !!el.closest(DOM_IGNORE) || (!!keep && keep.contains(el));
  };
  const onlyKeep = (r: MutationRecord) => !!keep && r.type === "childList" && [...r.addedNodes, ...r.removedNodes].every((n) => n === keep);
  const observer = new MutationObserver((records) => {
    if (keep && !keep.isConnected && root.isConnected) root.prepend(keep);
    if (!query || records.every((r) => ignored(r.target) || onlyKeep(r))) return;
    clearTimeout(timer);
    timer = setTimeout(() => run("keep"), 150);
  });
  observer.observe(root, { childList: true, characterData: true, subtree: true });
  return {
    search(q, dir) {
      query = q;
      clearTimeout(timer);
      run(dir);
    },
    onResults(cb) {
      notify = cb;
    },
    selection() {
      const sel = window.getSelection();
      return sel && sel.rangeCount && root.contains(sel.anchorNode) ? sel.toString() : "";
    },
    close() {
      clearTimeout(timer);
      observer.disconnect();
      root.classList.remove("hh-finding");
      outline(null);
      if (registry) {
        // WebKit does not repaint when a highlight is only deleted, so the
        // marks stayed on the page. Emptying each one repaints its ranges;
        // empty stand-ins go a frame later unless a new find set its own.
        for (const name of ["hh-find", "hh-find-current"]) registry.get(name)?.clear();
        const empty = { find: new Highlight(), current: new Highlight() };
        registry.set("hh-find", empty.find);
        registry.set("hh-find-current", empty.current);
        requestAnimationFrame(() => {
          if (registry.get("hh-find") === empty.find) registry.delete("hh-find");
          if (registry.get("hh-find-current") === empty.current) registry.delete("hh-find-current");
        });
      }
      if (returnTo?.isConnected) returnTo.focus({ preventScroll: true });
    },
  };
}
