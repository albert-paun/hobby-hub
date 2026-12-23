// Progress bars. The segmented step bar is the Lesson header's: one segment
// per step, done steps filled, the current one outlined.
import { h } from "../ui/dom";

/**
 * `n` segments; steps in `done` (1-based) are filled and `current` is
 * outlined. Segments carry data-step so a caller can make them clickable.
 * aria-valuenow is the done count. With `setup`, a narrow filled "Set up"
 * segment leads, not clickable, and counts as one part done.
 */
export function segmentBar(n: number, done: Iterable<number>, current: number, opts: { setup?: boolean } = {}): HTMLElement {
  const marked = new Set(done);
  const count = [...marked].filter((s) => s >= 1 && s <= n).length;
  const setup = opts.setup ? 1 : 0;
  return h(
    "div",
    {
      class: "segments",
      role: "progressbar",
      "aria-label": "Steps done",
      "aria-valuemin": "0",
      "aria-valuemax": String(n + setup),
      "aria-valuenow": String(count + setup),
      "aria-valuetext": `${setup ? "Setup done and " : ""}${count} of ${n} steps done`,
    },
    setup ? h("span", { class: "seg-setup", title: "Setup done" }) : null,
    Array.from({ length: n }, (_, i) => {
      const step = i + 1;
      const cls = ["seg", marked.has(step) ? "done" : "", step === current ? "current" : ""].filter(Boolean).join(" ");
      return h("span", { class: cls, "data-step": String(step), title: `Go to step ${step}` });
    }),
  );
}
const percent = (fraction: number) => Math.round((Number.isFinite(fraction) ? Math.min(1, Math.max(0, fraction)) : 0) * 100);
/**
 * A 4 px bar filled to `fraction` (clamped to 0..1), named `label` for
 * screen readers. aria-valuenow is the percentage.
 */
export function fillBar(fraction: number, label: string): HTMLElement {
  const pct = percent(fraction);
  return h(
    "div",
    { class: "fill-bar", role: "progressbar", "aria-label": label, "aria-valuemin": "0", "aria-valuemax": "100", "aria-valuenow": String(pct) },
    h("span", { class: "fill-bar-fill", style: `width: ${pct}%` }),
  );
}
/** Moves an existing fillBar to `fraction`, so the width change animates. */
export function setFill(bar: HTMLElement, fraction: number, label: string): void {
  const pct = percent(fraction);
  bar.setAttribute("aria-valuenow", String(pct));
  bar.setAttribute("aria-label", label);
  const fill = bar.querySelector<HTMLElement>(".fill-bar-fill");
  if (fill) fill.style.width = `${pct}%`;
}
