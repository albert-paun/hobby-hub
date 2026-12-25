/// <reference types="node" />
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { Catalog, Learning, ProgressView } from "../api";
import { inSentence, isNear, milestoneText, nextMilestone, opensOnFinish, setLine, setOf, setText, trackProgress } from "../motivation/milestone";
import type { UnitsCtx } from "../motivation/skills";
import { newlyUnlocked } from "../workbench/lesson";
import { afterChapter3, courseCatalog, courseProgressView, journalOf, midCourse, progressView, skillCatalog } from "./fixtures";

// vitest runs from the project root.
const ROOT = process.cwd();
const read = (path: string) => JSON.parse(readFileSync(join(ROOT, path), "utf8"));
const learningOf = (done: Record<string, number[]>): Learning => ({
  version: 1,
  pages: {},
  activities: Object.fromEntries(Object.entries(done).map(([id, d]) => [id, { current_step: 0, done_steps: d, visited_steps: [], last_url: null, updated: 1 }])),
});
const ctx = (done: Record<string, number[]>, completed: string[] = [], floor: Record<string, number> = {}): UnitsCtx => ({
  learning: learningOf(done),
  view: progressView({ completed }),
  journal: journalOf({ skill_floor: floor }),
});
const activity = (id: string) => skillCatalog.activities.find((a) => a.id === id)!;

describe("what finishing opens", () => {
  // Written by `cargo test -- progress::` from Rust's is_unlocked (audit finding 39).
  const fixture: { completed: string[]; points: number; unlocked: string[]; opens: Record<string, string[]> }[] = read("src/__tests__/fixtures/unlocks.json");
  const catalog: Catalog = read("src-tauri/catalog/activities.json");
  it("matches Rust's unlock rule for every unfinished activity of the shipped catalog", () => {
    expect(fixture.map((s) => s.completed)).toEqual([[], ["rust-book"], ["rust-book", "rust-guessing-game"], ["n2t-01-logic"]]);
    for (const state of fixture) {
      const view: ProgressView = { progress: { ...progressView().progress, completed: state.completed }, points: state.points, unlocked: state.unlocked };
      const unfinished = catalog.activities.filter((a) => !state.completed.includes(a.id));
      expect(Object.keys(state.opens).sort()).toEqual(unfinished.map((a) => a.id).sort());
      for (const a of unfinished) {
        const got = opensOnFinish(a, catalog, view).map((b) => b.id);
        expect([...got].sort(), `${state.completed.join("+")} then ${a.id}`).toEqual([...state.opens[a.id]].sort());
        // The completion card's diff of the two views agrees.
        const after: ProgressView = { ...view, unlocked: [...view.unlocked, ...state.opens[a.id]] };
        expect(newlyUnlocked(view, after, catalog).map((b) => b.id).sort()).toEqual([...got].sort());
      }
    }
  });
  it("names the activity that comes after this one first", () => {
    const [empty] = fixture;
    const view: ProgressView = { progress: { ...progressView().progress, completed: [] }, points: 0, unlocked: empty.unlocked };
    const n2t = catalog.activities.find((a) => a.id === "n2t-01-logic")!;
    expect(opensOnFinish(n2t, catalog, view)[0].id).toBe("n2t-02-arithmetic");
    // Finishing the guessing game (chapter 2) opens chapter 3; its 20 points open nothing else.
    expect(opensOnFinish(catalog.activities.find((a) => a.id === "rust-guessing-game")!, catalog, view).map((a) => a.id)).toEqual(["rust-book-ch3"]);
  });
  it("opens by points and by the activity before, in the fixture catalog too", () => {
    const view = progressView({ completed: [] }, 0);
    expect(opensOnFinish(activity("repair-01-safety"), skillCatalog, view).map((a) => a.id)).toEqual(["repair-02-find"]);
    // 30 points from the Rust Book reach WireGuard's 40 only with 10 more.
    expect(opensOnFinish(activity("rust-book"), skillCatalog, progressView({ completed: [] }, 10)).map((a) => a.id)).toEqual(["wireguard-by-hand"]);
    expect(opensOnFinish(activity("bandit"), skillCatalog, view)).toEqual([]);
  });
});

describe("the nearest milestone", () => {
  it("is finishing the activity, with ties going to it", () => {
    // 3 steps left; Rust has 2 units, 3 to level 2.
    const m = nextMilestone(activity("rust-book"), skillCatalog, ctx({ "rust-book": [1, 2] }))!;
    expect([m.kind, m.steps]).toEqual(["finish", 3]);
    expect(milestoneText(m)).toBe("3 steps to finish The Rust Book, chapters 1-3");
    expect(milestoneText(m, { inCard: true })).toBe("3 steps to finish");
    expect(milestoneText(m, { opens: activity("wireguard-by-hand") })).toBe("3 steps to finish The Rust Book, chapters 1-3, then Set up WireGuard yourself opens");
    // A leading article is lowercased in running text; a name keeps its capital.
    const chat = { ...activity("wireguard-by-hand"), title: "A chat room on your laptop" };
    expect(milestoneText(m, { opens: chat })).toBe("3 steps to finish The Rust Book, chapters 1-3, then a chat room on your laptop opens");
    expect(milestoneText({ ...m, activity: { ...m.activity, title: "A guessing game in Rust" } })).toBe("3 steps to finish a guessing game in Rust");
    expect([inSentence("An assembler"), inSentence("The Rust Book"), inSentence("The nth number"), inSentence("Advent of Code")]).toEqual(["an assembler", "The Rust Book", "the nth number", "Advent of Code"]);
  });
  it("is a skill's next level when that is closer", () => {
    // Advent of Code: 3 steps left. Puzzles has 3 units (bandit finished), 1 to level 2.
    const m = nextMilestone(activity("aoc-archive"), skillCatalog, ctx({}, ["bandit"]))!;
    expect([m.kind, m.steps, m.level]).toEqual(["skill", 1, 2]);
    expect(milestoneText(m)).toBe("1 step to Puzzles level 2");
    expect(milestoneText(m, { inCard: true })).toBe("1 step to Puzzles level 2");
  });
  it('is "Last one in" a track when the rest of it is finished', () => {
    const m = nextMilestone(activity("repair-02-find"), skillCatalog, ctx({ "repair-02-find": [1] }, ["repair-01-safety"]))!;
    expect([m.kind, m.steps]).toEqual(["set", 2]);
    expect(milestoneText(m)).toBe("Last one in Start here");
    expect(milestoneText(m, { opens: activity("wireguard-by-hand") })).toBe("Last one in Start here, then Set up WireGuard yourself opens");
    // A track of one is just finishing it.
    expect(nextMilestone(activity("rust-book"), skillCatalog, ctx({}))!.kind).not.toBe("set");
  });
  it("always exists for an unfinished activity, and is shown on Tonight only when 3 steps or fewer away", () => {
    const far = nextMilestone(activity("rust-book"), skillCatalog, ctx({}, [], { rust: 3 }))!;
    expect(far.steps).toBe(5);
    expect(isNear(far)).toBe(false);
    expect(isNear({ ...far, steps: 3 })).toBe(true);
    expect(nextMilestone(activity("rust-book"), skillCatalog, ctx({}, ["rust-book"]))).toBeNull();
  });
});

describe("set completion", () => {
  it("counts finished of total per track", () => {
    const sets = trackProgress(skillCatalog, progressView({ completed: ["repair-01-safety"] }));
    const start = sets.get("repair/Start here")!;
    expect([start.finished, start.total]).toEqual([1, 2]);
    expect(setText(start)).toBe("1 of 2 finished");
    expect(setText({ ...start, finished: 2 })).toBe("all 2 finished");
    expect(setText(sets.get("coding/Rust")!)).toBe("0 of 1 finished");
  });
});
describe("sets with courses", () => {
  const part = (id: string) => courseCatalog.activities.find((a) => a.id === id)!;
  it("a part's set is its course, a single on a course-free track its track, a single next to a course none", () => {
    const view = midCourse();
    const book = setOf(part("ch3"), courseCatalog, view)!;
    expect(book).toEqual({ kind: "course", label: "The Rust Book", finished: 2, total: 5, unit: "chapter" });
    expect(setLine(book)).toBe("The Rust Book: 2 of 5 chapters finished");
    expect(setLine({ ...book, finished: 5 })).toBe("The Rust Book: all 5 chapters finished");
    const ai = setOf(part("ai-1"), courseCatalog, view)!;
    expect([ai.kind, ai.finished, ai.total]).toEqual(["track", 0, 2]);
    expect(setLine(ai)).toBe("AI from scratch: 0 of 2 finished");
    expect(setOf(part("node-web-server"), courseCatalog, view)).toBeNull();
  });
  it("trackProgress has no entry for a track that holds a course", () => {
    const sets = trackProgress(courseCatalog, midCourse());
    expect(sets.has("coding/Rust")).toBe(false);
    expect(sets.has("coding/JavaScript")).toBe(false);
    expect(sets.get("coding/Networking")?.total).toBe(3);
  });
  it('finishing the last part reads "Last one in The Rust Book"; a single next to a course never gets it', () => {
    const view = courseProgressView({ completed: ["ch1", "ch2", "ch3", "ch4"] });
    const c: UnitsCtx = { learning: learningOf({}), view, journal: journalOf() };
    const m = nextMilestone(part("ch5"), courseCatalog, c)!;
    expect([m.kind, m.set]).toEqual(["set", "The Rust Book"]);
    expect(milestoneText(m)).toBe("Last one in The Rust Book");
    const js = { ...c, view: courseProgressView({ completed: ["js1", "js2"] }) };
    expect(nextMilestone(part("node-web-server"), courseCatalog, js)!.kind).toBe("finish");
  });
  it("opensOnFinish puts the next chapter first when a chapter finishes", () => {
    const view = midCourse();
    // 20 more points also open Rustlings (40), which comes later in the list.
    expect(opensOnFinish(part("ch3"), courseCatalog, view).map((a) => a.id)).toEqual(["ch4", "rl1"]);
    expect(afterChapter3().unlocked).toContain("ch4");
  });
});
