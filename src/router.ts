export type RouteName =
  | "home"
  | "progress"
  | "coding"
  | "puzzles"
  | "homelab"
  | "nand2tetris"
  | "geolocation"
  | "repair"
  | "opensource"
  | "understand"
  | "writing"
  | "reading"
  | "settings"
  | "welcome"
  | "workbench";

export interface Route {
  name: RouteName;
  param?: string;
}

const SIMPLE: RouteName[] = [
  "home",
  "progress",
  "coding",
  "puzzles",
  "homelab",
  "nand2tetris",
  "geolocation",
  "repair",
  "opensource",
  "understand",
  "writing",
  "reading",
  "settings",
  "welcome",
];

/** The section pages; a second segment is a course id (#/coding/the-rust-book). */
export const SECTION_ROUTES: RouteName[] = ["coding", "puzzles", "homelab", "nand2tetris", "geolocation", "repair", "opensource"];
export function parseRoute(hash: string): Route {
  const parts = hash.replace(/^#\/?/, "").split("/").filter(Boolean);
  const [first, second] = parts;
  if (first === "workbench" && second) return { name: "workbench", param: decodeURIComponent(second) };
  // A month summary: #/progress/2026-11; anything else is the Progress page.
  if (first === "progress" && second && isMonthKey(second)) return { name: "progress", param: second };
  const section = SECTION_ROUTES.find((r) => r === first);
  if (section && second) {
    try {
      return { name: section, param: decodeURIComponent(second) };
    } catch {
      return { name: section };
    }
  }
  const simple = SIMPLE.find((r) => r === first);
  return { name: simple ?? "home" };
}

/** "yyyy-mm" with a month from 01 to 12. */
export function isMonthKey(key: string): boolean {
  const m = /^(\d{4})-(\d{2})$/.exec(key);
  return !!m && Number(m[2]) >= 1 && Number(m[2]) <= 12;
}

export function href(name: RouteName, param?: string): string {
  return param ? `#/${name}/${encodeURIComponent(param)}` : `#/${name}`;
}

export function navigate(name: RouteName, param?: string): void {
  window.location.hash = href(name, param);
}

export function onRouteChange(render: (route: Route) => void): void {
  window.addEventListener("hashchange", () => render(parseRoute(window.location.hash)));
  render(parseRoute(window.location.hash));
}
