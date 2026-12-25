import { api, LEVEL_LABELS, type Activity, type Catalog, type ContinueLink, type ProgressView } from "../api";
import type { CourseProgress } from "../learning";
import { navigate } from "../router";
import { errorText, h, type Child } from "../ui/dom";
import { check, externalLink, lock } from "../ui/icons";
import { fillBar } from "./progressBar";

/** "Beginner · 1-2 evenings · +30 points", each part kept on one line. */
export function metaLine(activity: Activity): Child[] {
  const parts = [LEVEL_LABELS[activity.level], activity.time, `+${activity.points} points`];
  return parts.flatMap((part, i) => [i > 0 ? " · " : null, h("span", { class: "meta-part" }, part)]);
}

/** "Unlocks when you finish Project 1: Boolean logic", or "Unlocks at 40 points". */
export function lockLabel(activity: Activity, catalog: Catalog, view: ProgressView): string {
  if (activity.after && !view.progress.completed.includes(activity.after)) {
    const before = catalog.activities.find((a) => a.id === activity.after);
    return `Unlocks when you finish ${before?.title ?? activity.after}`;
  }
  return `Unlocks at ${activity.unlock_points} points`;
}
/** "3 of 7 steps done", "0 of 1 step done". */
export function stepsLabel(p: CourseProgress): string {
  return `${p.stepsDone} of ${p.stepsTotal} ${p.stepsTotal === 1 ? "step" : "steps"} done`;
}
/** "3 of 7 steps done", plus " · 9 of 14 pages read" when the activity has a reading scope. */
export function progressLabel(p: CourseProgress): string {
  const steps = stepsLabel(p);
  return p.pagesTotal > 0 ? `${steps} \u00b7 ${p.pagesRead} of ${p.pagesTotal} ${p.pagesTotal === 1 ? "page" : "pages"} read` : steps;
}
/** The head start's part of a bar label. */
export const SETUP_DONE = "Setup done";
/**
 * A set-up activity counts setup as one part done before its steps (the
 * head start): "Setup done · 3 of 7 steps done".
 */
export function courseLabel(p: CourseProgress, setUp: boolean): string {
  return setUp ? `${SETUP_DONE} \u00b7 ${progressLabel(p)}` : progressLabel(p);
}
/** (1 + done) / (1 + total) once set up, so a set-up course is never at 0. */
export function courseFraction(p: CourseProgress, setUp: boolean): number {
  if (setUp) return (1 + p.stepsDone) / (1 + p.stepsTotal);
  return p.stepsTotal > 0 ? p.stepsDone / p.stepsTotal : 0;
}
/** The bar and its label: both always describe the done-step count, never "Step N of M". */
export function courseBar(p: CourseProgress | undefined, done: boolean, setUp = false): HTMLElement {
  const label = done ? "Finished" : p ? courseLabel(p, setUp) : "";
  const fraction = done ? 1 : p ? courseFraction(p, setUp) : 0;
  return h("div", { class: "course-progress" }, fillBar(fraction, label), h("p", { class: "course-progress-label" }, label));
}
/** " · 5 to go" on a card locked by points: how far the next threshold is. */
export function toGo(activity: Activity, view: ProgressView): string {
  if (activity.after && !view.progress.completed.includes(activity.after)) return "";
  const left = activity.unlock_points - view.points;
  return left > 0 ? ` \u00b7 ${left} to go` : "";
}
/**
 * One activity: what it is, Start / Continue and Mark done. Locked cards have
 * no buttons. `progress` is given for activities that are set up or have
 * learning state; those, and done ones, show the course bar under the meta line.
 */
export function activityCard(activity: Activity, view: ProgressView, catalog: Catalog, progress?: CourseProgress): HTMLElement {
  const unlocked = view.unlocked.includes(activity.id);
  const done = view.progress.completed.includes(activity.id);
  const isSetUp = activity.id in view.progress.setup_done;
  const bar = unlocked && (done || progress) ? courseBar(progress, done, isSetUp) : null;
  // Once started, the bar and the next step say more than the blurb.
  const notStarted = !done && !isSetUp && !progress;
  const header = [
    h("h3", {}, activity.title),
    h("p", { class: "meta" }, metaLine(activity)),
    bar,
    !unlocked || notStarted ? h("p", { class: "blurb" }, activity.blurb) : null,
  ];
  if (!unlocked) {
    return h(
      "article",
      { class: "card activity locked", "data-id": activity.id },
      header,
      // What it makes, so a locked card is something to look forward to.
      activity.built?.summary ? h("p", { class: "preview" }, `What you'll build: ${activity.built.summary}`) : null,
      h("p", { class: "lock" }, lock(), lockLabel(activity, catalog, view), toGo(activity, view)),
    );
  }
  const status = h("p", { class: "card-status", role: "status" });
  const openButton = h(
    "button",
    { class: "btn btn-primary", onclick: () => navigate("workbench", activity.id) },
    isSetUp ? "Continue" : "Start",
  );
  const doneButton = h(
    "button",
    {
      class: `btn btn-quiet done-toggle${done ? " is-done" : ""}`,
      "aria-pressed": done ? "true" : "false",
      onclick: async () => {
        try {
          await api.setActivityDone(activity.id, !done);
        } catch (e) {
          status.textContent = errorText(e);
        }
      },
    },
    done ? [check(), "Done"] : "Mark done",
  );
  return h(
    "article",
    { class: `card activity${done ? " is-done" : ""}`, "data-id": activity.id },
    header,
    done && activity.keep_going?.length ? keepGoingLine(activity.keep_going[0], catalog) : null,
    h("div", { class: "card-actions" }, openButton, doneButton),
    status,
  );
}
/** Opens a continuation: a course in Hobby Hub on its page, a web link in the browser. */
export function openContinue(link: ContinueLink, catalog: Catalog): void {
  const course = link.course ? catalog.courses?.find((c) => c.id === link.course) : undefined;
  if (course) navigate(course.section, course.id);
  else if (link.url) void api.openLink(link.url);
}
/** A continuation as a link button; a web link carries the "opens in your browser" title and icon. */
export function continueButton(link: ContinueLink, catalog: Catalog): HTMLElement {
  return h(
    "button",
    { class: "link-btn", title: link.url && !link.course ? `${link.url} opens in your browser` : null, onclick: () => openContinue(link, catalog) },
    link.label,
    link.url && !link.course ? externalLink(12) : null,
  );
}
/** "Keep going: Rust by Example", the first continuation, on a finished card. */
export function keepGoingLine(link: ContinueLink, catalog: Catalog): HTMLElement {
  return h("p", { class: "keep-going" }, "Keep going: ", continueButton(link, catalog));
}
