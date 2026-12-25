import { api, motivationOf } from "./api";
import { setExtraBrowserHosts } from "./browserHosts";
import { pointsFooter } from "./components/pointsFooter";
import { start as startEditCommands } from "./editCommands";
import { startFindAnywhere } from "./findAnywhere";
import { updateNotice } from "./components/updateNotice";
import { journal, normaliseJournal } from "./journal";
import { learning, loadContentIndex } from "./learning";
import { startBadge } from "./motivation/badge";
import { now } from "./motivation/clock";
import { scheduleAtQuit, startEvening } from "./motivation/evening";
import { shouldAskToPause, showPauseSheet, type PauseCtx, type PauseSheet } from "./motivation/pauseSheet";
import { startSessionClock } from "./motivation/session";
import { failureText, savePending } from "./pendingSaves";
import { href, onRouteChange, parseRoute, type Route, type RouteName } from "./router";
import { clear, errorText, h } from "./ui/dom";
import { armSound } from "./ui/sound";
import { renderCoding } from "./views/coding";
import { renderCourse } from "./views/course";
import { renderHome } from "./views/home";
import { renderHomelab } from "./views/homelab";
import { renderMonth } from "./views/month";
import { renderProgress } from "./views/progress";
import { renderPuzzles } from "./views/puzzles";
import { renderReading } from "./views/reading";
import { renderSection } from "./views/section";
import { renderSettings } from "./views/settings";
import { renderUnderstand } from "./views/understand";
import { renderWelcome } from "./views/welcome";
import { renderWriting } from "./views/writing";
import { disposeWorkbench, setWorkbenchOverlay } from "./workbench/lifecycle";

const NAV: { route: RouteName; label: string }[] = [
  { route: "home", label: "Home" },
  { route: "progress", label: "Progress" },
  { route: "coding", label: "Coding" },
  { route: "puzzles", label: "Puzzles" },
  { route: "homelab", label: "Homelab" },
  { route: "nand2tetris", label: "Nand2Tetris" },
  { route: "geolocation", label: "Geolocation" },
  { route: "repair", label: "Electronics repair" },
  { route: "opensource", label: "Open source" },
  { route: "understand", label: "Understand my code" },
  { route: "writing", label: "Writing" },
  { route: "reading", label: "Reading" },
];

export async function renderRoute(main: HTMLElement, route: Route): Promise<void> {
  switch (route.name) {
    case "progress":
      return route.param ? renderMonth(main, route.param) : renderProgress(main);
    case "coding":
    case "puzzles":
    case "homelab":
    case "nand2tetris":
    case "geolocation":
    case "repair":
    case "opensource":
      // #/coding/the-rust-book: a course page in its section.
      if (route.param) return renderCourse(main, route.name, route.param);
      if (route.name === "coding") return renderCoding(main);
      if (route.name === "puzzles") return renderPuzzles(main);
      if (route.name === "homelab") return renderHomelab(main);
      return renderSection(main, route.name);
    case "understand":
      return renderUnderstand(main);
    case "writing":
      return renderWriting(main);
    case "reading":
      return renderReading(main);
    case "settings":
      return renderSettings(main);
    case "welcome":
      return renderWelcome(main);
    case "workbench": {
      // The editor and terminal load only when a workbench opens.
      const { renderWorkbench } = await import("./workbench");
      return renderWorkbench(main, route.param ?? "");
    }
    default:
      return renderHome(main);
  }
}

/**
 * What the pause sheet needs, read fresh after saving; null when the sheet
 * is not to be shown. A journal that cannot be read throws, and the app
 * quits at once.
 */
async function pauseContext(): Promise<PauseCtx | null> {
  const j = journal.set(normaliseJournal(await api.journalGet()));
  const [catalog, view, settings, index] = await Promise.all([api.getCatalog(), api.getProgress(), api.getSettings().catch(() => null), loadContentIndex(), learning.load()]);
  const ctx: PauseCtx = { motivation: motivationOf(settings), saved: true, journal: j, catalog, view, learning: learning.get(), index, now: now() };
  return shouldAskToPause(ctx) ? ctx : null;
}
/**
 * Cmd+Q and the close button: save everything, then quit. When a save
 * failed, ask first; in a working session, offer "Pause this session?"
 * (a second request while it shows quits). The evening plan is scheduled
 * before every quit, so the badge and prompts survive it. Rust quits anyway
 * if nothing answers in 5 s.
 */
export function startQuitHandler(app: HTMLElement): void {
  let notice: HTMLElement | null = null;
  let sheet: PauseSheet | null = null;
  const close = () => {
    notice?.remove();
    notice = null;
  };
  const quit = async () => {
    await scheduleAtQuit();
    await api.quitReady().catch(() => {});
  };
  const onQuit = async () => {
    if (sheet) return void sheet.pauseAndQuit();
    close();
    const failed = await savePending();
    if (failed.length === 0) {
      const ctx = await pauseContext().catch(() => null);
      if (!ctx) return quit();
      await api.quitCancel().catch(() => {});
      // The docs web view draws over the page, so it hides while the sheet shows.
      setWorkbenchOverlay(true);
      sheet = showPauseSheet(app, ctx, () => {
        sheet = null;
      });
      return;
    }
    await api.quitCancel().catch(() => {});
    notice = h(
      "div",
      { class: "quit-notice", role: "alertdialog", "aria-label": "Unsaved files" },
      h("p", { class: "quit-notice-text" }, failureText(failed)),
      h(
        "div",
        { class: "quit-notice-actions" },
        h("button", { class: "btn btn-quiet quit-anyway", onclick: () => void quit() }, "Quit without saving"),
        h("button", { class: "btn btn-primary quit-cancel", onclick: close }, "Cancel"),
      ),
    );
    app.append(notice);
  };
  void api.onQuitRequested(() => void onQuit()).catch(() => {});
}
let stopClock: (() => void) | null = null;
let stopOutside: (() => void) | null = null;
let stopFind: (() => void) | null = null;
export async function start(app: HTMLElement): Promise<void> {
  startEditCommands();
  startQuitHandler(app);
  stopFind?.();
  stopFind = startFindAnywhere();
  armSound();
  stopClock?.();
  stopClock = startSessionClock();
  stopOutside?.();
  const stopBadge = startBadge();
  const stopEvening = startEvening();
  stopOutside = () => {
    stopBadge();
    stopEvening();
  };
  const [catalog, view, settings] = await Promise.all([
    api.getCatalog().catch(() => null),
    api.getProgress().catch(() => null),
    api.getSettings().catch(() => null),
  ]);
  if (settings) setExtraBrowserHosts(settings.local.browser_only_hosts);
  // First run: the setup screen, once.
  // replaceState fires no hashchange, so the route renders once.
  if (settings && !settings.onboarded && parseRoute(window.location.hash).name !== "welcome") window.history.replaceState(null, "", href("welcome"));
  const main = h("main", { class: "content" });
  const links = NAV.map((n) => h("a", { href: href(n.route), "data-route": n.route }, n.label));
  links.push(h("a", { href: href("settings"), "data-route": "settings", class: "nav-settings" }, "Settings"));
  app.append(
    h(
      "aside",
      { class: "sidebar" },
      h("div", { class: "brand" }, "Hobby Hub"),
      h("nav", { "aria-label": "Sections" }, links),
      pointsFooter(catalog, view),
      updateNotice(),
    ),
    main,
  );
  onRouteChange((route) => {
    for (const l of links) l.classList.toggle("active", l.dataset.route === route.name);
    document.body.classList.toggle("workbench-open", route.name === "workbench");
    // Leaving the workbench kills its terminal.
    disposeWorkbench();
    renderRoute(main, route).catch((e) => {
      clear(main);
      main.append(h("h1", {}, "Error"), h("p", {}, errorText(e)));
    });
  });
}

const app = document.getElementById("app");

if (app) void start(app);
