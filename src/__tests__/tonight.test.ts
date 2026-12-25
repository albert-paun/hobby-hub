import { describe, expect, it, vi } from "vitest";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(() => Promise.reject(new Error("no backend"))) }));
import type { ActivityState, CourseManifest, Learning } from "../api";
import { estimateMinutes, minutesPerStep, minutesText, opensTitle, pickButtonText, resumeStep, tonightPick } from "../motivation/tonight";
import { afterChapter3, catalog, courseCatalog, journalOf, lessonActivities, lessonIndex, midCourse, progressView, session } from "./fixtures";

const state = (more: Partial<ActivityState>): ActivityState => ({ current_step: 0, done_steps: [], visited_steps: [], last_url: null, updated: 1, ...more });
const learningOf = (activities: Record<string, ActivityState>, pages: Learning["pages"] = {}): Learning => ({ version: 1, pages, activities });
const rustBook = lessonActivities[0];
// Word counts for the reading estimate.
const index: CourseManifest[] = lessonIndex.map((m) => ({ ...m, toc: m.toc.map((t) => ({ ...t, words: t.page === "ch03-01-variables-and-mutability" ? 2300 : 460 })) }));

describe("which activity", () => {
  it("is the set-up unfinished activity changed last", () => {
    const view = progressView({ completed: [], setup_done: { bandit: "/x", "aoc-archive": "/x" } });
    const l = learningOf({ bandit: state({ updated: 9 }), "aoc-archive": state({ updated: 3 }) });
    expect(tonightPick(catalog, view, l)).toEqual({ activity: catalog.activities.find((a) => a.id === "bandit"), kind: "resume", setUp: true });
  });
  it("skips a set-up activity that is locked, such as a chapter whose folder is already set up", () => {
    const view = progressView({ completed: [], setup_done: { bandit: "/x", "aoc-archive": "/x" } });
    const locked = { ...view, unlocked: view.unlocked.filter((id) => id !== "bandit") };
    const l = learningOf({ bandit: state({ updated: 9 }), "aoc-archive": state({ updated: 3 }) });
    expect(tonightPick(catalog, locked, l)?.activity.id).toBe("aoc-archive");
  });
  it("falls back to the first of Try next, then to nothing", () => {
    expect(tonightPick(catalog, progressView(), learningOf({}))?.activity.id).toBe("aoc-archive");
    expect(tonightPick(catalog, progressView(), learningOf({}))?.setUp).toBe(false);
    const all = catalog.activities.map((a) => a.id);
    expect(tonightPick(catalog, progressView({ completed: all }, 1000), learningOf({}))).toBeNull();
  });
});

describe("which activity, with courses", () => {
  const withSingle = (v: ReturnType<typeof midCourse>) => ({ ...v, progress: { ...v.progress, setup_done: { ...v.progress.setup_done, "net-1": "/x" } } });
  it("resumes a course's current part, and the newer of it and a single", () => {
    const l = learningOf({ ch3: state({ current_step: 2, updated: 5 }), "net-1": state({ updated: 3 }) });
    const pick = tonightPick(courseCatalog, withSingle(midCourse()), l)!;
    expect([pick.activity.id, pick.kind, pick.setUp]).toEqual(["ch3", "resume", true]);
    expect(pickButtonText(pick, resumeStep(pick.activity, l.activities.ch3), courseCatalog, l)).toBe("Continue step 2");
    const newer = learningOf({ ch3: state({ updated: 5 }), "net-1": state({ updated: 9 }) });
    expect(tonightPick(courseCatalog, withSingle(midCourse()), newer)?.activity.id).toBe("net-1");
  });
  it("after a chapter is finished, starts the next one ahead of an older single", () => {
    // Chapter 4 has no learning state: it counts the course's latest change (chapter 3's).
    const l = learningOf({ ch3: state({ done_steps: [1, 2, 3, 4], updated: 50 }), "net-1": state({ updated: 10 }) });
    const pick = tonightPick(courseCatalog, withSingle(afterChapter3()), l)!;
    expect([pick.activity.id, pick.kind, pick.setUp]).toEqual(["ch4", "next-part", false]);
    expect(pickButtonText(pick, resumeStep(pick.activity, undefined), courseCatalog, l)).toBe("Start chapter 4");
  });
  it('says "Start chapter 4" for a part set up quietly but never opened', () => {
    const v = afterChapter3();
    const set = { ...v, progress: { ...v.progress, setup_done: { ...v.progress.setup_done, ch4: "/x" } } };
    const l = learningOf({ ch3: state({ updated: 50 }) });
    const pick = tonightPick(courseCatalog, set, l)!;
    expect([pick.activity.id, pick.kind]).toEqual(["ch4", "resume"]);
    expect(pickButtonText(pick, resumeStep(pick.activity, undefined), courseCatalog, l)).toBe("Start chapter 4");
  });
  it("a course nobody started comes from Try next through its part 1", () => {
    const pick = tonightPick(courseCatalog, { ...afterChapter3(), progress: { ...afterChapter3().progress, completed: ["ch1", "ch2", "ch3", "ch4", "ch5"] } }, learningOf({}))!;
    expect(pick.kind).toBe("new");
    expect(pick.activity.id).toBe("js1");
  });
});
describe("which step", () => {
  it("is the stored step while it is not done", () => {
    expect(resumeStep(rustBook, state({ current_step: 4, done_steps: [1, 2] }))).toEqual({ step: 4, finish: false });
  });
  it("is the next one not done after a done stored step, else the first not done", () => {
    expect(resumeStep(rustBook, state({ current_step: 3, done_steps: [1, 3, 4] }))).toEqual({ step: 5, finish: false });
    expect(resumeStep(rustBook, state({ current_step: 6, done_steps: [3, 4, 5, 6, 7] }))).toEqual({ step: 1, finish: false });
    expect(resumeStep(rustBook, undefined)).toEqual({ step: 1, finish: false });
  });
  it("is the last step, to finish, when every step is done", () => {
    expect(resumeStep(rustBook, state({ current_step: 2, done_steps: [1, 2, 3, 4, 5, 6, 7] }))).toEqual({ step: 7, finish: true });
  });
});

describe("the estimate", () => {
  it("reads the unread words at 230 a minute and adds 10 minutes until 5 steps are logged", () => {
    // Step 3 reads chapter 3.1: 2300 words, half read = 5 min, plus 10.
    const l = learningOf({}, { "rust-book/ch03-01-variables-and-mutability": { pos: 0.5, anchor: null, anchor_offset: 0, max: 0.5, read: false, updated: 1 } });
    expect(estimateMinutes(3, rustBook, l, index, journalOf())).toBe(15);
    // Read already: only the doing part.
    const read = learningOf({}, { "rust-book/ch03-01-variables-and-mutability": { pos: 1, anchor: null, anchor_offset: 0, max: 1, read: true, updated: 1 } });
    expect(estimateMinutes(3, rustBook, read, index, journalOf())).toBe(10);
  });
  it("uses the learner's own minutes per step from active_by once 5 steps are logged", () => {
    const sessions = [session({ active_min: 30, active_by: { "rust-book": 30 }, steps: { "rust-book": 6 } })];
    expect(minutesPerStep(sessions)).toBe(5);
    // Writing minutes have no activity, so they do not change it.
    const withWriting = [...sessions, session({ active_min: 120, active_by: {} })];
    expect(minutesPerStep(withWriting)).toBe(5);
    expect(estimateMinutes(2, rustBook, learningOf({}), index, journalOf({ sessions: withWriting }))).toBe(5);
    // Fewer than 5 steps: the default.
    expect(minutesPerStep([session({ active_by: { x: 60 }, steps: { x: 4 } })])).toBe(10);
  });
  it('gives a "Finished:" step no doing part, rounds to 5 and stays within 5 to 90', () => {
    expect(estimateMinutes(7, rustBook, learningOf({}), index, journalOf())).toBe(5);
    // Chapters 3.2 to 3.5: 4 × 460 words = 8 min, plus 10 = 18, rounded to 20.
    expect(estimateMinutes(5, rustBook, learningOf({}), index, journalOf())).toBe(20);
    const long = index.map((m) => ({ ...m, toc: m.toc.map((t) => ({ ...t, words: 50_000 })) }));
    expect(estimateMinutes(5, rustBook, learningOf({}), long, journalOf())).toBe(90);
    expect(minutesText(15)).toBe("about 15 min");
    expect(minutesText(60)).toBe("about 60 min");
    expect(minutesText(90)).toBe("about 1 h 30 min");
  });
});

describe("where it opens", () => {
  it("names the page and the file line, or either alone", () => {
    expect(opensTitle("2 Programming a Guessing Game", { path: "src/main.rs", line: 14 })).toBe("Opens 2 Programming a Guessing Game and src/main.rs at line 14");
    expect(opensTitle(null, { path: "src/main.rs", line: 14 })).toBe("Opens src/main.rs at line 14");
    expect(opensTitle("3.1 Variables and Mutability", null)).toBe("Opens 3.1 Variables and Mutability");
    expect(opensTitle(null, null)).toBeNull();
  });
});
