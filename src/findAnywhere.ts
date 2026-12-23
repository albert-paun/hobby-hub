// Cmd+F on every screen. The code editor, terminals and Writing open their own
// find; everywhere else the shared find bar searches the page's text. Keys
// pressed in the docs web view go to that page, which keeps its own find.
import { h } from "./ui/dom";
import { createFindBar, domTextBackend, type FindBar } from "./ui/findBar";
/** Views that handle Cmd+F (and Cmd+G) themselves. */
const OWN_FIND = ".monaco-editor, .xterm, .writing-layout";
interface OpenFind {
  bar: FindBar;
  scope: HTMLElement;
  dock: HTMLElement;
}
/** In the workbench's bottom panel, outside a terminal (the Check tab, the tab strip). */
function inBottomPanel(el: Element): boolean {
  return !!el.closest(".workbench .panel") && !el.closest(".panel-body:not(.panel-fixed)");
}
const shown = (el: HTMLElement | null): el is HTMLElement => !!el && !el.closest("[hidden]");
/**
 * What Cmd+F searches. In the workbench: the Check tab when the bottom panel
 * was used last, else the Lesson column; never the whole workbench, which holds
 * the editor and the terminals. Elsewhere: the page.
 */
export function findScope(panelLast: boolean): HTMLElement | null {
  const main = document.querySelector<HTMLElement>("main.content");
  if (!main) return null;
  if (!main.querySelector(".workbench")) return main;
  const check = main.querySelector<HTMLElement>(".workbench .panel-fixed");
  if (panelLast && shown(check)) return check;
  const lesson = main.querySelector<HTMLElement>(".workbench .lesson");
  return shown(lesson) ? lesson : null;
}
/** Starts the app-wide Cmd+F, Cmd+G and Cmd+Shift+G; returns a stop function. */
export function startFindAnywhere(): () => void {
  let open: OpenFind | null = null;
  // Whether the last pointer-down or focus was in the bottom panel outside a terminal.
  let panelLast = false;
  const close = () => open?.bar.close();
  const track = (ev: Event) => {
    const t = ev.target;
    if (!(t instanceof Element) || open?.dock.contains(t)) return;
    panelLast = inBottomPanel(t);
  };
  const onKey = (ev: KeyboardEvent) => {
    if (!ev.metaKey || ev.altKey || ev.ctrlKey || ev.defaultPrevented) return;
    const key = ev.key.toLowerCase();
    if (key !== "f" && key !== "g") return;
    const t = ev.target instanceof Element ? ev.target : null;
    if (t?.closest(OWN_FIND)) return;
    if (open && !open.bar.el.isConnected) close();
    const inOwnBar = !!t && !!open?.dock.contains(t);
    // Another find bar (a terminal's) handles its own keys.
    if (!inOwnBar && t?.closest(".find-bar")) return;
    if (key === "g") {
      if (!open) return;
      ev.preventDefault();
      if (ev.shiftKey) open.bar.prev();
      else open.bar.next();
      return;
    }
    if (ev.shiftKey) return;
    if (open && inOwnBar) {
      ev.preventDefault();
      return open.bar.focus();
    }
    const scope = findScope(panelLast);
    if (!scope) return;
    ev.preventDefault();
    if (open?.scope === scope) return open.bar.focus();
    const returnTo = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    close();
    const dock = h("div", { class: "find-dock" });
    scope.prepend(dock);
    const bar = createFindBar(dock, domTextBackend(scope, { keep: dock, returnTo }), () => {
      dock.remove();
      if (open?.bar === bar) open = null;
    });
    open = { bar, scope, dock };
  };
  window.addEventListener("pointerdown", track, true);
  window.addEventListener("focusin", track, true);
  window.addEventListener("keydown", onKey);
  window.addEventListener("hashchange", close);
  return () => {
    close();
    window.removeEventListener("pointerdown", track, true);
    window.removeEventListener("focusin", track, true);
    window.removeEventListener("keydown", onKey);
    window.removeEventListener("hashchange", close);
  };
}
