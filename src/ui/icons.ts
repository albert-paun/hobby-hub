// Inline SVG icons. Path data adapted from Lucide (https://lucide.dev):
// ISC licence, Copyright (c) 2026 Lucide Icons and Contributors; the icons
// Lucide took from Feather are MIT, Copyright (c) 2013-present Cole Bemis.
// The full licence text and permission notices are in LICENSE-lucide.txt.
const SVG_NS = "http://www.w3.org/2000/svg";

type Shape = [tag: string, attrs: Record<string, string>];

function icon(shapes: Shape[], size: number): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, "svg");
  const attrs: Record<string, string> = {
    width: String(size),
    height: String(size),
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    "stroke-width": "2",
    "stroke-linecap": "round",
    "stroke-linejoin": "round",
    "aria-hidden": "true",
    focusable: "false",
    class: "icon",
  };
  for (const [k, v] of Object.entries(attrs)) svg.setAttribute(k, v);
  for (const [tag, shapeAttrs] of shapes) {
    const el = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(shapeAttrs)) el.setAttribute(k, v);
    svg.append(el);
  }
  return svg;
}
const path = (d: string): Shape => ["path", { d }];

export const chevronRight = (size = 16) => icon([path("m9 18 6-6-6-6")], size);
export const chevronLeft = (size = 16) => icon([path("m15 18-6-6 6-6")], size);
export const chevronDown = (size = 16) => icon([path("m6 9 6 6 6-6")], size);
export const chevronUp = (size = 16) => icon([path("m18 15-6-6-6 6")], size);
export const file = (size = 16) =>
  icon([path("M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"), path("M14 2v4a2 2 0 0 0 2 2h4")], size);

export const folder = (size = 16) =>
  icon(
    [path("M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z")],
    size,
  );

export const check = (size = 16) => icon([path("M20 6 9 17l-5-5")], size);
export const lock = (size = 16) =>
  icon([["rect", { width: "18", height: "11", x: "3", y: "11", rx: "2", ry: "2" }], path("M7 11V7a5 5 0 0 1 10 0v4")], size);

export const play = (size = 16) => icon([["polygon", { points: "6 3 20 12 6 21 6 3" }]], size);
export const plus = (size = 16) => icon([path("M5 12h14"), path("M12 5v14")], size);
export const x = (size = 16) => icon([path("M18 6 6 18"), path("m6 6 12 12")], size);
export const terminal = (size = 16) =>
  icon([["polyline", { points: "4 17 10 11 4 5" }], ["line", { x1: "12", x2: "20", y1: "19", y2: "19" }]], size);

export const list = (size = 16) =>
  icon([path("M3 12h.01"), path("M3 18h.01"), path("M3 6h.01"), path("M8 12h13"), path("M8 18h13"), path("M8 6h13")], size);

export const gitPullRequest = (size = 16) =>
  icon(
    [
      ["circle", { cx: "18", cy: "18", r: "3" }],
      ["circle", { cx: "6", cy: "6", r: "3" }],
      path("M13 6h3a2 2 0 0 1 2 2v7"),
      ["line", { x1: "6", x2: "6", y1: "9", y2: "21" }],
    ],
    size,
  );
export const arrowLeft = (size = 16) => icon([path("m12 19-7-7 7-7"), path("M19 12H5")], size);
export const copy = (size = 16) =>
  icon(
    [["rect", { width: "14", height: "14", x: "8", y: "8", rx: "2", ry: "2" }], path("M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2")],
    size,
  );

export const stop = (size = 16) => icon([["rect", { width: "14", height: "14", x: "5", y: "5", rx: "2" }]], size);

/** Hollow circle: a step that has not started yet. */
export const circle = (size = 16) => icon([["circle", { cx: "12", cy: "12", r: "9" }]], size);
/** Open book: the Lesson. */
export const book = (size = 16) =>
  icon(
    [
      path("M12 7v14"),
      path("M3 18a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h5a4 4 0 0 1 4 4 4 4 0 0 1 4-4h5a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1h-6a3 3 0 0 0-3 3 3 3 0 0 0-3-3z"),
    ],
    size,
  );
export const externalLink = (size = 16) =>
  icon([path("M15 3h6v6"), path("M10 14 21 3"), path("M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6")], size);
export const rotateCw = (size = 16) =>
  icon([path("M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8"), path("M21 3v5h-5")], size);
export const ellipsis = (size = 16) =>
  icon(
    [
      ["circle", { cx: "12", cy: "12", r: "1" }],
      ["circle", { cx: "19", cy: "12", r: "1" }],
      ["circle", { cx: "5", cy: "12", r: "1" }],
    ],
    size,
  );
