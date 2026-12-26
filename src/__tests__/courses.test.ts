import { describe, expect, it } from "vitest";
import type { Activity, Catalog, CourseDef, Learning, ProgressView, SetupStep } from "../api";
import {
  EVENINGS,
  canQuietSetup,
  courseEvenings,
  courseOf,
  courseView,
  entries,
  entryMatches,
  entryStatus,
  partLabel,
  partOf,
  partShort,
  partsOf,
  pathFor,
  pathOf,
  type Entry,
} from "../courses";
import { courseCatalog, catalog as fixtureCatalog, pathCatalog } from "./fixtures";

const part = (id: string, short: string, more: Partial<Activity> = {}): Activity => ({
  id,
  section: "coding",
  track: "Rust",
  title: `The Rust Book, chapter ${id.slice(2)}: ${short}`,
  short_title: short,
  blurb: `Chapter ${id.slice(2)}.`,
  links: [],
  points: 20,
  unlock_points: 0,
  folder: "rust-book",
  template: "rust-hello",
  setup: [{ kind: "require_tool", tool: "cargo", check: ["cargo", "--version"] }, { kind: "scaffold" }],
  level: "beginner",
  time: "1 evening",
  run_command: "cargo run",
  open_file: "src/main.rs",
  steps: [
    { text: "Read.", command: null, new_terminal: false },
    { text: "Type.", command: null, new_terminal: false },
    { text: "Finished: done.", command: null, new_terminal: false },
  ],
  ...more,
});
const single = (id: string, title: string, more: Partial<Activity> = {}): Activity => ({
  ...part(id, ""),
  title,
  short_title: null,
  blurb: `${title}, on its own.`,
  folder: null,
  ...more,
});
const book: CourseDef = {
  id: "the-rust-book",
  section: "coding",
  track: "Rust",
  title: "The Rust Book",
  blurb: "The official Rust book, chapter by chapter.",
  part_name: "chapter",
  number_from: 1,
  parts: ["ch1", "ch2", "ch3", "ch4", "ch5"],
};
const n2t: CourseDef = {
  id: "part-2",
  section: "nand2tetris",
  track: "Projects",
  title: "Part II: Software",
  title_in_parts: "Nand2Tetris",
  blurb: "Write the software.",
  part_name: "project",
  number_from: 6,
  parts: ["p6", "p7"],
};
const run: SetupStep = { kind: "run", label: "Make the project", argv: ["cargo", "new", "minigrep"] };
const catalog: Catalog = {
  sections: [],
  courses: [book, n2t],
  activities: [
    single("intro", "Getting set up"),
    part("ch1", "Getting Started", { after: "intro" }),
    part("ch2", "Programming a Guessing Game", { after: "ch1", folder: "rust-guessing-game" }),
    part("ch3", "Common Programming Concepts", { after: "ch2" }),
    part("ch4", "Understanding Ownership", { after: "ch3" }),
    part("ch5", "Using Structs to Structure Related Data", { after: "ch4", setup: [{ kind: "scaffold" }, run] }),
    single("rustlings", "Rustlings exercises", { unlock_points: 40 }),
    single("cafe", "Café crème with Rust", { track: "Other" }),
    { ...part("p6", "An assembler in Python", { section: "nand2tetris", track: "Projects", folder: "nand2tetris" }), title: "Nand2Tetris, project 6: An assembler in Python" },
    { ...part("p7", "VM translator, part 1", { section: "nand2tetris", track: "Projects", folder: "nand2tetris", after: "p6" }), title: "Nand2Tetris, project 7: VM translator, part 1" },
  ],
};
const get = (id: string) => catalog.activities.find((a) => a.id === id)!;
const view = (completed: string[], unlocked: string[], setup: string[] = [], points = 0): ProgressView => ({
  progress: {
    version: 1,
    completed,
    setup_done: Object.fromEntries(setup.map((id) => [id, `/home/me/HobbyHub/activities/${id}`])),
    finished_books: [],
    finished_writing: [],
    added_books: [],
    current_graded: null,
  },
  points,
  unlocked,
});
const learning = (updated: Record<string, number> = {}): Learning => ({
  version: 1,
  pages: {},
  activities: Object.fromEntries(
    Object.entries(updated).map(([id, at]) => [id, { current_step: 2, done_steps: [1], visited_steps: [1], last_url: null, updated: at }]),
  ),
});
const ids = (list: (Activity | null)[]) => list.map((a) => a?.id ?? null);

describe("courseView", () => {
  it("is locked while part 1 waits for an activity outside the course", () => {
    const v = courseView(book, catalog, view([], ["intro"]), learning());
    expect(v.state).toBe("locked");
    expect(ids([v.current, v.next])).toEqual(["ch1", "ch2"]);
    expect([v.finished, v.started, v.updated]).toEqual([0, false, 0]);
  });
  it("is locked by points the same way", () => {
    const points: Catalog = { ...catalog, activities: catalog.activities.map((a) => (a.id === "ch1" ? { ...a, after: null, unlock_points: 40 } : a)) };
    expect(courseView(book, points, view([], ["intro"], [], 30), learning()).state).toBe("locked");
  });
  it("is not started once part 1 is open and untouched", () => {
    const v = courseView(book, catalog, view(["intro"], ["intro", "ch1"]), learning());
    expect(v.state).toBe("not-started");
    expect(v.current?.id).toBe("ch1");
  });
  it("is in progress with the current part set up or not", () => {
    const setUp = courseView(book, catalog, view(["intro", "ch1", "ch2"], ["ch1", "ch2", "ch3"], ["ch1", "ch2", "ch3"]), learning({ ch3: 7, ch1: 3 }));
    expect([setUp.state, setUp.finished, setUp.updated]).toEqual(["in-progress", 2, 7]);
    expect(ids([setUp.current, setUp.next])).toEqual(["ch3", "ch4"]);
    const notSetUp = courseView(book, catalog, view(["intro", "ch1", "ch2", "ch3"], ["ch4"], ["ch1", "ch2", "ch3"]), learning());
    expect([notSetUp.state, notSetUp.finished]).toEqual(["in-progress", 3]);
    expect(ids([notSetUp.current, notSetUp.next])).toEqual(["ch4", "ch5"]);
  });
  it("starts again at a part whose done mark was removed, and is still in progress when part 1 is locked", () => {
    // ch2's mark removed while ch3 and ch4 stay finished; intro's too, so part 1 is locked.
    const v = courseView(book, catalog, view(["ch1", "ch3", "ch4"], ["ch2"], ["ch1", "ch3"]), learning());
    expect(v.state).toBe("in-progress");
    expect(ids([v.current, v.next])).toEqual(["ch2", "ch5"]);
    expect(v.finished).toBe(3);
  });
  it("is finished when every part is", () => {
    const v = courseView(book, catalog, view(["ch1", "ch2", "ch3", "ch4", "ch5"], []), learning());
    expect([v.state, v.finished, v.current, v.next]).toEqual(["finished", 5, null, null]);
  });
});

describe("entries and parts", () => {
  it("lists a course where its first part is, and singles in catalog order", () => {
    const list = entries(catalog, "coding").map((e) => (e.kind === "course" ? `course:${e.course.id}` : e.activity.id));
    expect(list).toEqual(["intro", "course:the-rust-book", "rustlings", "cafe"]);
    expect(entries(catalog, "nand2tetris").map((e) => e.kind)).toEqual(["course"]);
  });
  it("treats a catalog without courses as singles only", () => {
    expect(entries(fixtureCatalog, "coding").every((e) => e.kind === "single")).toBe(true);
    expect(courseOf(fixtureCatalog.activities[0], fixtureCatalog)).toBeNull();
    expect(partLabel(fixtureCatalog.activities[0], fixtureCatalog)).toBeNull();
  });
  it("numbers parts from number_from and names them", () => {
    expect(partLabel(get("ch4"), catalog)).toBe("Chapter 4: Understanding Ownership");
    expect(partShort(get("ch4"), catalog)).toBe("chapter 4");
    expect(partLabel(get("p7"), catalog)).toBe("Project 7: VM translator, part 1");
    expect(partShort(get("p6"), catalog)).toBe("project 6");
    expect(partOf(get("p7"), catalog)).toEqual({ course: n2t, index: 1, n: 7, total: 7 });
    expect(partOf(get("ch1"), catalog)).toMatchObject({ n: 1, total: 5 });
    expect(partOf(get("rustlings"), catalog)).toBeNull();
    expect(partsOf(book, catalog).map((a) => a.id)).toEqual(book.parts);
  });
  it("never reads Activity.course", () => {
    const tagged: Catalog = { ...catalog, activities: catalog.activities.map((a) => ({ ...a, course: "the-rust-book" })) };
    expect(courseOf(tagged.activities.find((a) => a.id === "cafe")!, tagged)).toBeNull();
  });
});

describe("entryMatches", () => {
  const [intro, rust, , cafe] = entries(catalog, "coding");
  it("matches every word of the query anywhere in the entry's own text", () => {
    expect(entryMatches(rust, "rust book")).toEqual({ match: true, part: null });
    expect(entryMatches(rust, "  OFFICIAL   rust ")).toEqual({ match: true, part: null });
    expect(entryMatches(intro, "getting set")).toEqual({ match: true, part: null });
    expect(entryMatches(intro, "getting ownership").match).toBe(false);
    expect(entryMatches(rust, "")).toEqual({ match: true, part: null });
  });
  it("ignores diacritics both ways", () => {
    expect(entryMatches(cafe, "cafe creme").match).toBe(true);
    const accented: Entry = { kind: "single", activity: single("plain", "Cafe on its own") };
    expect(entryMatches(accented, "café").match).toBe(true);
  });
  it("returns the first part a match came through", () => {
    expect(entryMatches(rust, "ownership")).toEqual({ match: true, part: get("ch4") });
    expect(entryMatches(rust, "rust structs")).toEqual({ match: true, part: get("ch5") });
    expect(entryMatches(rust, "guessing ownership")).toEqual({ match: true, part: get("ch2") });
    expect(entryMatches(rust, "ownership quantum").match).toBe(false);
  });
  it("finds a part by what it builds, and names a part that matches when the course's own text does too", () => {
    const withBuilds: Entry = {
      kind: "course",
      course: book,
      parts: [get("ch1"), { ...get("ch2"), built: { title: "minigrep", summary: "A small grep that searches a file." } }, { ...get("ch3"), built: { title: "Web server", summary: "A web server with a thread pool." } }],
    };
    expect(entryMatches(withBuilds, "minigrep").part?.id).toBe("ch2");
    expect(entryMatches(withBuilds, "grep file").part?.id).toBe("ch2");
    // "rust" is in the course's blurb, "thread pool" only in chapter 3's build.
    expect(entryMatches(withBuilds, "rust thread pool").part?.id).toBe("ch3");
    // The course's text has every word: a part is named only when its own text has them too.
    expect(entryMatches({ ...withBuilds, course: { ...book, blurb: "The official Rust book, up to a web server." } }, "web server").part?.id).toBe("ch3");
    expect(entryMatches(withBuilds, "official rust")).toEqual({ match: true, part: null });
    const builds: Entry = { kind: "single", activity: single("dice", "Dice", { built: { title: "Dice roller", summary: "Rolls two dice." } }) };
    expect(entryMatches(builds, "roller").match).toBe(true);
  });
  it("reads only the first 80 characters of the query", () => {
    expect(entryMatches(rust, `${"rust ".repeat(16)}quantum`).match).toBe(true);
  });
});

describe("entryStatus", () => {
  const [intro, rust, rustlings] = entries(catalog, "coding");
  it("puts a course by its parts and a single by itself", () => {
    const l = learning({ rustlings: 4 });
    const v = view(["intro"], ["ch1", "rustlings"], [], 40);
    expect([entryStatus(intro, v, l), entryStatus(rust, v, l), entryStatus(rustlings, v, l)]).toEqual(["finished", "not-started", "in-progress"]);
    const later = view(["intro", "ch1"], ["ch2"], ["ch1"]);
    expect(entryStatus(rust, later, learning())).toBe("in-progress");
    expect(entryStatus(rust, view(book.parts, []), learning())).toBe("finished");
    expect(entryStatus(rustlings, view([], [], ["rustlings"]), learning())).toBe("in-progress");
  });
});

describe("canQuietSetup", () => {
  it("follows Rust's rules", () => {
    const v = view(["ch1", "ch2", "ch3", "ch4"], ["ch1", "ch2", "ch3", "ch4", "ch5", "p6"], ["ch1", "ch2", "ch3", "ch4"]);
    expect(canQuietSetup(get("ch4"), catalog, v)).toBe(true);
    // Part 1, a single, a different folder, a run step.
    expect(canQuietSetup(get("ch1"), catalog, v)).toBe(false);
    expect(canQuietSetup(get("rustlings"), catalog, v)).toBe(false);
    expect(canQuietSetup(get("ch3"), catalog, v)).toBe(false);
    expect(canQuietSetup(get("ch5"), catalog, v)).toBe(false);
    // The part before is not set up, or this part is locked.
    expect(canQuietSetup(get("ch4"), catalog, view([], ["ch4"], ["ch1"]))).toBe(false);
    expect(canQuietSetup(get("ch4"), catalog, view([], [], ["ch3"]))).toBe(false);
  });
});

describe("courseEvenings", () => {
  it("sums the parts' times and rounds to whole evenings", () => {
    const v = courseView(book, catalog, view([], []), learning());
    expect(courseEvenings(v)).toBe(5);
    const mixed = { ...v, parts: [{ ...v.parts[0], time: "1-2 evenings" }, { ...v.parts[1], time: "2-3 weekends" }] };
    expect(courseEvenings(mixed)).toBe(9);
    expect(courseEvenings({ ...v, parts: [{ ...v.parts[0], time: "a fortnight" }] })).toBeNull();
    expect(EVENINGS["a weekend or two"]).toBe(4.5);
  });
});
describe("pathFor and pathOf", () => {
  const course = (id: string) => pathCatalog.courses!.find((c) => c.id === id)!;
  const path = pathCatalog.paths![0];
  it("find the path of a section track", () => {
    expect(pathFor(pathCatalog, "coding", "Full-stack path")).toBe(path);
    expect(pathFor(pathCatalog, "coding", "Rust")).toBeNull();
    expect(pathFor(pathCatalog, "nand2tetris", "Full-stack path")).toBeNull();
  });
  it("number each course of the path from 1", () => {
    expect(pathOf(course("typescript"), pathCatalog)).toEqual({ path, n: 1, total: 3 });
    expect(pathOf(course("node-api"), pathCatalog)).toEqual({ path, n: 2, total: 3 });
    expect(pathOf(course("react-typescript"), pathCatalog)).toEqual({ path, n: 3, total: 3 });
    expect(pathOf(course("the-rust-book"), pathCatalog)).toBeNull();
  });
  it("are null for a catalog without paths", () => {
    expect(pathFor(courseCatalog, "coding", "Rust")).toBeNull();
    expect(pathOf(courseCatalog.courses![0], courseCatalog)).toBeNull();
  });
});
describe("the shipped catalog", () => {
  // The raw file, with its courses as written (no derived Activity.course).
  const shipped = async () => (await import("../../src-tauri/catalog/activities.json")).default as unknown as Catalog;
  it("gives every course part a time that EVENINGS knows", async () => {
    const catalog = await shipped();
    const unknown = (catalog.courses ?? []).flatMap((c) =>
      partsOf(c, catalog)
        .filter((a) => EVENINGS[a.time] === undefined)
        .map((a) => `${a.id}: ${a.time}`),
    );
    expect(unknown).toEqual([]);
    for (const c of catalog.courses ?? []) {
      expect(courseEvenings(courseView(c, catalog, view([], []), learning())), c.id).not.toBeNull();
    }
  });
  it("finds minigrep and the web server in the Rust Book", async () => {
    const catalog = await shipped();
    const rust = entries(catalog, "coding").find((e) => e.kind === "course" && e.course.id === "the-rust-book")!;
    expect(entryMatches(rust, "minigrep").part?.id).toBe("rust-book-ch12");
    expect(entryMatches(rust, "grep").part?.id).toBe("rust-book-ch12");
    expect(entryMatches(rust, "web server").part?.id).toBe("rust-book-ch21");
    expect(entries(catalog, "coding").filter((e) => entryMatches(e, "minigrep").match)).toEqual([rust]);
  });
  it("lists 23 entries on Coding and 20 on Open source", async () => {
    const catalog = await shipped();
    expect(entries(catalog, "coding")).toHaveLength(23);
    expect(entries(catalog, "opensource")).toHaveLength(20);
  });
});
