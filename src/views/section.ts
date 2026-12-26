import { api, PROGRESS_EVENT, type Activity, type Catalog, type CourseDef, type ExtraNotice, type Notice, type PathDef, type ProgressView, type SectionId } from "../api";
import { activityCard } from "../components/activityCard";
import { courseCard } from "../components/courseCard";
import { fillBar } from "../components/progressBar";
import { courseView, entries, entryMatches, entryStatus, MAX_QUERY, pathFor, pathOf, type Entry, type EntryStatus } from "../courses";
import { setText, trackKey, trackProgress } from "../motivation/milestone";
import { courseProgress, learning, loadContentIndex } from "../learning";
import { href } from "../router";
import { clear, h } from "../ui/dom";
import { externalLink } from "../ui/icons";

/**
 * Rules to read before starting, such as safety, in a box under the title,
 * with the user's own lines and links from Settings added at the end.
 * Links open in the browser.
 */
export function noticeBox(notice: Notice | null | undefined, extras: ExtraNotice[]): HTMLElement | null {
  const items = [...(notice?.items ?? []), ...extras.flatMap((e) => e.items)];
  const links = extras.flatMap((e) => e.links);
  if (!items.length && !links.length) return null;
  const title = notice?.title ?? "Notes";
  return h(
    "aside",
    { class: "section-notice", "aria-label": title },
    h("h2", {}, title),
    h("ul", {}, items.map((item) => h("li", {}, item))),
    links.length
      ? h(
          "p",
          { class: "notice-links" },
          links.map((l) =>
            h(
              "button",
              { class: "btn btn-quiet", title: `${l.url} opens in your browser`, onclick: () => void api.openLink(l.url) },
              externalLink(12),
              l.label || l.url,
            ),
          ),
        )
      : null,
  );
}

/** "A, B and C". */
const andList = <T>(items: T[], sep: (last: boolean) => string): (T | string)[] =>
  items.flatMap((x, i) => (i === 0 ? [x] : [sep(i === items.length - 1), x]));
/** "Builds on JavaScript with Node, React and The Rust Book.", each a link to its course page. */
function buildsOnLine(path: PathDef, catalog: Catalog): HTMLElement | null {
  const courses = (path.builds_on ?? []).map((id) => catalog.courses?.find((c) => c.id === id)).filter((c): c is CourseDef => !!c);
  if (courses.length === 0) return null;
  const links = courses.map((c) => h("a", { href: href(path.section, c.id) }, c.title));
  return h("p", { class: "path-builds-on muted" }, "Builds on ", andList(links, (last) => (last ? " and " : ", ")), ".");
}
/** Sections with at least this many entries (courses and singles) get the filter row. */
export const FILTER_MIN_ENTRIES = 10;
type StatusFilter = "all" | EntryStatus;
interface FilterState {
  query: string;
  status: StatusFilter;
}
const STATUSES: { id: StatusFilter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "in-progress", label: "In progress" },
  { id: "not-started", label: "Not started" },
  { id: "finished", label: "Finished" },
];
/** Per section, for the app session only: a restart resets it, so an old filter never hides anything. */
const filters = new Map<SectionId, FilterState>();
export function resetFiltersForTests(): void {
  filters.clear();
}
const entryTrack = (e: Entry) => (e.kind === "course" ? e.course.track : e.activity.track);
const entryUnlocked = (e: Entry, view: ProgressView) => {
  const first = e.kind === "course" ? e.parts[0] : e.activity;
  return !!first && view.unlocked.includes(first.id);
};
/** Shared renderer for every activity section: an optional notice, the filter row, then courses and singles by track. */
export async function renderSection(root: HTMLElement, section: SectionId): Promise<void> {
  const [catalog, initial, settings, , index] = await Promise.all([
    api.getCatalog(),
    api.getProgress(),
    api.getSettings().catch(() => null),
    learning.load(),
    loadContentIndex(),
  ]);
  const extras = (settings?.local.notices ?? []).filter((n) => n.section === section);
  const info = catalog.sections.find((s) => s.id === section);
  const all = entries(catalog, section);
  const tracks = [...new Set(all.map(entryTrack))];
  const filtering = all.length >= FILTER_MIN_ENTRIES;
  const state: FilterState = filtering ? (filters.get(section) ?? { query: "", status: "all" }) : { query: "", status: "all" };
  if (filtering) filters.set(section, state);
  const body = h("div", { class: "tracks" });
  const summary = h("div", { class: "filter-summary", hidden: true });
  // Course progress for activities that are set up or have learning state.
  const progressOf = (a: Activity, view: ProgressView) =>
    a.id in view.progress.setup_done || learning.activity(a.id) ? courseProgress(a, learning.get(), index) : undefined;
  let view = initial;
  const draw = () => {
    clear(body);
    const l = learning.get();
    const sets = trackProgress(catalog, view);
    const active = state.query.trim() !== "" || state.status !== "all";
    let shown = 0;
    for (const track of tracks) {
      let list = all
        .filter((e) => entryTrack(e) === track)
        .map((e) => ({ e, m: entryMatches(e, state.query) }))
        .filter(({ e, m }) => m.match && (state.status === "all" || entryStatus(e, view, l) === state.status));
      // Not started: the ones open now first, then locked ones, each in catalog order.
      if (state.status === "not-started") list = [...list.filter(({ e }) => entryUnlocked(e, view)), ...list.filter(({ e }) => !entryUnlocked(e, view))];
      if (list.length === 0) continue;
      shown += list.length;
      const path = pathFor(catalog, section, track);
      // The track is a set only when it holds no course; a course's own bar is the set there.
      // A path track is a set of its courses.
      const set = path ? null : sets.get(trackKey({ section, track }));
      const label = set ? setText(set) : null;
      const pathDone = path
        ? path.courses.filter((id) => {
            const c = catalog.courses?.find((x) => x.id === id);
            return !!c && courseView(c, catalog, view, l).state === "finished";
          }).length
        : 0;
      const pathLabel = path ? `${pathDone} of ${path.courses.length} courses finished` : null;
      body.append(
        h(
          "section",
          { class: "track" },
          // One track: the h1 already says what it is.
          tracks.length > 1 ? h("h2", {}, track) : null,
          path && pathLabel
            ? [h("span", { class: "track-set" }, pathLabel), fillBar(path.courses.length > 0 ? pathDone / path.courses.length : 0, `${track}: ${pathLabel}`)]
            : null,
          // Under the heading row, above the cards.
          path && !active ? h("div", { class: "path-intro" }, h("p", { class: "path-blurb muted" }, path.blurb), buildsOnLine(path, catalog)) : null,
          set && label ? [h("span", { class: "track-set" }, label), fillBar(set.total > 0 ? set.finished / set.total : 0, `${track}: ${label}`)] : null,
          h(
            "div",
            { class: "card-grid" },
            list.map(({ e, m }) => {
              if (e.kind === "single") return activityCard(e.activity, view, catalog, progressOf(e.activity, view));
              const step = pathOf(e.course, catalog);
              return courseCard(courseView(e.course, catalog, view, l), catalog, view, l, {
                match: m.part,
                ...(step ? { pathStep: { n: step.n, total: step.total } } : {}),
              });
            }),
          ),
        ),
      );
    }
    // A course counts as finished only with every part; its finished parts are on its page.
    const emptyText = (view: ProgressView) => {
      if (state.query.trim()) return `Nothing matches "${state.query.trim()}".`;
      const partly = state.status === "finished" ? all.find((e) => e.kind === "course" && e.parts.some((p) => view.progress.completed.includes(p.id))) : undefined;
      if (partly?.kind === "course") return `No finished courses yet. Finished ${partly.course.part_name}s are on each course page.`;
      return "Nothing matches this filter.";
    };
    const clearButton = h("button", { class: "btn btn-quiet filter-clear", onclick: () => reset() }, "Clear");
    summary.hidden = !active;
    summary.replaceChildren(
      ...(active
        ? [
            h(
              "p",
              { class: "filter-count muted", role: "status" },
              shown === 0 ? emptyText(view) : `${shown} of ${all.length} shown`,
            ),
            clearButton,
          ]
        : []),
    );
  };
  const search = h("input", {
    type: "search",
    class: "filter-search",
    placeholder: "Filter courses and projects",
    "aria-label": "Filter courses and projects",
    maxlength: MAX_QUERY,
    value: state.query,
  });
  search.addEventListener("input", () => {
    state.query = search.value;
    draw();
  });
  search.addEventListener("keydown", (ev) => {
    if (ev.key !== "Escape" || !search.value) return;
    ev.preventDefault();
    search.value = "";
    state.query = "";
    draw();
  });
  const segments = STATUSES.map((s) =>
    h(
      "button",
      {
        class: "segment",
        "data-status": s.id,
        "aria-pressed": String(state.status === s.id),
        onclick: () => {
          state.status = s.id;
          drawSegments();
          draw();
        },
      },
      s.label,
    ),
  );
  const drawSegments = () => {
    for (const b of segments) b.setAttribute("aria-pressed", String(b.dataset.status === state.status));
  };
  const reset = () => {
    state.query = "";
    state.status = "all";
    search.value = "";
    drawSegments();
    draw();
  };
  draw();
  const onProgress = (ev: Event) => {
    if (!body.isConnected) return window.removeEventListener(PROGRESS_EVENT, onProgress);
    view = (ev as CustomEvent<ProgressView>).detail;
    draw();
  };
  window.addEventListener(PROGRESS_EVENT, onProgress);
  clear(root);
  const notice = noticeBox(info?.notice, extras);
  const filterRow = filtering
    ? [h("div", { class: "section-filter" }, search, h("div", { class: "segmented", role: "group", "aria-label": "Show" }, segments)), summary]
    : [];
  root.append(h("h1", {}, info?.title ?? section), ...(notice ? [notice] : []), ...filterRow, body);
}
