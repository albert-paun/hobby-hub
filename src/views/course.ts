// A course page (#/{section}/{courseId}): every part in order with its
// state, the one Now block, and where to go after the course.
import { api, PROGRESS_EVENT, type Activity, type Catalog, type ContinueLink, type CourseDef, type Learning, type ProgressView, type SectionId } from "../api";
import { lockLabel, openContinue, toGo } from "../components/activityCard";
import { courseMeta, courseSetBar, openPart, partStepLine } from "../components/courseCard";
import { courseEvenings, courseView, partLabel, partOf, partShort, pathOf, type CourseView } from "../courses";
import { learning } from "../learning";
import { pickButtonText, resumeStep } from "../motivation/tonight";
import { href, navigate } from "../router";
import { clear, h } from "../ui/dom";
import { arrowLeft, check, circle, externalLink, lock } from "../ui/icons";
import { noticeBox } from "./section";
const HEADINGS = { chapter: "Chapters", part: "Parts", project: "Projects" } as const;
/** "4 and 8", "4, 5 and 8". */
function andList(items: string[]): string {
  return items.length > 1 ? `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}` : (items[0] ?? "");
}
/**
 * "With The Rust Book, chapters 4 and 8" from `pairs_with`: parts grouped
 * by their course; a single by its title.
 */
export function pairsText(a: Activity, catalog: Catalog): string | null {
  const groups = new Map<string, { course: CourseDef; n: number[] }>();
  const singles: string[] = [];
  for (const id of a.pairs_with ?? []) {
    const other = catalog.activities.find((b) => b.id === id);
    if (!other) continue;
    const p = partOf(other, catalog);
    if (!p) {
      singles.push(other.title);
      continue;
    }
    const g = groups.get(p.course.id) ?? { course: p.course, n: [] };
    g.n.push(p.n);
    groups.set(p.course.id, g);
  }
  const parts = [...groups.values()].map((g) => `${g.course.title}, ${g.n.length === 1 ? g.course.part_name : `${g.course.part_name}s`} ${andList(g.n.map(String))}`);
  const all = [...parts, ...singles];
  return all.length ? `With ${all.join("; ")}` : null;
}
/** The right-hand state of a part row; "" on later locked parts. */
function partState(a: Activity, cv: CourseView, catalog: Catalog, view: ProgressView, l: Learning): string {
  if (view.progress.completed.includes(a.id)) return "Finished";
  if (!view.unlocked.includes(a.id)) {
    if (a.id !== cv.next?.id) return "";
    const before = cv.parts.find((p) => p.id === a.after);
    const short = before ? partShort(before, catalog) : null;
    return short ? `After ${short}` : "";
  }
  if (a.id === cv.current?.id && a.id in view.progress.setup_done) return `Step ${resumeStep(a, l.activities[a.id]).step} of ${a.steps.length}`;
  return "Ready";
}
function partIcon(a: Activity, cv: CourseView, view: ProgressView): SVGSVGElement {
  if (view.progress.completed.includes(a.id)) return check(14);
  if (!view.unlocked.includes(a.id)) return lock(14);
  const dot = circle(14);
  // A filled dot for the current part, an outlined circle for one that is open.
  if (a.id === cv.current?.id) dot.setAttribute("fill", "currentColor");
  return dot;
}
/** The Now block: Tonight's content and button for this course; the lock line while it is locked. */
function nowBlock(cv: CourseView, catalog: Catalog, view: ProgressView, l: Learning): HTMLElement | null {
  const a = cv.current;
  if (!a || cv.state === "finished") return null;
  const label = partLabel(a, catalog) ?? a.title;
  if (cv.state === "locked" || !view.unlocked.includes(a.id)) {
    return h(
      "section",
      { class: "course-now-block", "aria-label": "Now" },
      h("span", { class: "course-row-label" }, "Now"),
      h("div", { class: "course-row-body" }, h("p", { class: "course-now", title: label }, label), h("p", { class: "lock" }, lock(), lockLabel(a, catalog, view), toGo(a, view))),
    );
  }
  const setUp = a.id in view.progress.setup_done;
  const at = resumeStep(a, l.activities[a.id]);
  const text = pickButtonText({ activity: a, kind: setUp ? "resume" : "next-part", setUp }, at, catalog, l);
  const step = partStepLine(a, view, l);
  return h(
    "section",
    { class: "course-now-block", "aria-label": "Now" },
    h("span", { class: "course-row-label" }, "Now"),
    h(
      "div",
      { class: "course-row-body" },
      h("p", { class: "course-now", title: label }, label),
      h("p", { class: "course-step muted", title: step }, step),
      h("div", { class: "card-actions" }, h("button", { class: "btn btn-primary course-go", onclick: () => void openPart(a, view, l) }, text)),
    ),
  );
}
function partRow(a: Activity, cv: CourseView, catalog: Catalog, view: ProgressView, l: Learning): HTMLElement {
  const p = partOf(a, catalog);
  const open = view.unlocked.includes(a.id);
  const state = partState(a, cv, catalog, view, l);
  const pairs = pairsText(a, catalog);
  const content = [
    h("span", { class: "course-part-icon" }, partIcon(a, cv, view)),
    h("span", { class: "course-part-n" }, String(p?.n ?? "")),
    h(
      "span",
      { class: "course-part-text" },
      h("span", { class: "course-part-title" }, a.short_title ?? a.title),
      a.built?.summary ? h("span", { class: "course-part-build muted" }, `What you'll build: ${a.built.summary}`) : null,
      pairs ? h("span", { class: "course-part-pairs muted" }, pairs) : null,
    ),
    h("span", { class: "course-part-time muted" }, a.time),
    h("span", { class: "course-part-state" }, state),
  ];
  const cls = `course-part${a.id === cv.current?.id ? " is-current" : ""}${view.progress.completed.includes(a.id) ? " is-done" : ""}`;
  // Open parts open their workbench, finished ones too (to reread or reuse code).
  return open
    ? h("li", { "data-id": a.id }, h("button", { class: cls, onclick: () => navigate("workbench", a.id) }, content))
    : h("li", { "data-id": a.id, "aria-disabled": "true" }, h("div", { class: `${cls} is-locked` }, content));
}
function continueItem(link: ContinueLink, catalog: Catalog): HTMLElement {
  const web = !!link.url && !link.course;
  return h(
    "li",
    {},
    h(
      "button",
      { class: "link-btn", title: web ? `${link.url} opens in your browser` : null, onclick: () => openContinue(link, catalog) },
      link.label,
      web ? externalLink(12) : null,
    ),
    link.text ? h("span", { class: "muted" }, link.text) : null,
  );
}
/** "Beginner · 21 chapters · about 30 evenings · by … · doc.rust-lang.org". */
function metaRow(cv: CourseView, catalog: Catalog): HTMLElement {
  const { course } = cv;
  const evenings = courseEvenings(cv);
  const text = [courseMeta(course, catalog), evenings !== null ? `about ${evenings} ${evenings === 1 ? "evening" : "evenings"}` : null, course.by ? `by ${course.by}` : null]
    .filter(Boolean)
    .join(" \u00b7 ");
  const source = course.source;
  return h(
    "p",
    { class: "meta course-meta" },
    text,
    source
      ? [
          " \u00b7 ",
          h(
            "button",
            { class: "link-btn course-source", title: `${source.url} opens in your browser`, onclick: () => void api.openLink(source.url) },
            source.label || source.url,
            externalLink(12),
          ),
        ]
      : null,
  );
}
export async function renderCourse(root: HTMLElement, section: SectionId, courseId: string): Promise<void> {
  const [catalog, initial, settings] = await Promise.all([api.getCatalog(), api.getProgress(), api.getSettings().catch(() => null), learning.load()]);
  const info = catalog.sections.find((s) => s.id === section);
  const back = h("a", { class: "back", href: href(section) }, arrowLeft(), info?.title ?? section);
  const course = catalog.courses?.find((c) => c.id === courseId && c.section === section);
  clear(root);
  if (!course) {
    root.append(back, h("h1", {}, "Course"), h("p", {}, `No course called "${courseId}".`));
    return;
  }
  const extras = (settings?.local.notices ?? []).filter((n) => n.section === section);
  const notice = noticeBox(info?.notice, extras);
  const body = h("div", { class: "course-page" });
  const draw = (view: ProgressView) => {
    const l = learning.get();
    const cv = courseView(course, catalog, view, l);
    clear(body);
    const links = course.keep_going ?? [];
    const step = pathOf(course, catalog);
    body.append(
      metaRow(cv, catalog),
      ...(step ? [h("p", { class: "course-path muted" }, h("a", { href: href(section) }, `${step.path.track}, step ${step.n} of ${step.total}`))] : []),
      h("p", { class: "blurb course-blurb" }, course.blurb),
      ...(notice ? [notice] : []),
      courseSetBar(cv),
      ...[nowBlock(cv, catalog, view, l)].filter((x): x is HTMLElement => !!x),
      h("h2", {}, HEADINGS[course.part_name]),
      h(
        "ol",
        { class: "course-parts" },
        cv.parts.map((a) => partRow(a, cv, catalog, view, l)),
      ),
      ...(links.length
        ? [
            h("h2", {}, "After this course"),
            h(
              "ul",
              { class: "course-continue" },
              links.map((link) => continueItem(link, catalog)),
            ),
          ]
        : []),
    );
  };
  draw(initial);
  const onProgress = (ev: Event) => {
    if (!body.isConnected) return window.removeEventListener(PROGRESS_EVENT, onProgress);
    draw((ev as CustomEvent<ProgressView>).detail);
  };
  window.addEventListener(PROGRESS_EVENT, onProgress);
  root.append(back, h("h1", {}, course.title), body);
}
