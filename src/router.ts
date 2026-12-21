export type RouteName =
  | "home"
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

export function parseRoute(hash: string): Route {
  const parts = hash.replace(/^#\/?/, "").split("/").filter(Boolean);
  const [first, second] = parts;
  if (first === "workbench" && second) return { name: "workbench", param: decodeURIComponent(second) };
  const simple = SIMPLE.find((r) => r === first);
  return { name: simple ?? "home" };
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
