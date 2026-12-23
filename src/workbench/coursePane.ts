// The reader: bundled course text (the Rust Book, Rust by Example, Open
// Source Guides, Bandit) in the Lesson column, with its reading progress,
// saved position, Contents marks and copy buttons. Web pages are the
// Lesson's (lesson.ts); this module also holds the URL helpers both use.
import { opensInBrowser } from "../browserHosts";
import { api, type Activity, type CourseManifest, type TocEntry } from "../api";
import { courseUrl, resolveCourseUrl, type CourseRef } from "../courseUrls";
import { capturePosition, learning, pageKey, readingScope, restoreTop, scrollFraction, type PageGeometry } from "../learning";
import { addCopyButtons } from "../ui/codeCopy";
import { errorText, h } from "../ui/dom";
import { check, chevronLeft, chevronRight, circle, externalLink, list } from "../ui/icons";
import { renderMarkdown } from "../ui/markdown";

export { BROWSER_ONLY, opensInBrowser } from "../browserHosts";
export { courseUrl, resolveCourseUrl, type CourseRef } from "../courseUrls";
/** mdBook's heading id: lowercase letters, digits, _ and -, spaces as -. */
export function slugify(text: string): string {
  let out = "";
  for (const ch of text.trim()) {
    if (/[\p{L}\p{N}_-]/u.test(ch)) out += ch.toLowerCase();
    else if (/\s/.test(ch)) out += "-";
  }
  return out;
}

/** "3.1 Variables and Mutability", "Bandit Level 0", "How to Contribute to Open Source". */
export function pageLabel(m: CourseManifest, entry: TocEntry): string {
  if (entry.number) return `${entry.number} ${entry.title}`;
  if (/^Level \d+$/.test(entry.title)) return `${m.short_title} ${entry.title}`;
  return entry.title;
}

const sentence = (slug: string) => {
  const words = slug.replace(/-+/g, " ").trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
};

/** The label and tooltip of a link into the Lesson. */
export function readLabel(index: CourseManifest[], activity: Activity, url: string): { text: string; title: string } {
  const ref = resolveCourseUrl(index, url);
  const m = ref && index.find((s) => s.id === ref.source);
  const entry = ref && m?.toc.find((t) => t.page === ref.page);
  if (ref && m && entry) {
    const where = `${m.short_title}, ${pageLabel(m, entry)}`;
    return ref.anchor ? { text: `Read ${sentence(ref.anchor)}`, title: where } : { text: `Read ${pageLabel(m, entry)}`, title: where };
  }
  const link = activity.links.find((l) => l.url === url);
  let host = url;
  try {
    host = new URL(url).hostname.replace(/^www\./, "");
  } catch {
    // not a URL: show it as it is
  }
  return {
    text: `Open ${link?.label ?? host}`,
    title: opensInBrowser(url) ? `${host} opens in your browser` : `Show ${host} in the Lesson`,
  };
}

/** The reading position is saved this long after scrolling stops. */
export const SCROLL_SAVE_MS = 300;
const MAX_LAST_URL = 2048;

/** Licence files are wrapped at about 80 columns: join each paragraph's lines so the pane wraps them once. */
export function unwrapParagraphs(text: string): string {
  return text
    .replace(/\r\n/g, "\n")
    .split(/\n[ \t]*\n/)
    .map((p) =>
      p
        .split("\n")
        .map((l) => l.trim())
        .filter(Boolean)
        .join(" "),
    )
    .filter(Boolean)
    .join("\n\n");
}

export interface ReaderOptions {
  activity: Activity;
  index: CourseManifest[];
  /** Status bar messages. */
  onStatus: (message: string, isError?: boolean) => void;
  /** A link in the text to a page that is not bundled. */
  onLink: (url: string) => void;
  /** The host of the hidden web view the reader covers ("nand2tetris.github.io"), or null. */
  webHost?: () => string | null;
  /** Back to <host>: shows that web view again. */
  onBackToWeb?: () => void;
  /** Back to steps, for activities whose body is the steps list. */
  onBackToSteps?: () => void;
  /** The page shown changed (or was shown again). */
  onPage?: () => void;
}

export interface Reader {
  /** Shows a bundled page: at its #anchor when the URL has one, else where the learner left it. */
  show(url: string): Promise<void>;
  /** The page shown, as its https URL without an anchor, or null. */
  url(): string | null;
  /** Saves the position; the Lesson shows something else or hides. */
  hide(): void;
  /** Redraws the bar, for the Back buttons. */
  refreshBar(): void;
  dispose(): void;
}

const iconButton = (label: string, icon: SVGSVGElement, onclick: () => void, cls = "") =>
  h("button", { class: `icon-btn ${cls}`.trim(), "aria-label": label, title: label, onclick }, icon);

/** Give headings mdBook's ids (duplicates get -1, -2) so #anchors work. */
function addHeadingIds(article: HTMLElement): void {
  const seen = new Map<string, number>();
  for (const el of article.querySelectorAll<HTMLElement>("h1, h2, h3, h4, h5, h6")) {
    const base = slugify(el.textContent ?? "");
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    if (!el.id) el.id = n ? `${base}-${n}` : base;
  }
}

/** The reader, built into `host` (the Lesson body owns its box and its visibility). */
export function createReader(host: HTMLElement, o: ReaderOptions): Reader {
  const byId = new Map(o.index.map((m) => [m.id, m]));
  let disposed = false;
  /** False while the Lesson shows something else: nothing is captured then. */
  let visible = false;
  let mode: "reader" | "licence" = "reader";
  let ref: CourseRef | null = null;
  /** The page whose text is rendered in the reader right now. */
  let shown: string | null = null;
  let loadToken = 0;

  /** The bundled pages this activity covers, for the Contents marks. */
  const scope = new Set(readingScope(o.activity, o.index));
  /** The page whose position is being restored; nothing is captured until it is placed. */
  let restoring: string | null = null;
  let scrollTimer: ReturnType<typeof setTimeout> | null = null;
  /** The furthest the shown page was scrolled since it opened, so a quick scroll to the end still counts. */
  let peak = 0;

  const bar = h("header", { class: "cp-bar" });
  const toc = h("nav", { class: "cp-toc", "aria-label": "Contents", hidden: true });
  const scroll = h("div", { class: "cp-scroll" });
  const fill = h("div", { class: "cp-progress-fill", style: "width: 0%" });
  const progress = h(
    "div",
    { class: "cp-progress", role: "progressbar", "aria-label": "Reading progress", "aria-valuemin": "0", "aria-valuemax": "100", "aria-valuenow": "0", hidden: true },
    fill,
  );
  host.append(bar, toc, scroll, progress);

  const remember = (url: string) => {
    if (url.startsWith("https://") && url.length <= MAX_LAST_URL) learning.setActivity(o.activity.id, { last_url: url });
  };
  const fail = (e: unknown) => o.onStatus(errorText(e), true);

  /** Heading tops are measured from the top of the scrolled content, so the maths needs no offsetParent. */
  const geometry = (): PageGeometry => {
    const base = scroll.getBoundingClientRect().top - scroll.scrollTop;
    const article = scroll.querySelector(".course-text");
    const headings = [...(article?.querySelectorAll<HTMLElement>("h1, h2, h3, h4, h5, h6") ?? [])].map((e) => ({
      id: e.id,
      top: e.getBoundingClientRect().top - base,
    }));
    return { scrollTop: scroll.scrollTop, scrollHeight: scroll.scrollHeight, clientHeight: scroll.clientHeight, headings };
  };
  const fits = () => scroll.scrollHeight - scroll.clientHeight <= 1;
  const drawProgress = () => {
    const f = scrollFraction(geometry());
    if (restoring !== shown) peak = Math.max(peak, f);
    const pct = Math.round(f * 100);
    fill.style.width = `${pct}%`;
    progress.title = `${pct}% read`;
    progress.setAttribute("aria-valuenow", String(pct));
  };
  /** Saves where the reader is in the page it shows, if it shows one. */
  const savePosition = () => {
    if (scrollTimer) clearTimeout(scrollTimer);
    scrollTimer = null;
    if (disposed || mode !== "reader" || !shown || !visible || scroll.hidden || restoring === shown) return;
    const at = capturePosition(geometry());
    const max = Math.max(at.max, peak);
    learning.setPage(shown, { ...at, max, read: at.read || max >= 0.95 });
  };
  /** After a page is placed: a page that fits without scrolling counts as read. */
  const placed = () => {
    drawProgress();
    if (fits()) savePosition();
  };
  /** Back to the saved position once the text and its images have their size; the top for a new page. */
  const restorePosition = async (page: string) => {
    restoring = page;
    scroll.scrollTop = 0;
    const imgs = [...scroll.querySelectorAll("img")];
    await Promise.allSettled(imgs.map((i) => (typeof i.decode === "function" ? i.decode() : Promise.resolve())));
    if (restoring !== page) return;
    restoring = null;
    if (disposed || shown !== page) return;
    const state = learning.page(page);
    if (state) scroll.scrollTop = restoreTop(geometry(), state);
    placed();
  };
  scroll.addEventListener("scroll", () => {
    if (mode !== "reader" || !shown) return;
    drawProgress();
    if (scrollTimer) clearTimeout(scrollTimer);
    scrollTimer = setTimeout(savePosition, SCROLL_SAVE_MS);
  });
  const onBlur = () => savePosition();
  window.addEventListener("blur", onBlur);

  const scrollToAnchor = (anchor: string | null) => {
    const target = anchor ? [...scroll.querySelectorAll<HTMLElement>("[id]")].find((e) => e.id === anchor) : undefined;
    if (target) target.scrollIntoView?.({ block: "start" });
    else scroll.scrollTop = 0;
  };

  /** Back to <host> when a hidden web view exists, Back to steps for a steps-list activity. */
  const backButtons = () => {
    const out: HTMLElement[] = [];
    const web = o.webHost?.() ?? null;
    if (web && o.onBackToWeb) {
      const back = o.onBackToWeb;
      out.push(h("button", { class: "btn btn-quiet cp-back-web", title: `Show ${web} again`, onclick: () => back() }, `Back to ${web}`));
    }
    if (o.onBackToSteps) {
      const back = o.onBackToSteps;
      out.push(h("button", { class: "btn btn-quiet cp-back-steps", onclick: () => back() }, "Back to steps"));
    }
    return out;
  };

  const readerBar = (m: CourseManifest, entry: TocEntry | undefined) => {
    const i = m.toc.findIndex((t) => t.page === ref?.page);
    const contents = h(
      "button",
      { class: "icon-btn cp-contents", "aria-label": "Contents", title: "Contents", "aria-expanded": String(!toc.hidden), onclick: () => toggleToc(m) },
      list(16),
    );
    bar.replaceChildren(
      contents,
      h("h2", { class: "cp-heading" }, h("span", { class: "cp-source" }, m.short_title), h("span", { class: "cp-page" }, entry ? pageLabel(m, entry) : "")),
      ...backButtons(),
      iconButton("Previous page", chevronLeft(16), () => go(m, i - 1), "cp-prev"),
      iconButton("Next page", chevronRight(16), () => go(m, i + 1), "cp-next"),
      iconButton("Open in browser", externalLink(16), () => void api.openLink(courseUrl(m, ref?.page ?? m.index_page)).catch(fail), "cp-browser"),
    );
    (bar.querySelector(".cp-prev") as HTMLButtonElement).disabled = i <= 0;
    (bar.querySelector(".cp-next") as HTMLButtonElement).disabled = i < 0 || i >= m.toc.length - 1;
  };

  const go = (m: CourseManifest, i: number) => {
    const t = m.toc[i];
    if (t) void showPage({ source: m.id, page: t.page, anchor: null });
  };

  /** A check for a read page, a ring for a started one. */
  const tocMark = (k: string) => {
    const st = learning.page(k);
    if (st?.read) return h("span", { class: "cp-toc-mark read", role: "img", "aria-label": "Read", title: "Read" }, check(12));
    if (st && st.max > 0) return h("span", { class: "cp-toc-mark started", role: "img", "aria-label": "Started", title: "Started" }, circle(10));
    return null;
  };
  /** "This activity: 9 of 14 pages read · The Rust Book: 12 of 111". */
  const tocSummary = (m: CourseManifest) => {
    const read = (keys: string[]) => keys.filter((k) => learning.page(k)?.read).length;
    const source = `${m.short_title}: ${read(m.toc.map((t) => pageKey(m.id, t.page)))} of ${m.toc.length}`;
    return scope.size > 0 ? `This activity: ${read([...scope])} of ${scope.size} ${scope.size === 1 ? "page" : "pages"} read · ${source}` : `${source} pages read`;
  };

  const toggleToc = (m: CourseManifest) => {
    const show = toc.hidden;
    if (show) savePosition();
    toc.hidden = !show;
    scroll.hidden = show;
    progress.hidden = show || !shown;
    bar.querySelector(".cp-contents")?.setAttribute("aria-expanded", String(show));
    if (!show) {
      if (shown) void restorePosition(shown);
      return;
    }
    toc.replaceChildren(
      h("p", { class: "cp-toc-summary" }, tocSummary(m)),
      h(
        "ol",
        {},
        m.toc.map((t) => {
          const k = pageKey(m.id, t.page);
          return h(
            "li",
            { style: `padding-left: ${t.depth * 14}px` },
            h(
              "button",
              {
                class: scope.has(k) ? "cp-toc-item in-scope" : "cp-toc-item",
                "aria-current": t.page === ref?.page ? "page" : null,
                onclick: () => void showPage({ source: m.id, page: t.page, anchor: null }),
              },
              h("span", { class: "cp-toc-label" }, pageLabel(m, t)),
              tocMark(k),
            ),
          );
        }),
      ),
    );
    toc.querySelector<HTMLElement>("[aria-current]")?.scrollIntoView?.({ block: "center" });
  };

  const pageNav = (m: CourseManifest, page: string) => {
    const i = m.toc.findIndex((t) => t.page === page);
    const prev = m.toc[i - 1];
    const next = m.toc[i + 1];
    return h(
      "nav",
      { class: "cp-nav", "aria-label": "Pages" },
      prev
        ? h("button", { class: "btn cp-nav-prev", onclick: () => go(m, i - 1) }, chevronLeft(14), `Previous: ${pageLabel(m, prev)}`)
        : h("span"),
      next && h("button", { class: "btn cp-nav-next", onclick: () => go(m, i + 1) }, `Next: ${pageLabel(m, next)}`, chevronRight(14)),
    );
  };

  const attribution = (m: CourseManifest) =>
    h(
      "footer",
      { class: "cp-attrib" },
      h(
        "p",
        {},
        "From ",
        h("cite", {}, m.title),
        ` by ${m.attribution} · ${m.licence} · `,
        h("button", { class: "cp-link cp-licence", onclick: () => void showLicence(m) }, "Licence"),
        " · ",
        h("button", { class: "cp-link cp-source-link", onclick: () => void api.openLink(`${m.repo}/tree/${m.commit}`).catch(fail) }, "Source"),
      ),
      h("p", {}, m.changes),
    );

  async function showPage(next: CourseRef): Promise<void> {
    const m = byId.get(next.source);
    if (!m) return;
    const id = pageKey(next.source, next.page);
    /** The page is on screen now, at the place the learner left it. */
    const onScreen = shown === id && mode === "reader" && visible && !scroll.hidden;
    if (shown !== id) savePosition();
    visible = true;
    mode = "reader";
    ref = next;
    o.onPage?.();
    toc.hidden = true;
    scroll.hidden = false;
    remember(courseUrl(m, next.page, next.anchor));
    readerBar(m, m.toc.find((t) => t.page === next.page));
    if (shown === id) {
      progress.hidden = false;
      if (next.anchor) {
        scrollToAnchor(next.anchor);
        placed();
      } else if (!onScreen && restoring !== id) await restorePosition(id);
      return;
    }
    const token = ++loadToken;
    let md: string;
    try {
      md = await api.contentPage(next.source, next.page);
    } catch (e) {
      if (token === loadToken) {
        shown = null;
        progress.hidden = true;
        scroll.replaceChildren(h("p", { class: "cp-error" }, errorText(e)));
      }
      return;
    }
    if (token !== loadToken || disposed) return;
    const article = h("article", { class: "course-text" });
    article.innerHTML = renderMarkdown(md);
    addHeadingIds(article);
    addCopyButtons(article);
    scroll.replaceChildren(article, pageNav(m, next.page), attribution(m));
    shown = id;
    peak = 0;
    progress.hidden = false;
    if (next.anchor) {
      restoring = null;
      scrollToAnchor(next.anchor);
      placed();
    } else await restorePosition(id);
  }

  const licenceBar = (m: CourseManifest) => {
    const back = ref;
    bar.replaceChildren(
      back ? iconButton("Back to the page", chevronLeft(16), () => void showPage(back), "cp-back") : h("span"),
      h("h2", { class: "cp-heading" }, h("span", { class: "cp-source" }, m.short_title), h("span", { class: "cp-page" }, "Licence")),
      ...backButtons(),
    );
  };

  async function showLicence(m: CourseManifest): Promise<void> {
    savePosition();
    mode = "licence";
    const token = ++loadToken;
    let texts: string[];
    try {
      texts = await Promise.all(m.licence_files.map((f) => api.contentLicence(m.id, f)));
    } catch (e) {
      fail(e);
      return;
    }
    if (token !== loadToken || disposed) return;
    shown = null;
    progress.hidden = true;
    licenceBar(m);
    toc.hidden = true;
    scroll.hidden = false;
    scroll.replaceChildren(
      h(
        "div",
        { class: "cp-licence-text" },
        m.licence_files.map((f, i) => [h("h3", {}, f), h("pre", {}, unwrapParagraphs(texts[i]))]),
      ),
    );
    scroll.scrollTop = 0;
  }

  // Links inside the text: bundled pages stay in the reader, others go to the Lesson.
  scroll.addEventListener("click", (ev) => {
    const a = (ev.target as Element).closest?.("a[href]");
    if (!a || !scroll.contains(a)) return;
    ev.preventDefault();
    const href = a.getAttribute("href") ?? "";
    if (href.startsWith("#")) {
      scrollToAnchor(decodeURIComponent(href.slice(1)));
      return;
    }
    const r = resolveCourseUrl(o.index, href);
    if (r) void showPage(r);
    else o.onLink(href);
  });

  return {
    async show(url) {
      if (disposed) return;
      const r = resolveCourseUrl(o.index, url);
      if (r) await showPage(r);
    },
    url() {
      const m = ref ? byId.get(ref.source) : undefined;
      return m && ref ? courseUrl(m, ref.page) : null;
    },
    hide() {
      savePosition();
      visible = false;
    },
    refreshBar() {
      const m = ref ? byId.get(ref.source) : undefined;
      if (!m) return;
      if (mode === "licence") licenceBar(m);
      else readerBar(m, m.toc.find((t) => t.page === ref?.page));
    },
    dispose() {
      savePosition();
      disposed = true;
      if (scrollTimer) clearTimeout(scrollTimer);
      window.removeEventListener("blur", onBlur);
    },
  };
}
