import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(), Channel: class {} }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));
import { INPUT_MS, minuteCounts, routeActivity, startSessionClock, TICK_MS, WEB_INPUT_MS, type ClockDeps } from "../motivation/session";
let stop: (() => void) | null = null;
let clock = 0;
beforeEach(() => {
  vi.useFakeTimers();
  clock = 1_000_000;
});
afterEach(() => {
  stop?.();
  stop = null;
  vi.useRealTimers();
});
function run(over: Partial<ClockDeps> = {}) {
  const ticks: (string | null)[] = [];
  const refresh = vi.fn();
  stop = startSessionClock({
    where: () => "rust-book",
    focused: () => true,
    webVisible: () => false,
    tick: async (a) => void ticks.push(a),
    refresh,
    now: () => clock,
    ...over,
  });
  return { ticks, refresh };
}
const input = (type = "keydown") => window.dispatchEvent(new Event(type));
/** Moves both the fake clock and the timers on. */
async function minutes(n: number) {
  for (let i = 0; i < n; i++) {
    clock += TICK_MS;
    await vi.advanceTimersByTimeAsync(TICK_MS);
  }
}
describe("active minutes", () => {
  it("counts the workbench's activity, null in Writing, nothing elsewhere", () => {
    expect(routeActivity("#/workbench/rust-book")).toBe("rust-book");
    expect(routeActivity("#/writing")).toBeNull();
    expect(routeActivity("#/home")).toBeUndefined();
    expect(routeActivity("#/progress")).toBeUndefined();
  });
  it("a minute counts with input in the last 3 minutes, or 30 with the web view showing", () => {
    expect(minuteCounts(INPUT_MS - 1, 0, false)).toBe(true);
    expect(minuteCounts(INPUT_MS, 0, false)).toBe(false);
    expect(minuteCounts(WEB_INPUT_MS - 1, 0, true)).toBe(true);
    expect(minuteCounts(WEB_INPUT_MS, 0, true)).toBe(false);
  });
  it("ticks once a minute after input, then refreshes the journal", async () => {
    const { ticks, refresh } = run();
    input("pointerdown");
    await minutes(1);
    expect(ticks).toEqual(["rust-book"]);
    expect(refresh).toHaveBeenCalledTimes(1);
    // Reading: a scroll is input too.
    input("scroll");
    await minutes(2);
    expect(ticks).toHaveLength(3);
    // 3 minutes after the last input, minutes stop counting.
    await minutes(3);
    expect(ticks).toHaveLength(3);
  });
  it("sends nothing before any input, when unfocused, or away from the workbench and Writing", async () => {
    const none = run();
    await minutes(2);
    expect(none.ticks).toEqual([]);
    stop?.();
    const unfocused = run({ focused: () => false });
    input();
    await minutes(1);
    expect(unfocused.ticks).toEqual([]);
    stop?.();
    const home = run({ where: () => undefined });
    input();
    await minutes(1);
    expect(home.ticks).toEqual([]);
    stop?.();
    const writing = run({ where: () => null });
    input("input");
    await minutes(1);
    expect(writing.ticks).toEqual([null]);
  });
  it("with the docs web view showing, the last input counts for 30 minutes", async () => {
    const { ticks } = run({ webVisible: () => true });
    input("wheel");
    await minutes(10);
    expect(ticks).toHaveLength(10);
  });
  it("script events count as input (the smoke run drives ticks this way)", async () => {
    const { ticks } = run();
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "a" }));
    await minutes(1);
    expect(ticks).toEqual(["rust-book"]);
  });
});
