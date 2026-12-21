import { PROGRESS_EVENT, type Catalog, type ProgressView } from "../api";
import { h } from "../ui/dom";

/**
 * The locked activity with the lowest threshold, in catalog order on ties.
 * Activities that open when an earlier one is finished (`after`) have no
 * points target, so they are left out.
 */
export function nextUnlock(catalog: Catalog, view: ProgressView): { title: string; at: number } | null {
  let best: { title: string; at: number } | null = null;
  for (const a of catalog.activities) {
    if (view.unlocked.includes(a.id) || a.after) continue;
    if (!best || a.unlock_points < best.at) best = { title: a.title, at: a.unlock_points };
  }
  return best;
}

/** Sidebar footer: points and the next unlock; redraws on every progress change. */
export function pointsFooter(catalog: Catalog | null, initial: ProgressView | null): HTMLElement {
  const footer = h("div", { class: "points-footer" });
  const draw = (view: ProgressView | null) => {
    const next = catalog && view ? nextUnlock(catalog, view) : null;
    footer.replaceChildren(h("p", { class: "points" }, h("strong", { class: "points-value" }, String(view?.points ?? 0)), " points"));
    if (next) footer.append(h("p", { class: "next-unlock" }, `Next unlock: ${next.title} at ${next.at}`));
  };
  draw(initial);
  window.addEventListener(PROGRESS_EVENT, (ev) => draw((ev as CustomEvent<ProgressView>).detail));
  return footer;
}
