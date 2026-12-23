import { api, motivationOf, type Activity, type Catalog, type CourseManifest, type Learning, type ProgressView } from "../api";
import { courseFraction, courseLabel, metaLine } from "../components/activityCard";
import { fillBar } from "../components/progressBar";
import { journal } from "../journal";
import { courseProgress, learning, loadContentIndex } from "../learning";
import { now } from "../motivation/clock";
import { tonightCard, tonightPick } from "../motivation/tonight";
import { href, navigate } from "../router";
import { clear, h } from "../ui/dom";

/**
 * Set up, open and not finished, in catalog order. A course's next part can
 * share a set-up folder while it is still locked, so it waits here too.
 */
export function continueList(catalog: Catalog, view: ProgressView): Activity[] {
  return catalog.activities.filter(
    (a) => a.id in view.progress.setup_done && view.unlocked.includes(a.id) && !view.progress.completed.includes(a.id),
  );
}

/**
 * Continue's order: activities with learning state first, the most recently
 * changed first, then the rest in `continueList` order.
 */
export function continueOrder(list: Activity[], l: Learning): Activity[] {
  const updated = (a: Activity) => l.activities[a.id]?.updated;
  const withState = list.filter((a) => updated(a) !== undefined).sort((a, b) => updated(b)! - updated(a)!);
  return [...withState, ...list.filter((a) => updated(a) === undefined)];
}
/** The first `max` characters of a step text, cut at a word, with an ellipsis when cut. */
export function cutText(text: string, max = 70): string {
  const t = text.replace(/`/g, "").replace(/\s+/g, " ").trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max);
  const space = cut.lastIndexOf(" ");
  return `${(space > 0 ? cut.slice(0, space) : cut).replace(/[\s.,;:]+$/, "")}\u2026`;
}
/**
 * The Home strip's cumulative totals: done marks within each activity's
 * steps, pages marked read, and finished activities. Nothing here falls on
 * its own; steps done goes down only when the learner removes a mark.
 */
export function progressTotals(catalog: Catalog, view: ProgressView, l: Learning, index: CourseManifest[]): { steps: number; pages: number; finished: number } {
  return {
    steps: catalog.activities.reduce((n, a) => n + (l.activities[a.id] ? courseProgress(a, l, index).stepsDone : 0), 0),
    pages: Object.values(l.pages).filter((p) => p.read).length,
    finished: catalog.activities.filter((a) => view.progress.completed.includes(a.id)).length,
  };
}
/**
 * Unlocked, untouched activities: the first one of each section, so every
 * hobby shows up, then more in catalog order until there are 3. Beginner and
 * Python ones come before SQL ones.
 */
export function tryNextList(catalog: Catalog, view: ProgressView): Activity[] {
  const rank = (a: Activity) => (a.level === "beginner" || a.level === "uses-python" ? 0 : 1);
  const open = catalog.activities
    .filter(
      (a) => view.unlocked.includes(a.id) && !view.progress.completed.includes(a.id) && !(a.id in view.progress.setup_done),
    )
    .sort((a, b) => rank(a) - rank(b));
  const picked = catalog.sections.flatMap((s) => open.find((a) => a.section === s.id) ?? []);
  for (const a of open) {
    if (picked.length >= 3) break;
    if (!picked.includes(a)) picked.push(a);
  }
  return picked;
}

/**
 * Unlocked by points (threshold above 0) or by finishing the activity before
 * it, not done, and not already shown in Continue or Try next. Steps opened by
 * finishing come first, then the highest threshold. At most 2 per section, so
 * one finish that opens many steps does not fill the list.
 */
export function recentlyUnlocked(catalog: Catalog, view: ProgressView): Activity[] {
  const shown = new Set(tryNextList(catalog, view).map((a) => a.id));
  const perSection = new Map<string, number>();
  return catalog.activities
    .filter(
      (a) =>
        (a.unlock_points > 0 || !!a.after) &&
        view.unlocked.includes(a.id) &&
        !view.progress.completed.includes(a.id) &&
        !(a.id in view.progress.setup_done) &&
        !shown.has(a.id),
    )
    .sort((a, b) => Number(!!b.after) - Number(!!a.after) || b.unlock_points - a.unlock_points)
    .filter((a) => {
      const n = perSection.get(a.section) ?? 0;
      perSection.set(a.section, n + 1);
      return n < 2;
    })
    .slice(0, 4);
}

/** Start is quiet while the Tonight card holds the screen's one primary button. */
function compactCard(a: Activity, view: ProgressView, section: string, quiet: boolean): HTMLElement {
  return h(
    "article",
    { class: "card compact", "data-id": a.id },
    h("span", { class: "card-section" }, section),
    h("h3", {}, a.title),
    h("p", { class: "meta" }, metaLine(a)),
    h(
      "div",
      { class: "card-actions" },
      h(
        "button",
        { class: `btn ${quiet ? "btn-quiet" : "btn-primary"}`, onclick: () => navigate("workbench", a.id) },
        a.id in view.progress.setup_done ? "Continue" : "Start",
      ),
    ),
  );
}

export async function renderHome(root: HTMLElement): Promise<void> {
  const [catalog, view, , index, j, settings] = await Promise.all([
    api.getCatalog(),
    api.getProgress(),
    learning.load(),
    loadContentIndex(),
    journal.fresh(),
    api.getSettings().catch(() => null),
  ]);
  const l = learning.get();
  const sectionTitle = (a: Activity) => catalog.sections.find((s) => s.id === a.section)?.title ?? a.section;
  const pick = tonightPick(catalog, view, l);
  const tonight = tonightCard({ catalog, view, learning: l, index, journal: j, motivation: motivationOf(settings), now: now(), sectionTitle });
  // Nothing is shown twice: the Tonight activity leaves the lists below.
  const shown = (a: Activity) => a.id !== pick?.activity.id;
  const going = continueOrder(continueList(catalog, view), l).filter(shown);
  const next = tryNextList(catalog, view).filter(shown);
  const fresh = recentlyUnlocked(catalog, view).filter(shown);
  const quiet = !!tonight;
  const sections: HTMLElement[] = tonight ? [tonight] : [];
  if (going.length > 0) {
    sections.push(
      h(
        "section",
        { class: "home-section continue" },
        h("h2", {}, "Continue"),
        h(
          "ul",
          { class: "continue-list" },
          going.map((a, i) => {
            const p = courseProgress(a, l, index);
            const step = a.steps[p.currentStep - 1];
            const steps = courseLabel(p, true);
            const label = `${p.stepsDone} of ${p.stepsTotal} steps done`;
            return h(
              "li",
              { "data-id": a.id },
              h(
                "div",
                { class: "continue-main" },
                h("p", { class: "continue-head" }, h("span", { class: "continue-title" }, a.title), h("span", { class: "muted" }, sectionTitle(a))),
                fillBar(courseFraction(p, true), steps),
                h("p", { class: "continue-next" }, step ? `${label} \u00b7 Next: ${cutText(step.text)}` : label),
              ),
              // One obvious next action: Tonight's button, else the first row's Open.
              h("button", { class: `btn ${i === 0 && !quiet ? "btn-primary" : "btn-quiet"}`, onclick: () => navigate("workbench", a.id) }, "Open"),
            );
          }),
        ),
      ),
    );
  }
  const totals = progressTotals(catalog, view, l, index);
  const built = j.built.filter((b) => !b.hidden).length;
  if (totals.steps + totals.pages + totals.finished + built > 0) {
    sections.push(
      h(
        "p",
        { class: "home-strip" },
        `Steps done ${totals.steps} \u00b7 Pages read ${totals.pages} \u00b7 Activities finished ${totals.finished}`,
        built > 0 ? [" \u00b7 ", h("a", { href: href("progress"), class: "strip-link" }, `Built ${built}`)] : null,
      ),
    );
  }
  if (next.length > 0) {
    sections.push(
      h(
        "section",
        { class: "home-section try-next" },
        h("h2", {}, "Try next"),
        h("div", { class: "card-grid" }, next.map((a) => compactCard(a, view, sectionTitle(a), quiet))),
      ),
    );
  }
  if (fresh.length > 0) {
    sections.push(
      h(
        "section",
        { class: "home-section recently-unlocked" },
        h("h2", {}, "Recently unlocked"),
        h("div", { class: "card-grid" }, fresh.map((a) => compactCard(a, view, sectionTitle(a), quiet))),
      ),
    );
  }
  clear(root);
  root.append(h("h1", {}, "Home"), ...sections);
}
