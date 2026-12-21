// Course pane: the course text right of the editor. Bundled courses (the
// Rust Book, Rust by Example, Open Source Guides, Bandit) show in a reader;
// any other page shows in an embedded browser view (a native child webview
// placed over this pane's box). A few hosts always open in the user's browser.
import { opensInBrowser } from "../browserHosts";
import { api, type Activity, type CourseManifest, type PaneBounds, type TocEntry, type WebPaneEvent } from "../api";
import { errorText, h } from "../ui/dom";
import { book, chevronLeft, chevronRight, externalLink, list, rotateCw, x } from "../ui/icons";
import { renderMarkdown } from "../ui/markdown";

export interface CourseRef {
  source: string;
  page: string;
  anchor: string | null;
}

export { BROWSER_ONLY, opensInBrowser } from "../browserHosts";
/** mdBook's heading id: lowercase letters, digits, _ and -, spaces as -. */
export function slugify(text: string): string {
  let out = "";
  for (const ch of text.trim()) {
    if (/[\p{L}\p{N}_-]/u.test(ch)) out += ch.toLowerCase();
    else if (/\s/.test(ch)) out += "-";
  }
  return out;
}

/** The bundled page a URL points at, or null when it is not bundled. */
export function resolveCourseUrl(index: CourseManifest[], url: string): CourseRef | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  const anchor = u.hash.length > 1 ? decodeURIComponent(u.hash.slice(1)) : null;
  const bare = u.origin + u.pathname;
  for (const m of index) {
    if (!bare.startsWith(m.base_url)) continue;
    const rest = bare.slice(m.base_url.length);
    let page: string;
    if (rest === "" || rest === "index.html") page = m.index_page;
    else if (m.url_style === "html") {
      if (!rest.endsWith(".html")) return null;
      page = rest.slice(0, -".html".length);
    } else page = rest.replace(/\/(index\.html)?$/, "");
    return m.toc.some((t) => t.page === page) ? { source: m.id, page, anchor } : null;
  }
  return null;
}

/** The page's address on the course's own website. */
export function courseUrl(m: CourseManifest, page: string, anchor: string | null = null): string {
  const base = page === m.index_page ? m.base_url : m.url_style === "html" ? `${m.base_url}${page}.html` : `${m.base_url}${page}/`;
  return anchor ? `${base}#${anchor}` : base;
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

/** The label and tooltip of a step's Read button or a link into the pane. */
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
    title: opensInBrowser(url) ? `${host} opens in your browser` : `Show ${host} in the Course pane`,
  };
}

const STORE = "hh.course.";
const MIN_WIDTH = 300;
/** A web page still loading after this long gets the "has not loaded" notice. */
export const LOAD_TIMEOUT_MS = 20000;

/** The first step's read target, else the first Docs link. */
function firstTarget(activity: Activity): string | null {
  return activity.steps.find((s) => s.read)?.read ?? activity.links[0]?.url ?? null;
}

/**
 * What the pane shows when the workbench opens: the bundled page the user last had
 * open in this activity, else the first bundled read target. A web page
 * never loads unasked, and a pane the user closed stays closed.
 */
export function startUrl(activity: Activity, index: CourseManifest[]): string | null {
  const stored = localStorage.getItem(STORE + activity.id);
  if (stored === "") return null;
  if (stored) return resolveCourseUrl(index, stored) ? stored : null;
  const reads = [...activity.steps.map((s) => s.read), ...activity.links.map((l) => l.url)];
  return reads.find((u): u is string => !!u && !!resolveCourseUrl(index, u)) ?? null;
}

/** True when the activity has anything for the pane to show. */
export function hasCourse(activity: Activity): boolean {
  return activity.links.length > 0 || activity.steps.some((s) => !!s.read);
}

export interface CoursePaneOptions {
  activity: Activity;
  index: CourseManifest[];
  /** Status bar messages, such as "Opened in your browser". */
  onStatus: (message: string, isError?: boolean) => void;
  onOpenChange?: (open: boolean) => void;
  /** Starting width in px the first time it opens; web pages get a wider one. */
  defaultWidth?: (kind: "reader" | "web") => number;
  /** Widest the pane may be dragged, in px. */
  maxWidth?: () => number;
}

export interface CoursePane {
  el: HTMLElement;
  open(url: string): Promise<void>;
  close(): void;
  toggle(): Promise<void>;
  isOpen(): boolean;
  dispose(): void;
}

const rectOf = (el: HTMLElement): PaneBounds => {
  const r = el.getBoundingClientRect();
  return { x: r.left, y: r.top, width: r.width, height: r.height, viewportHeight: window.innerHeight };
};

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

export function createCoursePane(o: CoursePaneOptions): CoursePane {
  const byId = new Map(o.index.map((m) => [m.id, m]));
  const key = STORE + o.activity.id;
  let opened = false;
  let disposed = false;
  let mode: "reader" | "licence" | "web" = "reader";
  let ref: CourseRef | null = null;
  /** The page whose text is rendered in the reader right now. */
  let shown: string | null = null;
  let webUrl: string | null = null;
  let webTitle = "";
  let webLoading = false;
  let webCreated = false;
  let webVisible = false;
  let loadToken = 0;
  let unlisten: (() => void) | null = null;
  let listening = false;
  /** The user dragged the pane to a width of their own: it is never widened for them. */
  let userSized = false;
  let loadTimer: ReturnType<typeof setTimeout> | null = null;
  let webFailed = false;

  const handle = h("div", { class: "course-resize", role: "separator", "aria-orientation": "vertical", "aria-label": "Resize course pane" });
  const bar = h("header", { class: "cp-bar" });
  const notice = h("div", { class: "cp-notice", role: "status", hidden: true });
  const toc = h("nav", { class: "cp-toc", "aria-label": "Contents", hidden: true });
  const scroll = h("div", { class: "cp-scroll" });
  const host = h("div", { class: "cp-web-host", hidden: true });
  const el = h("aside", { class: "course-pane", "aria-label": "Course", hidden: true }, handle, bar, notice, toc, scroll, host);

  const remember = (url: string) => localStorage.setItem(key, url);
  const fail = (e: unknown) => o.onStatus(errorText(e), true);

  const widthFor = (kind: "reader" | "web") => {
    const max = Math.max(MIN_WIDTH, o.maxWidth?.() ?? Infinity);
    return Math.min(max, Math.max(MIN_WIDTH, Math.round(o.defaultWidth?.(kind) ?? 0)));
  };
  const setOpen = (v: boolean, kind: "reader" | "web" = "reader") => {
    if (v && !el.style.width) el.style.width = `${widthFor(kind)}px`;
    // Multi-panel sites such as Learn Git Branching need more room than text.
    else if (v && kind === "web" && !userSized) {
      const wide = widthFor("web");
      if (el.getBoundingClientRect().width < wide) el.style.width = `${wide}px`;
    }
    if (opened === v) return;
    opened = v;
    el.hidden = !v;
    o.onOpenChange?.(v);
  };

  const hideWeb = () => {
    if (!webVisible) return;
    webVisible = false;
    api.webPaneHide().catch(() => {});
  };

  // ---- reader ----
  const scrollToAnchor = (anchor: string | null) => {
    const target = anchor ? [...scroll.querySelectorAll<HTMLElement>("[id]")].find((e) => e.id === anchor) : undefined;
    if (target) target.scrollIntoView?.({ block: "start" });
    else scroll.scrollTop = 0;
  };

  const readerBar = (m: CourseManifest, entry: TocEntry | undefined) => {
    const i = m.toc.findIndex((t) => t.page === ref?.page);
    const contents = h(
      "button",
      { class: "icon-btn cp-contents", "aria-label": "Contents", title: "Contents", "aria-expanded": "false", onclick: () => toggleToc(m) },
      list(16),
    );
    bar.replaceChildren(
      contents,
      h("h2", { class: "cp-heading" }, h("span", { class: "cp-source" }, m.short_title), h("span", { class: "cp-page" }, entry ? pageLabel(m, entry) : "")),
      iconButton("Previous page", chevronLeft(16), () => go(m, i - 1), "cp-prev"),
      iconButton("Next page", chevronRight(16), () => go(m, i + 1), "cp-next"),
      iconButton("Open in browser", externalLink(16), () => void api.openLink(courseUrl(m, ref?.page ?? m.index_page)).catch(fail), "cp-browser"),
      iconButton("Close", x(16), () => close(), "cp-close"),
    );
    (bar.querySelector(".cp-prev") as HTMLButtonElement).disabled = i <= 0;
    (bar.querySelector(".cp-next") as HTMLButtonElement).disabled = i < 0 || i >= m.toc.length - 1;
  };

  const go = (m: CourseManifest, i: number) => {
    const t = m.toc[i];
    if (t) void showPage({ source: m.id, page: t.page, anchor: null });
  };

  const toggleToc = (m: CourseManifest) => {
    const show = toc.hidden;
    toc.hidden = !show;
    scroll.hidden = show;
    bar.querySelector(".cp-contents")?.setAttribute("aria-expanded", String(show));
    if (!show) return;
    toc.replaceChildren(
      h(
        "ol",
        {},
        m.toc.map((t) =>
          h(
            "li",
            { style: `padding-left: ${t.depth * 14}px` },
            h(
              "button",
              { class: "cp-toc-item", "aria-current": t.page === ref?.page ? "page" : null, onclick: () => void showPage({ source: m.id, page: t.page, anchor: null }) },
              pageLabel(m, t),
            ),
          ),
        ),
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
    hideWeb();
    setOpen(true);
    mode = "reader";
    ref = next;
    notice.hidden = true;
    toc.hidden = true;
    scroll.hidden = false;
    host.hidden = true;
    remember(courseUrl(m, next.page, next.anchor));
    readerBar(m, m.toc.find((t) => t.page === next.page));
    const id = `${next.source}/${next.page}`;
    if (shown === id) {
      scrollToAnchor(next.anchor);
      return;
    }
    const token = ++loadToken;
    let md: string;
    try {
      md = await api.contentPage(next.source, next.page);
    } catch (e) {
      if (token === loadToken) scroll.replaceChildren(h("p", { class: "cp-error" }, errorText(e)));
      return;
    }
    if (token !== loadToken || disposed) return;
    const article = h("article", { class: "course-text" });
    article.innerHTML = renderMarkdown(md);
    addHeadingIds(article);
    scroll.replaceChildren(article, pageNav(m, next.page), attribution(m));
    shown = id;
    scrollToAnchor(next.anchor);
  }

  async function showLicence(m: CourseManifest): Promise<void> {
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
    const back = ref;
    bar.replaceChildren(
      back ? iconButton("Back to the page", chevronLeft(16), () => void showPage(back), "cp-back") : h("span"),
      h("h2", { class: "cp-heading" }, h("span", { class: "cp-source" }, m.short_title), h("span", { class: "cp-page" }, "Licence")),
      iconButton("Close", x(16), () => close(), "cp-close"),
    );
    toc.hidden = true;
    scroll.hidden = false;
    scroll.replaceChildren(
      h(
        "div",
        { class: "cp-licence-text" },
        m.licence_files.map((f, i) => [h("h3", {}, f), h("pre", {}, texts[i])]),
      ),
    );
    scroll.scrollTop = 0;
  }

  // Links inside the text: bundled pages stay in the reader, others go to open().
  scroll.addEventListener("click", (ev) => {
    const a = (ev.target as Element).closest?.("a[href]");
    if (!a || !scroll.contains(a)) return;
    ev.preventDefault();
    const href = a.getAttribute("href") ?? "";
    if (href.startsWith("#")) {
      scrollToAnchor(decodeURIComponent(href.slice(1)));
      return;
    }
    void open(href);
  });

  // ---- web ----
  const hostName = (url: string | null) => {
    try {
      return url ? new URL(url).hostname.replace(/^www\./, "") : "";
    } catch {
      return "";
    }
  };

  const webBar = () => {
    const m = ref ? byId.get(ref.source) : undefined;
    const back = ref;
    bar.replaceChildren(
      iconButton("Back", chevronLeft(16), () => void api.webPaneBack().catch(fail), "cp-web-back"),
      ...(m && back ? [iconButton(`Back to ${m.short_title}`, book(16), () => void showPage(back), "cp-to-reader")] : []),
      h(
        "h2",
        { class: "cp-heading", title: webUrl ?? "" },
        h("span", { class: "cp-source" }, hostName(webUrl)),
        h("span", { class: "cp-page" }, webFailed ? "Not loaded" : webLoading ? "Loading..." : webTitle),
      ),
      iconButton("Reload", rotateCw(16), () => void api.webPaneReload().catch(fail), "cp-reload"),
      iconButton("Open in browser", externalLink(16), () => void (webUrl && api.openLink(webUrl).catch(fail)), "cp-browser"),
      iconButton("Close", x(16), () => close(), "cp-close"),
    );
  };

  const clearLoadTimer = () => {
    if (loadTimer) clearTimeout(loadTimer);
    loadTimer = null;
  };
  /** macOS reports no load failure, so a page that never finishes gets this notice. */
  const startLoadTimer = () => {
    clearLoadTimer();
    loadTimer = setTimeout(() => {
      loadTimer = null;
      if (disposed || mode !== "web" || !webLoading) return;
      webFailed = true;
      const url = webUrl;
      notice.replaceChildren(
        h("span", {}, "This page has not loaded. Check your internet connection, or open it in your browser."),
        h(
          "span",
          { class: "cp-notice-actions" },
          h("button", { class: "btn btn-quiet cp-notice-reload", onclick: () => void api.webPaneReload().catch(fail) }, rotateCw(14), "Reload"),
          h("button", { class: "btn btn-quiet cp-notice-open", onclick: () => void (url && api.openLink(url).catch(fail)) }, externalLink(14), "Open in browser"),
        ),
      );
      notice.hidden = false;
      webBar();
      boundsNow();
    }, LOAD_TIMEOUT_MS);
  };

  const onWebEvent = (e: WebPaneEvent) => {
    if (disposed) return;
    if (e.blocked) {
      const blocked = e.blocked;
      notice.replaceChildren(
        h("span", {}, `${hostName(blocked)} opens in your browser.`),
        h("button", { class: "btn btn-quiet cp-notice-open", onclick: () => void api.openLink(blocked).catch(fail) }, externalLink(14), "Open in browser"),
      );
      notice.hidden = false;
      boundsNow();
      return;
    }
    if (e.url) {
      webUrl = e.url;
      if (mode === "web") remember(e.url);
    }
    if (e.loading !== undefined) {
      webLoading = e.loading;
      const hadNotice = !notice.hidden;
      if (e.loading) {
        webTitle = "";
        notice.hidden = true;
        startLoadTimer();
      } else {
        clearLoadTimer();
        // A late finish clears the "has not loaded" notice.
        if (webFailed) notice.hidden = true;
      }
      webFailed = false;
      if (hadNotice && notice.hidden) boundsNow();
    }
    if (e.title !== undefined) webTitle = e.title;
    if (mode === "web") webBar();
  };

  const listenOnce = async () => {
    if (listening) return;
    listening = true;
    try {
      const stop = await api.onWebPane(onWebEvent);
      if (disposed) stop();
      else unlisten = stop;
    } catch {
      // Without events the toolbar only lacks the page title.
    }
  };

  let frame = 0;
  const scheduleBounds = () => {
    if (frame || !webVisible) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      if (webVisible && mode === "web" && opened && !disposed) api.webPaneBounds(rectOf(host)).catch(() => {});
    });
  };
  /**
   * A notice row moves the page down: place the view at once, since
   * animation frames do not run while the window is behind other windows.
   */
  const boundsNow = () => {
    if (webVisible && mode === "web" && opened && !disposed) api.webPaneBounds(rectOf(host)).catch(() => {});
  };
  const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(scheduleBounds);
  observer?.observe(host);
  window.addEventListener("resize", scheduleBounds);

  async function showWeb(url: string): Promise<void> {
    // Browser-only pages never touch the pane, so nothing flickers.
    if (opensInBrowser(url)) {
      try {
        const where = await api.webPaneOpen(url, opened && mode === "web" ? rectOf(host) : { x: 0, y: 0, width: 0, height: 0 });
        if (where === "browser") {
          o.onStatus("Opened in your browser");
          return;
        }
      } catch (e) {
        fail(e);
        return;
      }
    }
    const before = { opened, mode };
    setOpen(true, "web");
    mode = "web";
    webUrl = url;
    webTitle = "";
    webLoading = true;
    webFailed = false;
    toc.hidden = true;
    scroll.hidden = true;
    host.hidden = false;
    notice.hidden = true;
    webBar();
    void listenOnce();
    let where: "pane" | "browser";
    try {
      where = await api.webPaneOpen(url, rectOf(host));
    } catch (e) {
      fail(e);
      restore(before);
      return;
    }
    if (disposed) return;
    if (where === "browser") {
      o.onStatus("Opened in your browser");
      restore(before);
      return;
    }
    webCreated = true;
    webVisible = true;
    remember(url);
    if (webLoading) startLoadTimer();
    scheduleBounds();
  }

  /** Back to how the pane looked before a page went to the browser instead. */
  const restore = (before: { opened: boolean; mode: "reader" | "licence" | "web" }) => {
    if (!before.opened) {
      setOpen(false);
      return;
    }
    mode = before.mode;
    if (mode === "web") return;
    host.hidden = true;
    scroll.hidden = false;
    const m = ref ? byId.get(ref.source) : undefined;
    if (m) readerBar(m, m.toc.find((t) => t.page === ref?.page));
  };

  // ---- resize ----
  handle.addEventListener("pointerdown", (down: PointerEvent) => {
    down.preventDefault();
    const startX = down.clientX;
    const startWidth = el.getBoundingClientRect().width;
    userSized = true;
    const move = (ev: PointerEvent) => {
      const max = Math.max(MIN_WIDTH, o.maxWidth?.() ?? Infinity);
      el.style.width = `${Math.min(max, Math.max(MIN_WIDTH, startWidth - (ev.clientX - startX)))}px`;
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  });

  async function open(url: string): Promise<void> {
    if (disposed) return;
    const r = resolveCourseUrl(o.index, url);
    if (r) await showPage(r);
    else await showWeb(url);
  }

  function close(): void {
    clearLoadTimer();
    hideWeb();
    setOpen(false);
    remember("");
  }

  async function toggle(): Promise<void> {
    if (opened) {
      close();
      return;
    }
    if (mode === "web" && webUrl) return showWeb(webUrl);
    if (ref) return showPage(ref);
    const stored = localStorage.getItem(key);
    const target = stored || firstTarget(o.activity);
    if (target) await open(target);
  }

  return {
    el,
    open,
    close,
    toggle,
    isOpen: () => opened,
    dispose() {
      disposed = true;
      clearLoadTimer();
      observer?.disconnect();
      window.removeEventListener("resize", scheduleBounds);
      if (frame) cancelAnimationFrame(frame);
      unlisten?.();
      if (webCreated) api.webPaneClose().catch(() => {});
    },
  };
}
