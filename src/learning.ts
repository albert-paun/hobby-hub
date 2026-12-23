// Learning data (learning.json, owned by src-tauri/src/learning.rs): where
// the learner is in each bundled page and which steps are done. Loaded once
// per app start and kept in memory; changes apply here at once and are sent
// debounced, with the pending patches for one key merged by the same rules
// Rust uses. Rust has the last word on "max and read never go back" and "a
// checked step's mark stays".
import {
  api,
  type Activity,
  type ActivityPatch,
  type ActivityState,
  type CourseManifest,
  type EditorAt,
  type GuideStep,
  type Learning,
  type LegacyLearning,
  type PagePatch,
  type PageState,
} from "./api";
import { courseUrl, resolveCourseUrl } from "./courseUrls";
import { setPendingSave, type SaveFailure } from "./pendingSaves";

/** learning::NOT_WRITABLE: learning.json could not be read, so Rust refuses writes. */
export const NOT_WRITABLE = "learning data could not be read, so it is not saved this session";
export const PAGE_DEBOUNCE_MS = 500;
export const ACTIVITY_DEBOUNCE_MS = 200;
const IMPORTED = "hh.learning.imported";
const MAX_ANCHOR = 200;
const ANCHOR = /^[\p{L}\p{N}_-]+$/u;

const empty = (): Learning => ({ version: 1, pages: {}, activities: {} });
const emptyActivity = (): ActivityState => ({ current_step: 0, done_steps: [], visited_steps: [], last_url: null, updated: 0 });
const emptyPage = (): PageState => ({ pos: 0, anchor: null, anchor_offset: 0, max: 0, read: false, updated: 0 });
const sorted = (s: Iterable<number>) => [...new Set(s)].sort((a, b) => a - b);

// ---- merge rules (the same as learning.rs) ----

/** pos, anchor and anchor_offset take the newer value; max and read only go up. */
export function mergePagePatch(a: PagePatch, b: PagePatch): PagePatch {
  return { pos: b.pos, anchor: b.anchor, anchor_offset: b.anchor_offset, max: Math.max(a.max, b.max), read: a.read || b.read };
}

/** `{ editor }` when there is one, else nothing, so patches without it stay as they were. */
const editorOf = (editor: EditorAt | null | undefined): { editor?: EditorAt } => (editor ? { editor } : {});

/** One patch with the effect of `a` then `b`. */
export function mergeActivityPatch(a: ActivityPatch, b: ActivityPatch): ActivityPatch {
  const bAdd = new Set(b.done_add ?? []);
  const bRemove = new Set(b.done_remove ?? []);
  return {
    current_step: b.current_step ?? a.current_step ?? null,
    done_add: sorted([...(a.done_add ?? []).filter((n) => !bRemove.has(n)), ...bAdd]),
    done_remove: sorted([...(a.done_remove ?? []).filter((n) => !bAdd.has(n)), ...bRemove]),
    visited_add: sorted([...(a.visited_add ?? []), ...(b.visited_add ?? [])]),
    last_url: b.last_url ?? a.last_url ?? null,
    ...editorOf(b.editor ?? a.editor),
  };
}

export function applyPagePatch(stored: PageState | undefined, p: PagePatch, now: number): PageState {
  const s = stored ?? emptyPage();
  return { ...s, pos: p.pos, anchor: p.anchor, anchor_offset: p.anchor_offset, max: Math.max(s.max, p.max), read: s.read || p.read, updated: now };
}

export function applyActivityPatch(stored: ActivityState | undefined, p: ActivityPatch, now: number): ActivityState {
  const s = stored ?? emptyActivity();
  const remove = new Set(p.done_remove ?? []);
  return {
    ...s,
    current_step: p.current_step ?? s.current_step,
    done_steps: sorted([...s.done_steps, ...(p.done_add ?? [])].filter((n) => !remove.has(n))),
    visited_steps: sorted([...s.visited_steps, ...(p.visited_add ?? [])]),
    last_url: p.last_url ?? s.last_url,
    ...editorOf(p.editor ?? s.editor),
    updated: now,
  };
}

// ---- the client ----

let data: Learning = empty();
let loading: Promise<Learning> | null = null;
/** False when learning_get failed: the session runs from memory and writes nothing. */
let canWrite = true;
let warned = false;
let message: ((text: string) => void) | null = null;
const pendingPages = new Map<string, PagePatch>();
const pendingActivities = new Map<string, ActivityPatch>();
let pageTimer: ReturnType<typeof setTimeout> | null = null;
let activityTimer: ReturnType<typeof setTimeout> | null = null;
/** Sends still in flight, so flush can wait for them. */
const inFlight = new Set<Promise<void>>();
/** The last kept (retried) error, for the quit saver. */
let keptError: string | null = null;

/** The old localStorage keys: hh.checks.<id> (passed steps) and hh.course.<id> (last page). */
export function legacyFromStorage(storage: Storage = localStorage): LegacyLearning {
  const legacy: LegacyLearning = { checks: {}, course: {} };
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i);
    if (!key) continue;
    const value = storage.getItem(key) ?? "";
    if (key.startsWith("hh.checks.")) {
      try {
        const steps: unknown = JSON.parse(value);
        if (Array.isArray(steps)) legacy.checks[key.slice("hh.checks.".length)] = steps.filter((n): n is number => Number.isInteger(n) && n > 0);
      } catch {
        // not a list: nothing to import
      }
    } else if (key.startsWith("hh.course.")) legacy.course[key.slice("hh.course.".length)] = value;
  }
  return legacy;
}

async function fetchLearning(): Promise<Learning> {
  try {
    data = await api.learningGet();
  } catch {
    canWrite = false;
    data = empty();
    return data;
  }
  if (!localStorage.getItem(IMPORTED)) {
    try {
      data = await api.learningImport(legacyFromStorage());
      // The old keys stay as a backup.
      localStorage.setItem(IMPORTED, "1");
    } catch {
      // Retried at the next start.
    }
  }
  return data;
}

/** Shows the first failure of the session, once. */
function warn(prefix: string, e: unknown) {
  if (warned) return;
  warned = true;
  message?.(`${prefix}: ${typeof e === "string" ? e : e instanceof Error ? e.message : String(e)}`);
}

/**
 * A validation error (any string other than NOT_WRITABLE) means the patch
 * itself is wrong, so it is dropped: kept, it would block every later
 * patch for that key. Only NOT_WRITABLE and IPC failures (rejections that
 * are not strings) are kept for the next change.
 */
const keeps = (e: unknown) => typeof e !== "string" || e === NOT_WRITABLE;

function send<P>(
  pending: Map<string, P>,
  call: (key: string, patch: P) => Promise<unknown>,
  merge: (older: P, newer: P) => P,
  prefix: string,
  onSent: (key: string, result: unknown) => void,
): Promise<void> {
  const batch = [...pending.entries()];
  pending.clear();
  const done = Promise.all(
    batch.map(async ([key, patch]) => {
      try {
        onSent(key, await call(key, patch));
        keptError = null;
      } catch (e) {
        warn(prefix, e);
        if (!keeps(e)) return;
        if (e !== NOT_WRITABLE) keptError = typeof e === "string" ? e : e instanceof Error ? e.message : String(e);
        const newer = pending.get(key);
        pending.set(key, newer ? merge(patch, newer) : patch);
      }
    }),
  ).then(() => {});
  inFlight.add(done);
  void done.finally(() => inFlight.delete(done));
  return done;
}

const sendPages = () => {
  pageTimer = null;
  return send(pendingPages, (k, p) => api.learningSetPage(k, p), mergePagePatch, "Reading position not saved", (key, r) => {
    // Rust's answer, with anything that changed meanwhile on top.
    const later = pendingPages.get(key);
    data.pages[key] = later ? applyPagePatch(r as PageState, later, Date.now()) : (r as PageState);
  });
};
const sendActivities = () => {
  activityTimer = null;
  return send(pendingActivities, (k, p) => api.learningSetActivity(k, p), mergeActivityPatch, "Step progress not saved", (id, r) => {
    const later = pendingActivities.get(id);
    data.activities[id] = later ? applyActivityPatch(r as ActivityState, later, Date.now()) : (r as ActivityState);
  });
};

export const learning = {
  /** Loads once per app start; later calls get the same data. */
  load(): Promise<Learning> {
    loading ??= fetchLearning();
    return loading;
  },
  /** The data as it is now, with every local change applied. */
  get(): Learning {
    return data;
  },
  activity(id: string): ActivityState | undefined {
    return data.activities[id];
  },
  page(key: string): PageState | undefined {
    return data.pages[key];
  },
  /** Where "Reading position not saved: …" goes (the status bar's message slot). */
  setMessageHandler(cb: ((text: string) => void) | null): void {
    message = cb;
  },
  setPage(key: string, patch: PagePatch): void {
    data.pages[key] = applyPagePatch(data.pages[key], patch, Date.now());
    if (!canWrite) return;
    const older = pendingPages.get(key);
    pendingPages.set(key, older ? mergePagePatch(older, patch) : patch);
    if (pageTimer) clearTimeout(pageTimer);
    pageTimer = setTimeout(() => void sendPages(), PAGE_DEBOUNCE_MS);
  },
  setActivity(id: string, patch: ActivityPatch): void {
    data.activities[id] = applyActivityPatch(data.activities[id], patch, Date.now());
    if (!canWrite) return;
    const older = pendingActivities.get(id);
    pendingActivities.set(id, older ? mergeActivityPatch(older, patch) : patch);
    if (activityTimer) clearTimeout(activityTimer);
    activityTimer = setTimeout(() => void sendActivities(), ACTIVITY_DEBOUNCE_MS);
  },
  /**
   * Sends everything pending now. Resolves to [] or the error a send failed
   * with over IPC. NOT_WRITABLE is not reported: it was shown once, and
   * nothing can be saved this session anyway.
   */
  async flush(): Promise<SaveFailure[]> {
    if (pageTimer) clearTimeout(pageTimer);
    if (activityTimer) clearTimeout(activityTimer);
    pageTimer = activityTimer = null;
    await Promise.all([...inFlight]);
    if (canWrite) await Promise.all([sendPages(), sendActivities()]);
    return keptError ? [{ path: "learning.json", reason: keptError }] : [];
  },
};
setPendingSave("learning", () => learning.flush());

/** Forget everything; tests only. */
export function resetLearningForTests(): void {
  data = empty();
  loading = null;
  canWrite = true;
  warned = false;
  message = null;
  keptError = null;
  pendingPages.clear();
  pendingActivities.clear();
  if (pageTimer) clearTimeout(pageTimer);
  if (activityTimer) clearTimeout(activityTimer);
  pageTimer = activityTimer = null;
  inFlight.clear();
}

/** The bundled course texts never change while the app runs. */
let contentIndex: Promise<CourseManifest[]> | null = null;
export const loadContentIndex = (): Promise<CourseManifest[]> => {
  contentIndex ??= api.contentIndex().catch(() => {
    contentIndex = null;
    return [];
  });
  return contentIndex;
};

// ---- pure helpers ----

export const pageKey = (source: string, page: string) => `${source}/${page}`;

/** Where each page key sits: the source's place in the index, then the page's in its contents. */
function tocOrder(index: CourseManifest[]): Map<string, number> {
  const order = new Map<string, number>();
  let n = 0;
  for (const m of index) for (const t of m.toc) order.set(pageKey(m.id, t.page), n++);
  return order;
}

/** The bundled pages a step covers: its read's page, through read_to when it has one. */
export function stepPages(step: GuideStep, index: CourseManifest[]): string[] {
  const ref = step.read ? resolveCourseUrl(index, step.read) : null;
  if (!ref) return [];
  const m = index.find((s) => s.id === ref.source)!;
  const from = m.toc.findIndex((t) => t.page === ref.page);
  const to = step.read_to ? m.toc.findIndex((t) => t.page === step.read_to) : -1;
  if (to < from) return [pageKey(m.id, ref.page)];
  return m.toc.slice(from, to + 1).map((t) => pageKey(m.id, t.page));
}

/**
 * The bundled pages an activity covers, as "<source>/<page>" in contents
 * order: its `reading` ranges, else every step's bundled pages. Docs links
 * do not count, or the Rust Book's index link would add its title page.
 */
export function readingScope(activity: Activity, index: CourseManifest[]): string[] {
  const keys = new Set<string>();
  if (activity.reading?.length) {
    for (const r of activity.reading) {
      const m = index.find((s) => s.id === r.source);
      if (!m) continue;
      const from = m.toc.findIndex((t) => t.page === r.from);
      const to = m.toc.findIndex((t) => t.page === r.to);
      if (from < 0 || to < from) continue;
      for (const t of m.toc.slice(from, to + 1)) keys.add(pageKey(m.id, t.page));
    }
    return [...keys];
  }
  for (const s of activity.steps) for (const k of stepPages(s, index)) keys.add(k);
  const order = tocOrder(index);
  return [...keys].sort((a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0));
}

/**
 * Where a step that spans pages (read_to) resumes: the last page the
 * learner had open if it is in the range, else the first page in the range
 * not yet read, else the step's read. Null for a step without a bundled read.
 */
export function rangeResume(step: GuideStep, state: ActivityState | undefined, l: Learning, index: CourseManifest[]): string | null {
  const pages = stepPages(step, index);
  if (!step.read || pages.length === 0) return null;
  if (!step.read_to) return step.read;
  const last = state?.last_url ? resolveCourseUrl(index, state.last_url) : null;
  if (last && state?.last_url && pages.includes(pageKey(last.source, last.page))) return state.last_url;
  const unread = pages.find((k) => !l.pages[k]?.read);
  if (unread) {
    const [source, ...rest] = unread.split("/");
    const m = index.find((s) => s.id === source)!;
    return courseUrl(m, rest.join("/"));
  }
  return step.read;
}

export interface CourseProgress {
  stepsDone: number;
  stepsTotal: number;
  pagesRead: number;
  pagesTotal: number;
  /** 1-based: the stored current step when it exists, else the first not done, else the last. */
  currentStep: number;
}

/** Steps past the activity's current count are ignored here, never deleted. */
export function courseProgress(activity: Activity, l: Learning, index: CourseManifest[]): CourseProgress {
  const state = l.activities[activity.id];
  const total = activity.steps.length;
  const done = new Set((state?.done_steps ?? []).filter((n) => n >= 1 && n <= total));
  const scope = readingScope(activity, index);
  const stored = state?.current_step ?? 0;
  let currentStep = stored >= 1 && stored <= total ? stored : 0;
  if (!currentStep) {
    currentStep = total;
    for (let n = 1; n <= total; n++) {
      if (!done.has(n)) {
        currentStep = n;
        break;
      }
    }
  }
  return {
    stepsDone: done.size,
    stepsTotal: total,
    pagesRead: scope.filter((k) => l.pages[k]?.read).length,
    pagesTotal: scope.length,
    currentStep,
  };
}

/** Plain numbers about a scrolled page, so the maths needs no layout. */
export interface PageGeometry {
  scrollTop: number;
  scrollHeight: number;
  clientHeight: number;
  /** Every heading's id and its top, measured from the top of the scrolled content, in page order. */
  headings: { id: string; top: number }[];
}

/** 0..1 through the page, or 1 when it fits without scrolling. */
export function scrollFraction(g: Pick<PageGeometry, "scrollTop" | "scrollHeight" | "clientHeight">): number {
  const range = g.scrollHeight - g.clientHeight;
  if (range <= 1) return 1;
  return Math.min(1, Math.max(0, g.scrollTop / range));
}

/** True for a heading id learning_set_page accepts. */
export const validAnchor = (id: string) => id.length > 0 && [...id].length <= MAX_ANCHOR && ANCHOR.test(id);

/** The end of the section that starts at heading `i`. */
const sectionEnd = (g: PageGeometry, i: number) => g.headings[i + 1]?.top ?? g.scrollHeight;

/**
 * Where the view is: the last heading at or above the view top, how far
 * through its section the top is, and the scroll fraction as a fallback.
 * A heading id the backend would refuse (empty, too long or with other
 * characters) is left out, and the position then rests on pos.
 */
export function capturePosition(g: PageGeometry): PagePatch {
  const pos = scrollFraction(g);
  let i = -1;
  for (let j = 0; j < g.headings.length; j++) if (g.headings[j].top <= g.scrollTop + 1) i = j;
  const h = g.headings[i];
  let anchor: string | null = null;
  let anchor_offset = 0;
  if (h && validAnchor(h.id)) {
    const height = sectionEnd(g, i) - h.top;
    anchor = h.id;
    anchor_offset = height > 0 ? Math.min(1, Math.max(0, (g.scrollTop - h.top) / height)) : 0;
  }
  return { pos, anchor, anchor_offset, max: pos, read: pos >= 0.95 };
}

/** The scrollTop that puts the view back where `state` says, even after the column width changed. */
export function restoreTop(g: PageGeometry, state: Pick<PageState, "pos" | "anchor" | "anchor_offset">): number {
  const range = Math.max(0, g.scrollHeight - g.clientHeight);
  const i = state.anchor ? g.headings.findIndex((x) => x.id === state.anchor) : -1;
  const top = i >= 0 ? g.headings[i].top + state.anchor_offset * (sectionEnd(g, i) - g.headings[i].top) : state.pos * range;
  return Math.round(Math.min(range, Math.max(0, top)));
}
