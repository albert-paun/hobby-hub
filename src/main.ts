import { api } from "./api";
import { setExtraBrowserHosts } from "./browserHosts";
import { pointsFooter } from "./components/pointsFooter";
import { updateNotice } from "./components/updateNotice";
import { href, onRouteChange, parseRoute, type Route, type RouteName } from "./router";
import { clear, errorText, h } from "./ui/dom";
import { renderCoding } from "./views/coding";
import { renderHome } from "./views/home";
import { renderHomelab } from "./views/homelab";
import { renderPuzzles } from "./views/puzzles";
import { renderReading } from "./views/reading";
import { renderSection } from "./views/section";
import { renderSettings } from "./views/settings";
import { renderUnderstand } from "./views/understand";
import { renderWelcome } from "./views/welcome";
import { renderWriting } from "./views/writing";
import { disposeWorkbench } from "./workbench/lifecycle";

const NAV: { route: RouteName; label: string }[] = [
  { route: "home", label: "Home" },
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
    case "coding":
      return renderCoding(main);
    case "puzzles":
      return renderPuzzles(main);
    case "homelab":
      return renderHomelab(main);
    case "nand2tetris":
    case "geolocation":
    case "repair":
    case "opensource":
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

export async function start(app: HTMLElement): Promise<void> {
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
