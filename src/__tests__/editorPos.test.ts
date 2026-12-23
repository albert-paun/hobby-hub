import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ActivityPatch, ActivityState, EditorAt } from "../api";
import { clampPos, createEditorPosition, EDITOR_DEBOUNCE_MS, openAtStart, relativeTo } from "../workbench/editorPos";
const FOLDER = "activities/rust-book";
const state = (editor?: EditorAt): ActivityState => ({ current_step: 1, done_steps: [], visited_steps: [], last_url: null, updated: 1, editor });
let patches: ActivityPatch[];
let stored: ActivityState | undefined;
let active: string | null;
const make = () =>
  createEditorPosition({
    activityId: "rust-book",
    folder: FOLDER,
    learning: {
      activity: () => stored,
      setActivity: (_id, patch) => {
        patches.push(patch);
        stored = { ...(stored ?? state()), editor: patch.editor ?? stored?.editor };
      },
    },
    activePath: () => active,
  });
beforeEach(() => {
  vi.useFakeTimers();
  patches = [];
  stored = undefined;
  active = `${FOLDER}/src/main.rs`;
});
afterEach(() => vi.useRealTimers());
describe("saving the editor position", () => {
  it("sends nothing for a model load, and one patch a second after a real move", () => {
    const pos = make();
    // Opening the file reports its cursor; that is not a move.
    pos.quietly(() => pos.onCursor(1, 1));
    vi.advanceTimersByTime(EDITOR_DEBOUNCE_MS * 2);
    expect(patches).toEqual([]);
    pos.onCursor(4, 2);
    pos.onCursor(5, 3);
    vi.advanceTimersByTime(EDITOR_DEBOUNCE_MS - 1);
    expect(patches).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(patches).toEqual([{ editor: { path: "src/main.rs", line: 5, col: 3 } }]);
  });
  it("sends nothing when the position equals the stored one", () => {
    stored = state({ path: "src/main.rs", line: 7, col: 1 });
    const pos = make();
    pos.onCursor(7, 1);
    vi.advanceTimersByTime(EDITOR_DEBOUNCE_MS);
    expect(patches).toEqual([]);
  });
  it("a tab switch saves the other file; files outside the activity folder are not saved", () => {
    const pos = make();
    active = `${FOLDER}/README.md`;
    pos.onCursor(1, 1);
    vi.advanceTimersByTime(EDITOR_DEBOUNCE_MS);
    expect(patches).toEqual([{ editor: { path: "README.md", line: 1, col: 1 } }]);
    active = "activities/other/main.rs";
    pos.onCursor(2, 1);
    vi.advanceTimersByTime(EDITOR_DEBOUNCE_MS);
    expect(patches).toHaveLength(1);
  });
  it("a pending move is sent when the workbench closes", () => {
    const pos = make();
    pos.onCursor(3, 4);
    pos.dispose();
    expect(patches).toEqual([{ editor: { path: "src/main.rs", line: 3, col: 4 } }]);
  });
  it("relativeTo keeps paths inside the folder only", () => {
    expect(relativeTo(FOLDER, `${FOLDER}/src/main.rs`)).toBe("src/main.rs");
    expect(relativeTo(FOLDER, "activities/rust-book-2/x")).toBeNull();
    expect(relativeTo(FOLDER, `${FOLDER}/../x`)).toBeNull();
  });
});
describe("opening where the learner left", () => {
  const files: Record<string, string> = {
    [`${FOLDER}/src/lib.rs`]: "fn a() {}\nfn b() {}\n",
    [`${FOLDER}/src/main.rs`]: "fn main() {}\n",
    [`${FOLDER}/README.md`]: "# Read me\n",
  };
  const opener = () => {
    const opened: string[] = [];
    const revealed: [number, number][] = [];
    return {
      opened,
      revealed,
      open: async (path: string) => {
        if (!(path in files)) return false;
        opened.push(path);
        return true;
      },
      text: (path: string) => files[path] ?? "",
      reveal: (line: number, col: number) => void revealed.push([line, col]),
    };
  };
  it("reopens the stored file at its line and column", async () => {
    const o = opener();
    const path = await openAtStart({ folder: FOLDER, stored: { path: "src/lib.rs", line: 2, col: 4 }, fallback: ["src/main.rs", "README.md"], ...o });
    expect(path).toBe(`${FOLDER}/src/lib.rs`);
    expect(o.opened).toEqual([`${FOLDER}/src/lib.rs`]);
    expect(o.revealed).toEqual([[2, 4]]);
  });
  it("clamps a stored position to the document", async () => {
    const o = opener();
    await openAtStart({ folder: FOLDER, stored: { path: "src/lib.rs", line: 40, col: 99 }, fallback: [], ...o });
    // The file ends with a newline, so its last line is the empty line 3.
    expect(o.revealed).toEqual([[3, 1]]);
    expect(clampPos("abc\ndef", 1, 99)).toEqual({ line: 1, col: 4 });
    expect(clampPos("abc\r\ndef", 1, 99)).toEqual({ line: 1, col: 4 });
    expect(clampPos("abc", 0, 0)).toEqual({ line: 1, col: 1 });
  });
  it("a missing stored file falls back to open_file, then README.md", async () => {
    const o = opener();
    expect(await openAtStart({ folder: FOLDER, stored: { path: "src/gone.rs", line: 3, col: 1 }, fallback: ["src/main.rs", "README.md"], ...o })).toBe(`${FOLDER}/src/main.rs`);
    expect(o.revealed).toEqual([]);
    const p = opener();
    expect(await openAtStart({ folder: FOLDER, stored: null, fallback: ["src/none.rs", "README.md"], ...p })).toBe(`${FOLDER}/README.md`);
  });
});
