// A course on its section page: one card for every part, showing where the
// learner is (Now), what opens next (Next) and a way to the course page.
import { LEVEL_LABELS, type Activity, type Catalog, type CourseDef, type Learning, type PartName, type ProgressView } from "../api";
import { partLabel, partShort, partsOf, type CourseView } from "../courses";
import { learning } from "../learning";
import { resumeStep } from "../motivation/tonight";
import { href, navigate } from "../router";
import { h } from "../ui/dom";
import { check, lock } from "../ui/icons";
import { keepGoingLine, lockLabel, toGo } from "./activityCard";
import { fillBar } from "./progressBar";
/** "21 chapters", "1 project". */
export const partsText = (n: number, name: PartName) => `${n} ${name}${n === 1 ? "" : "s"}`;
/** "Beginner · 21 chapters": part 1's level and the number of parts. */
export function courseMeta(course: CourseDef, catalog: Catalog): string {
  const parts = partsOf(course, catalog);
  const level = parts[0] ? LEVEL_LABELS[parts[0].level] : null;
  return [level, partsText(parts.length, course.part_name)].filter(Boolean).join(" \u00b7 ");
}
/** "2 of 21 chapters finished", or "All 21 chapters finished". */
export function courseBarText(cv: CourseView): string {
  const total = partsText(cv.parts.length, cv.course.part_name);
  return cv.finished === cv.parts.length ? `All ${total} finished` : `${cv.finished} of ${total} finished`;
}
/** The course bar: finished parts of all parts, with no head start. */
export function courseSetBar(cv: CourseView): HTMLElement {
  const text = courseBarText(cv);
  const done = cv.state === "finished";
  return h(
    "div",
    { class: "course-progress" },
    fillBar(cv.parts.length > 0 ? cv.finished / cv.parts.length : 0, `${cv.course.title}: ${text}`),
    h("p", { class: "course-progress-label" }, done ? check(14) : null, text),
  );
}
/** The step Tonight would resume. */
const resumeAt = (a: Activity, l: Learning) => resumeStep(a, l.activities[a.id]).step;
const oneLine = (text: string) => text.replace(/`/g, "").replace(/\s+/g, " ").trim();
/**
 * Under the Now line: "Step 2 of 5 · {step text}" for a set-up part, as
 * Tonight's step line without the file; "5 steps · 1 evening" for a part
 * not set up yet.
 */
export function partStepLine(a: Activity, view: ProgressView, l: Learning): string {
  if (!(a.id in view.progress.setup_done)) return `${a.steps.length} ${a.steps.length === 1 ? "step" : "steps"} \u00b7 ${a.time}`;
  const n = resumeAt(a, l);
  const text = a.steps[n - 1]?.text;
  return [`Step ${n} of ${a.steps.length}`, text ? oneLine(text) : null].filter(Boolean).join(" \u00b7 ");
}
/** Opens a part's workbench; a set-up part opens at the step it resumes, as Tonight does. */
export async function openPart(a: Activity, view: ProgressView, l: Learning): Promise<void> {
  if (a.id in view.progress.setup_done) {
    learning.setActivity(a.id, { current_step: resumeAt(a, l) });
    await learning.flush();
  }
  navigate("workbench", a.id);
}
/** A single-line row with its full text in `title`; the label is the fixed 40 px column. */
function row(cls: string, label: string | null, ...lines: HTMLElement[]): HTMLElement {
  return h("div", { class: `course-row ${cls}` }, h("span", { class: "course-row-label" }, label ?? ""), h("div", { class: "course-row-body" }, lines));
}
const line = (cls: string, text: string, ...lead: (Node | null)[]) => h("p", { class: cls, title: text }, ...lead, text);
/** "All 21 chapters": the quiet way to the course page. */
const allLink = (course: CourseDef, n: number) =>
  h("a", { class: "btn btn-quiet course-all", href: href(course.section, course.id) }, `All ${partsText(n, course.part_name)}`);
export interface CourseCardOptions {
  /** The part a filter matched, when the course matched only through it. */
  match?: Activity | null;
  /** Where the course sits in its path, drawn above the title. */
  pathStep?: { n: number; total: number };
}
/**
 * One course on a section page. The state block is the first that holds:
 * finished, in progress, locked, not started. There is no Mark done: parts
 * are marked done in the workbench.
 */
export function courseCard(cv: CourseView, catalog: Catalog, view: ProgressView, l: Learning, opts: CourseCardOptions = {}): HTMLElement {
  const { course, parts } = cv;
  const first = parts[0];
  const cls = ["card", "course", cv.state === "finished" ? "is-done" : "", cv.state === "locked" ? "locked" : ""].filter(Boolean).join(" ");
  const matched = opts.match ? partLabel(opts.match, catalog) : null;
  const head = [
    opts.pathStep ? h("p", { class: "path-step" }, `Step ${opts.pathStep.n} of ${opts.pathStep.total}`) : null,
    h("h3", {}, h("a", { class: "course-title", href: href(course.section, course.id) }, course.title)),
    h("p", { class: "meta" }, courseMeta(course, catalog)),
    matched ? h("p", { class: "course-match" }, h("a", { href: href(course.section, course.id) }, `Matches ${matched}`)) : null,
  ];
  const body: (HTMLElement | null)[] = [];
  if (cv.state === "finished") {
    body.push(courseSetBar(cv));
    const link = course.keep_going?.[0];
    if (link) body.push(keepGoingLine(link, catalog));
    body.push(h("div", { class: "card-actions" }, allLink(course, parts.length)));
  } else if (cv.state === "in-progress" && cv.current) {
    const a = cv.current;
    const setUp = a.id in view.progress.setup_done;
    body.push(courseSetBar(cv));
    body.push(row("course-now-row", "Now", line("course-now", partLabel(a, catalog) ?? a.title), line("course-step muted", partStepLine(a, view, l))));
    body.push(
      h(
        "div",
        { class: "card-actions" },
        h("button", { class: "btn btn-primary course-go", onclick: () => void openPart(a, view, l) }, setUp ? "Continue" : "Start"),
        allLink(course, parts.length),
      ),
    );
    const next = cv.next;
    if (next) {
      const ready = view.unlocked.includes(next.id);
      const before = parts.find((p) => p.id === next.after);
      const label = partLabel(next, catalog) ?? next.title;
      const tail = ready ? " \u00b7 Ready" : before ? ` \u00b7 after ${partShort(before, catalog)}` : "";
      const nextLine = h("p", { class: "course-next", title: `${label}${tail}` }, ready ? null : lock(14), label, h("span", { class: "muted" }, tail));
      const build = next.built?.summary ? line("course-next course-next-build muted", `What you'll build: ${next.built.summary}`) : null;
      body.push(row("course-next-row", "Next", nextLine, ...(build ? [build] : [])));
    }
  } else if (cv.state === "locked" && first) {
    body.push(h("p", { class: "blurb" }, course.blurb));
    if (first.built?.summary) body.push(h("p", { class: "preview" }, `What you'll build: ${first.built.summary}`));
    body.push(h("p", { class: "lock" }, lock(), lockLabel(first, catalog, view), toGo(first, view)));
    body.push(h("div", { class: "card-actions" }, allLink(course, parts.length)));
  } else if (first) {
    const label = partLabel(first, catalog) ?? first.title;
    body.push(h("p", { class: "blurb" }, course.blurb));
    body.push(line("course-now", `Start with ${label}`));
    body.push(
      h(
        "div",
        { class: "card-actions" },
        h("button", { class: "btn btn-primary course-go", onclick: () => void openPart(first, view, l) }, "Start"),
        allLink(course, parts.length),
      ),
    );
  }
  return h("article", { class: cls, "data-course": course.id }, head, body);
}
