// Courses: activities of one track that open one after another, and the
// entries (courses and singles) a section page lists. Pure. Everything is
// computed from `catalog.courses`; a catalog without it (the test
// fixtures) has only singles. `Activity.course` is never read.
import type { Activity, Catalog, CourseDef, Learning, PartName, PathDef, ProgressView, SectionId } from "./api";

export interface CourseView {
  course: CourseDef;
  /** In order. */
  parts: Activity[];
  /** Parts in progress.completed. */
  finished: number;
  /** The first unfinished part; null when all are finished. */
  current: Activity | null;
  /** The first unfinished part after `current`. */
  next: Activity | null;
  /** Any part finished, set up or with learning state. */
  started: boolean;
  /** The first that holds: finished, in progress, locked, not started. */
  state: "locked" | "not-started" | "in-progress" | "finished";
  /** The latest learning `updated` over its parts; 0 when none. */
  updated: number;
}

/** What a section page lists: a course, or an activity in no course. */
export type Entry = { kind: "course"; course: CourseDef; parts: Activity[] } | { kind: "single"; activity: Activity };

export type EntryStatus = "in-progress" | "not-started" | "finished";

interface Index {
  /** Part id -> its course. */
  courseOf: Map<string, CourseDef>;
  /** Course id -> its parts, in order. */
  parts: Map<string, Activity[]>;
  /** Course id -> its path. */
  pathOf: Map<string, PathDef>;
}
const indexes = new WeakMap<Catalog, Index>();

function index(catalog: Catalog): Index {
  let ix = indexes.get(catalog);
  if (ix) return ix;
  const byId = new Map(catalog.activities.map((a) => [a.id, a]));
  ix = { courseOf: new Map(), parts: new Map(), pathOf: new Map() };
  for (const c of catalog.courses ?? []) {
    const parts = c.parts.map((id) => byId.get(id)).filter((a): a is Activity => !!a);
    ix.parts.set(c.id, parts);
    for (const p of parts) ix.courseOf.set(p.id, c);
  }
  for (const path of catalog.paths ?? []) for (const id of path.courses) ix.pathOf.set(id, path);
  indexes.set(catalog, ix);
  return ix;
}

/** The course `a` is a part of, or null for a single. */
export function courseOf(a: Activity, catalog: Catalog): CourseDef | null {
  return index(catalog).courseOf.get(a.id) ?? null;
}

/** A course's parts, in order. */
export function partsOf(c: CourseDef, catalog: Catalog): Activity[] {
  return index(catalog).parts.get(c.id) ?? [];
}

/** The path that fills a section's track, or null. */
export function pathFor(catalog: Catalog, section: SectionId, track: string): PathDef | null {
  return (catalog.paths ?? []).find((p) => p.section === section && p.track === track) ?? null;
}
/** Where a course sits in its path: `n` is 1-based ("Step 3 of 6"). Null when it is in none. */
export function pathOf(course: CourseDef, catalog: Catalog): { path: PathDef; n: number; total: number } | null {
  const path = index(catalog).pathOf.get(course.id);
  if (!path) return null;
  return { path, n: path.courses.indexOf(course.id) + 1, total: path.courses.length };
}
/**
 * Where `a` sits in its course: `n` counts from the course's `number_from`
 * and `total` is the last part's number ("Project 6 of 12"); `index` is
 * 0-based. Null for a single.
 */
export function partOf(a: Activity, catalog: Catalog): { course: CourseDef; index: number; n: number; total: number } | null {
  const course = courseOf(a, catalog);
  if (!course) return null;
  const parts = partsOf(course, catalog);
  const i = parts.findIndex((p) => p.id === a.id);
  // Rust fills the default 1; the raw activities.json (read by tests) may leave it out.
  const from = course.number_from ?? 1;
  return { course, index: i, n: from + i, total: from + parts.length - 1 };
}

const PART_WORD: Record<PartName, string> = { chapter: "Chapter", part: "Part", project: "Project" };

/** "Chapter 4", for headings and labels. */
export const partWord = (name: PartName, n: number) => `${PART_WORD[name]} ${n}`;

/** "Chapter 4: Understanding Ownership", or null for a single. */
export function partLabel(a: Activity, catalog: Catalog): string | null {
  const p = partOf(a, catalog);
  if (!p) return null;
  const word = partWord(p.course.part_name, p.n);
  return a.short_title ? `${word}: ${a.short_title}` : word;
}

/** "chapter 4", inside a sentence, or null for a single. */
export function partShort(a: Activity, catalog: Catalog): string | null {
  const p = partOf(a, catalog);
  return p ? `${p.course.part_name} ${p.n}` : null;
}

const finishedIn = (a: Activity, view: ProgressView) => view.progress.completed.includes(a.id);

/** Finished, set up or with learning state. */
function started(a: Activity, view: ProgressView, l: Learning): boolean {
  return finishedIn(a, view) || a.id in view.progress.setup_done || l.activities[a.id] !== undefined;
}

export function courseView(c: CourseDef, catalog: Catalog, view: ProgressView, l: Learning): CourseView {
  return viewOf(c, partsOf(c, catalog), view, l);
}

function viewOf(c: CourseDef, parts: Activity[], view: ProgressView, l: Learning): CourseView {
  const finished = parts.filter((p) => finishedIn(p, view)).length;
  const at = parts.findIndex((p) => !finishedIn(p, view));
  const current = at < 0 ? null : parts[at];
  const next = at < 0 ? null : (parts.slice(at + 1).find((p) => !finishedIn(p, view)) ?? null);
  const isStarted = parts.some((p) => started(p, view, l));
  const state: CourseView["state"] =
    parts.length > 0 && finished === parts.length
      ? "finished"
      : isStarted
        ? "in-progress"
        : parts.length > 0 && !view.unlocked.includes(parts[0].id)
          ? "locked"
          : "not-started";
  const updated = parts.reduce((m, p) => Math.max(m, l.activities[p.id]?.updated ?? 0), 0);
  return { course: c, parts, finished, current, next, started: isStarted, state, updated };
}

/** Courses and singles of a section in catalog order; a course sits where its first part is. */
export function entries(catalog: Catalog, section: SectionId): Entry[] {
  const out: Entry[] = [];
  const seen = new Set<string>();
  for (const a of catalog.activities) {
    if (a.section !== section) continue;
    const course = courseOf(a, catalog);
    if (!course) out.push({ kind: "single", activity: a });
    else if (!seen.has(course.id)) {
      seen.add(course.id);
      out.push({ kind: "course", course, parts: partsOf(course, catalog) });
    }
  }
  return out;
}

/** Longest filter query, as the search field's maxlength. */
export const MAX_QUERY = 80;

/** Lower-cased, diacritics removed (NFKD, combining marks dropped), whitespace collapsed. */
export function normalise(text: string): string {
  return text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/\s+/g, " ").trim();
}

const hasAll = (text: string, words: string[]) => words.every((w) => text.includes(w));

/** What a part or single builds: its Built title and summary. */
const builtText = (a: Activity) => `${a.built?.title ?? ""}\n${a.built?.summary ?? ""}`;

/**
 * Whether every word of `query` appears in the entry's text: its title,
 * track, blurb and what it builds, and for a course every part's title,
 * short title and what it builds. `part` is the first part that matches:
 * through the words the course's own text lacks, or, when the course's
 * text has them all, a part whose short title and build have them all too.
 */
export function entryMatches(e: Entry, query: string): { match: boolean; part: Activity | null } {
  const words = normalise(query.slice(0, MAX_QUERY)).split(" ").filter(Boolean);
  if (words.length === 0) return { match: true, part: null };
  const own = (x: { title: string; track: string; blurb: string }) => normalise(`${x.title}\n${x.track}\n${x.blurb}`);
  if (e.kind === "single") return { match: hasAll(normalise(`${own(e.activity)}\n${builtText(e.activity)}`), words), part: null };
  const courseText = own(e.course);
  // Without the full title, which repeats the course's name in every part.
  const partOwn = (p: Activity) => normalise(`${p.short_title ?? ""}\n${builtText(p)}`);
  if (hasAll(courseText, words)) return { match: true, part: e.parts.find((p) => hasAll(partOwn(p), words)) ?? null };
  const partText = (p: Activity) => normalise(`${p.title}\n${p.short_title ?? ""}\n${builtText(p)}`);
  const all = `${courseText}\n${e.parts.map(partText).join("\n")}`;
  if (!hasAll(all, words)) return { match: false, part: null };
  const missing = words.filter((w) => !courseText.includes(w));
  const part =
    e.parts.find((p) => hasAll(`${courseText}\n${partText(p)}`, words)) ??
    e.parts.find((p) => missing.some((w) => partText(p).includes(w))) ??
    null;
  return { match: true, part };
}

/** For the status filter: a course by its parts, a single by itself. */
export function entryStatus(e: Entry, view: ProgressView, l: Learning): EntryStatus {
  if (e.kind === "course") {
    const state = viewOf(e.course, e.parts, view, l).state;
    return state === "finished" ? "finished" : state === "in-progress" ? "in-progress" : "not-started";
  }
  if (finishedIn(e.activity, view)) return "finished";
  return started(e.activity, view, l) ? "in-progress" : "not-started";
}

const folderOf = (a: Activity) => a.folder ?? a.id;

/**
 * The frontend's guess at Rust's quiet-setup rules (commands.rs
 * check_quiet_setup): a course part other than part 1, unlocked, whose part
 * before is set up in the same folder, with a setup that only checks tools
 * and copies starter files. Rust also checks the folder exists.
 */
export function canQuietSetup(a: Activity, catalog: Catalog, view: ProgressView): boolean {
  const course = courseOf(a, catalog);
  if (!course || course.parts[0] === a.id || !view.unlocked.includes(a.id)) return false;
  const prev = catalog.activities.find((p) => p.id === a.after);
  if (!prev || !(prev.id in view.progress.setup_done) || folderOf(prev) !== folderOf(a)) return false;
  return a.setup.every((s) => s.kind === "require_tool" || s.kind === "scaffold");
}

/** Evenings per `time` phrase, for a course's length. Add any new phrase a part uses. */
export const EVENINGS: Record<string, number> = {
  "1 evening": 1,
  "1-2 evenings": 1.5,
  "2 evenings": 2,
  "2-3 evenings": 2.5,
  "a few evenings": 3,
  "a weekend": 3,
  "a weekend or two": 4.5,
  "2 weekends": 6,
  "2-3 weekends": 7.5,
  "one Test Day": 1,
};

/** The course's length in whole evenings, or null when a part's time is not in EVENINGS. */
export function courseEvenings(view: CourseView): number | null {
  let sum = 0;
  for (const p of view.parts) {
    const n = EVENINGS[p.time];
    if (n === undefined) return null;
    sum += n;
  }
  return Math.round(sum);
}
