import { PROGRESS_EVENT, type Catalog, type ProgressView } from "../api";
import { h } from "../ui/dom";
import { fillBar, setFill } from "./progressBar";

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

/**
 * Sidebar footer: points, the next unlock and a thin bar filled to
 * points / threshold; redraws on every progress change. The bar element is
 * kept between redraws so its width change animates.
 */
export function pointsFooter(catalog: Catalog | null, initial: ProgressView | null): HTMLElement {
  const footer = h("div", { class: "points-footer" });
  const bar = fillBar(0, "Points toward the next unlock");
  bar.classList.add("next-unlock-bar");
  const draw = (view: ProgressView | null) => {
    const next = catalog && view ? nextUnlock(catalog, view) : null;
    const points = view?.points ?? 0;
    footer.replaceChildren(h("p", { class: "points" }, h("strong", { class: "points-value" }, String(points)), " points"));
    if (!next) return;
    setFill(bar, next.at > 0 ? points / next.at : 0, `${points} of ${next.at} points toward ${next.title}`);
    footer.append(h("p", { class: "next-unlock" }, `Next unlock: ${next.title} at ${next.at}`), bar);
  };
  draw(initial);
  window.addEventListener(PROGRESS_EVENT, (ev) => draw((ev as CustomEvent<ProgressView>).detail));
  return footer;
}
