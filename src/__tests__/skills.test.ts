/// <reference types="node" />
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { Activity, Catalog, Learning, SkillDef } from "../api";
import {
  activityUnits,
  distanceText,
  levelAt,
  nextLevelCan,
  skillLevel,
  skillRows,
  skillUnits,
  skillsBefore,
  skillsNow,
  unitsBefore,
  type UnitsCtx,
} from "../motivation/skills";
import { journalOf, progressView, session, skillCatalog, skills } from "./fixtures";

const rustBook = skillCatalog.activities.find((a) => a.id === "rust-book")!;
const [rust, , writing] = skills;
const learningOf = (done: Record<string, number[]>): Learning => ({
  version: 1,
  pages: {},
  activities: Object.fromEntries(Object.entries(done).map(([id, d]) => [id, { current_step: 0, done_steps: d, visited_steps: [], last_url: null, updated: 1 }])),
});
const ctx = (more: { done?: Record<string, number[]>; completed?: string[]; writing?: string[]; extras?: Record<string, { revealed: number; done: boolean }>; floor?: Record<string, number> } = {}): UnitsCtx => ({
  learning: learningOf(more.done ?? {}),
  view: progressView({ completed: more.completed ?? [], finished_writing: more.writing ?? [] }),
  journal: journalOf({ extras: more.extras ?? {}, skill_floor: more.floor ?? {} }),
});
const bonusDone = { "rust-book/temps": { revealed: 1, done: true } };

describe("skill units", () => {
  it("counts done steps and done bonus extras", () => {
    expect(activityUnits(rustBook, ctx({ done: { "rust-book": [1, 2, 9] } }))).toBe(2);
    expect(activityUnits(rustBook, ctx({ done: { "rust-book": [1, 2] }, extras: bonusDone }))).toBe(3);
    // A revealed idea is not a unit; only a done bonus is.
    expect(activityUnits(rustBook, ctx({ extras: { "rust-book/fib": { revealed: 1, done: true } } }))).toBe(0);
  });
  it("counts a finished activity as all of its steps, however it was finished", () => {
    expect(activityUnits(rustBook, ctx({ completed: ["rust-book"] }))).toBe(5);
    expect(activityUnits(rustBook, ctx({ completed: ["rust-book"], extras: bonusDone }))).toBe(6);
  });
  it("goes back to the done steps when un-finished, while the level stays", () => {
    const finished = ctx({ completed: ["rust-book"] });
    expect(skillUnits(rust, skillCatalog, finished)).toBe(5);
    expect(levelAt(rust, 5)).toBe(2);
    const undone = ctx({ done: { "rust-book": [1, 2] }, floor: { rust: 2 } });
    expect(skillUnits(rust, skillCatalog, undone)).toBe(2);
    expect(levelAt(rust, 2)).toBe(1);
    expect(skillLevel(rust, 2, undone.journal)).toBe(2);
  });
  it("counts a finished writing piece as 3 units and its distance in pieces", () => {
    const two = ctx({ writing: ["a", "b"] });
    expect(skillUnits(writing, skillCatalog, two)).toBe(6);
    expect(distanceText(writing, 6, levelAt(writing, 6))).toBe("1 piece to level 2");
    expect(distanceText(writing, 3, levelAt(writing, 3))).toBe("2 pieces to level 2");
    expect(distanceText(rust, 4, 1)).toBe("1 step to level 2");
    expect(distanceText(rust, 0, 0)).toBe("2 steps to level 1");
    expect(distanceText(rust, 9, 3)).toBeNull();
  });
  it("names what the next level opens up, never a title", () => {
    expect(nextLevelCan(rust, 1)).toBe("Write programs with loops");
    expect(nextLevelCan(rust, 3)).toBeNull();
    const rows = skillRows(skillCatalog, ctx({ done: { "rust-book": [1, 2, 3] } }));
    expect(rows.map((r) => [r.skill.id, r.level, r.started, r.distance, r.can])).toEqual([
      ["rust", 1, true, "2 steps to level 2", "Write programs with loops"],
      ["puzzles", 0, false, "1 step to level 1", "Solve a first puzzle"],
      ["writing", 0, false, "1 piece to level 1", "Finish a short piece"],
    ]);
    expect(rows[0].fraction).toBeCloseTo(1 / 3);
  });
});

describe("units before a session (audit finding 25)", () => {
  it("a step-only session takes its steps back off", () => {
    const c = ctx({ done: { "rust-book": [1, 2, 3] } });
    const s = session({ steps: { "rust-book": 2 } });
    expect(unitsBefore(rustBook, s, c)).toBe(1);
    expect(skillsBefore(s, skillCatalog, c).rust).toBe(1);
    expect(skillsNow(skillCatalog, c).rust).toBe(3);
    // Level 0 then, level 1 now: reached this session.
    expect(levelAt(rust, 1)).toBe(0);
    expect(levelAt(rust, 3)).toBe(1);
  });
  it("a finish through Mark done with no step marks starts from the done steps", () => {
    const c = ctx({ done: { "rust-book": [1] }, completed: ["rust-book"] });
    const s = session({ finished: ["rust-book"] });
    expect(unitsBefore(rustBook, s, c)).toBe(1);
    expect(skillsBefore(s, skillCatalog, c).rust).toBe(1);
    expect(skillsNow(skillCatalog, c).rust).toBe(5);
  });
  it("a session spanning a relaunch is one Session, with its steps and bonus taken off", () => {
    // Two steps before quitting, one after reopening within 30 minutes, and a bonus.
    const c = ctx({ done: { "rust-book": [1, 2, 3, 4] }, extras: bonusDone });
    const s = session({ start: 1, end: 2, steps: { "rust-book": 3 }, extras_done: ["rust-book/temps"] });
    expect(activityUnits(rustBook, c)).toBe(5);
    expect(unitsBefore(rustBook, s, c)).toBe(1);
    // A finished one in the same session keeps the bonus from before it.
    const finished = ctx({ done: { "rust-book": [1, 2] }, completed: ["rust-book"], extras: bonusDone });
    expect(unitsBefore(rustBook, session({ steps: { "rust-book": 1 }, finished: ["rust-book"] }), finished)).toBe(2);
  });
  it("takes finished writing pieces back off for Writing", () => {
    const c = ctx({ writing: ["a", "b"] });
    expect(skillsBefore(session({ writing: ["b"] }), skillCatalog, c).writing).toBe(3);
  });
});

describe("the shipped skills", () => {
  // vitest runs from the project root.
  const ROOT = process.cwd();
  const read = (path: string) => JSON.parse(readFileSync(join(ROOT, path), "utf8"));
  const catalog: Catalog = { ...read("src-tauri/catalog/activities.json"), skills: read("src-tauri/catalog/skills.json").skills };
  it("every level is within the units the catalog offers, by the same rule", () => {
    const all = catalog.activities.map((a: Activity) => a.id);
    const extras = Object.fromEntries(catalog.activities.flatMap((a: Activity) => (a.extras ?? []).map((e) => [`${a.id}/${e.id}`, { revealed: 1, done: true }])));
    const everything: UnitsCtx = { learning: learningOf({}), view: { ...progressView({ completed: all }), unlocked: all }, journal: journalOf({ extras }) };
    for (const s of catalog.skills as SkillDef[]) {
      if (s.writing) continue;
      expect(s.levels.length, s.id).toBeGreaterThanOrEqual(3);
      expect(s.levels[s.levels.length - 1].at, s.id).toBeLessThanOrEqual(skillUnits(s, catalog, everything));
    }
  });
});
