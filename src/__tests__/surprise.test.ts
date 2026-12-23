import { afterAll, describe, expect, it, vi } from "vitest";
const zone = process.env.TZ;
process.env.TZ = "Europe/Berlin";
import { MOTIVATION_DEFAULTS, type Journal } from "../api";
import { eligibleExtras, maybeReveal, type RevealCtx } from "../motivation/surprise";
import { journalOf, progressView, skillCatalog } from "./fixtures";

afterAll(() => {
  if (zone === undefined) delete process.env.TZ;
  else process.env.TZ = zone;
});
const rustBook = skillCatalog.activities.find((a) => a.id === "rust-book")!;
const evening = new Date(2026, 2, 5, 21, 0).getTime();
const ctx = (more: Partial<RevealCtx> = {}, journal: Partial<Journal> = {}): RevealCtx => ({
  activity: rustBook,
  step: 3,
  journal: journalOf(journal),
  view: progressView({ setup_done: { "rust-book": "/x" } }),
  learning: { version: 1, pages: {}, activities: {} },
  motivation: { ...MOTIVATION_DEFAULTS },
  now: evening,
  ...more,
});
const never = () => 0.99;
const always = () => 0;
/** A small seeded generator, so the chance is checked without flakiness. */
function seeded(seed: number): () => number {
  let s = seed;
  return () => {
    s = (s * 1103515245 + 12345) % 2147483648;
    return s / 2147483648;
  };
}

describe("surprises", () => {
  it("offers this activity's unrevealed extras up to the completed step, lowest after_step first", () => {
    expect(eligibleExtras(ctx({ step: 1 })).map((e) => e.id)).toEqual(["aoc"]);
    expect(eligibleExtras(ctx({ step: 3 })).map((e) => e.id)).toEqual(["aoc", "temps", "fib"]);
    // Revealed ones are never offered again.
    expect(eligibleExtras(ctx({}, { extras: { "rust-book/aoc": { revealed: 1, done: false } } })).map((e) => e.id)).toEqual(["temps", "fib"]);
  });
  it("offers an activity extra only while its activity is unlocked and not started", () => {
    const started = progressView({ setup_done: { "rust-book": "/x", "aoc-archive": "/x" } });
    expect(eligibleExtras(ctx({ step: 3, view: started })).map((e) => e.id)).toEqual(["temps", "fib"]);
    const locked = { ...progressView(), unlocked: [] };
    expect(eligibleExtras(ctx({ step: 3, view: locked })).map((e) => e.id)).toEqual(["temps", "fib"]);
  });
  it("puts an activity Home already offers after the other extras", () => {
    const offered = new Set(["aoc-archive"]);
    expect(eligibleExtras(ctx({ step: 3, offered })).map((e) => e.id)).toEqual(["temps", "fib", "aoc"]);
    expect(eligibleExtras(ctx({ step: 1, offered })).map((e) => e.id)).toEqual(["aoc"]);
  });
  it("reveals for certain 5 steps after the last one, without drawing", () => {
    const rng = vi.fn(never);
    expect(maybeReveal(ctx({}, { surprise: { since: 5 } }), rng)?.id).toBe("aoc");
    expect(rng).not.toHaveBeenCalled();
    expect(maybeReveal(ctx({}, { surprise: { since: 4 } }), never)).toBeNull();
  });
  it("otherwise reveals with a 1 in 4 chance", () => {
    expect(maybeReveal(ctx(), () => 0.24)?.id).toBe("aoc");
    expect(maybeReveal(ctx(), () => 0.25)).toBeNull();
    const rng = seeded(7);
    let hits = 0;
    for (let i = 0; i < 4000; i++) if (maybeReveal(ctx(), rng)) hits += 1;
    expect(hits / 4000).toBeGreaterThan(0.22);
    expect(hits / 4000).toBeLessThan(0.28);
  });
  it("reveals at most one an evening (audit finding 33)", () => {
    const earlier = new Date(2026, 2, 5, 19, 0).getTime();
    expect(maybeReveal(ctx({}, { surprise: { since: 9 }, extras: { "rust-book/aoc": { revealed: earlier, done: false } } }), always)).toBeNull();
    // 01:00 is still the same evening.
    const late = new Date(2026, 2, 6, 1, 0).getTime();
    expect(maybeReveal(ctx({ now: late }, { extras: { "rust-book/aoc": { revealed: earlier, done: false } } }), always)).toBeNull();
    const yesterday = new Date(2026, 2, 4, 21, 0).getTime();
    expect(maybeReveal(ctx({}, { extras: { "rust-book/aoc": { revealed: yesterday, done: false } } }), always)?.id).toBe("temps");
  });
  it("reveals nothing on the final Mark done, on a mark toggled back on, or with Surprises off", () => {
    const sure = { surprise: { since: 9 } };
    expect(maybeReveal(ctx({ final: true }, sure), always)).toBeNull();
    expect(maybeReveal(ctx({ again: true }, sure), always)).toBeNull();
    expect(maybeReveal(ctx({ motivation: { ...MOTIVATION_DEFAULTS, surprises: false } }, sure), always)).toBeNull();
    expect(maybeReveal(ctx({ step: 0 }, sure), always)).toBeNull();
  });
});
