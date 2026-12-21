import { api, type Activity, type Catalog, type ProgressView } from "../api";
import { metaLine } from "../components/activityCard";
import { navigate } from "../router";
import { clear, h } from "../ui/dom";

/** Set up and not finished, in catalog order. */
export function continueList(catalog: Catalog, view: ProgressView): Activity[] {
  return catalog.activities.filter((a) => a.id in view.progress.setup_done && !view.progress.completed.includes(a.id));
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

function compactCard(a: Activity, view: ProgressView, section: string): HTMLElement {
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
        { class: "btn btn-primary", onclick: () => navigate("workbench", a.id) },
        a.id in view.progress.setup_done ? "Continue" : "Start",
      ),
    ),
  );
}

export async function renderHome(root: HTMLElement): Promise<void> {
  const [catalog, view] = await Promise.all([api.getCatalog(), api.getProgress()]);
  const sectionTitle = (a: Activity) => catalog.sections.find((s) => s.id === a.section)?.title ?? a.section;
  const going = continueList(catalog, view);
  const next = tryNextList(catalog, view);
  const fresh = recentlyUnlocked(catalog, view);
  const sections: HTMLElement[] = [];
  if (going.length > 0) {
    sections.push(
      h(
        "section",
        { class: "home-section continue" },
        h("h2", {}, "Continue"),
        h(
          "ul",
          { class: "continue-list" },
          going.map((a) =>
            h(
              "li",
              { "data-id": a.id },
              h("span", { class: "continue-title" }, a.title),
              h("span", { class: "muted" }, sectionTitle(a)),
              h("button", { class: "btn btn-primary", onclick: () => navigate("workbench", a.id) }, "Open"),
            ),
          ),
        ),
      ),
    );
  }
  if (next.length > 0) {
    sections.push(
      h("section", { class: "home-section try-next" }, h("h2", {}, "Try next"), h("div", { class: "card-grid" }, next.map((a) => compactCard(a, view, sectionTitle(a))))),
    );
  }
  if (fresh.length > 0) {
    sections.push(
      h(
        "section",
        { class: "home-section recently-unlocked" },
        h("h2", {}, "Recently unlocked"),
        h("div", { class: "card-grid" }, fresh.map((a) => compactCard(a, view, sectionTitle(a)))),
      ),
    );
  }
  clear(root);
  root.append(h("h1", {}, "Home"), ...sections);
}
