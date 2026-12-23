import { describe, expect, it, vi } from "vitest";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => Promise.reject(new Error("no backend"))), Channel: class {} }));
const events = vi.hoisted(() => new Map<string, () => void>());
vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async (name: string, cb: () => void) => {
    events.set(name, cb);
    return () => {};
  }),
}));
import { MOTIVATION_DEFAULTS, type Motivation } from "../api";
import { isAppFocused, onAppFocusChange } from "../motivation/focus";
import { buildCue, createSound, MASTER_GAIN, RECENT, type Sink } from "../ui/sound";
/** A stand-in for an AudioContext that records every node and automation call. */
function fakeContext() {
  const log: string[] = [];
  const param = (name: string) => ({
    setValueAtTime: (v: number, t: number) => log.push(`${name}.set ${v} @${t.toFixed(3)}`),
    linearRampToValueAtTime: (v: number, t: number) => log.push(`${name}.linear ${v} @${t.toFixed(3)}`),
    exponentialRampToValueAtTime: (v: number, t: number) => log.push(`${name}.exp ${v} @${t.toFixed(3)}`),
  });
  const freqs: number[] = [];
  const starts: number[] = [];
  let gains = 0;
  const ctx = {
    destination: {},
    createGain: () => {
      const n = gains++;
      return { gain: param(n === 0 ? "master" : `env${n}`), connect: () => {} };
    },
    createOscillator: () => ({
      type: "",
      frequency: { setValueAtTime: (v: number) => freqs.push(v) },
      connect: () => {},
      start: (t: number) => starts.push(t),
      stop: () => {},
    }),
  };
  return { ctx: ctx as unknown as BaseAudioContext, log, freqs, starts };
}
describe("buildCue", () => {
  it("pass: 880 and 1320 Hz, 6 ms attack, 180 ms exponential decay, master gain 0.12", () => {
    const f = fakeContext();
    const end = buildCue(f.ctx, "pass", 1);
    expect(f.freqs).toEqual([880, 1320]);
    expect(f.log[0]).toBe(`master.set ${MASTER_GAIN} @1.000`);
    expect(MASTER_GAIN).toBe(0.12);
    expect(f.log).toContain("env1.linear 0.6 @1.006");
    expect(f.log).toContain("env1.exp 0.0001 @1.186");
    expect(f.starts).toEqual([1, 1]);
    expect(end).toBeCloseTo(1.206, 3);
  });
  it("finish: 784, 988 and 1175 Hz, 90 ms apart, each decaying over 260 ms", () => {
    const f = fakeContext();
    buildCue(f.ctx, "finish", 0);
    expect(f.freqs).toEqual([784, 988, 1175]);
    expect(f.starts.map((t) => t.toFixed(2))).toEqual(["0.00", "0.09", "0.18"]);
    expect(f.log).toContain("env3.exp 0.0001 @0.446");
  });
  it("reveal: 1046 Hz with a 2 ms attack and 240 ms decay, and a quiet 2093 Hz partial", () => {
    const f = fakeContext();
    buildCue(f.ctx, "reveal", 0);
    expect(f.freqs).toEqual([1046, 2093]);
    expect(f.log).toContain("env1.linear 0.7 @0.002");
    expect(f.log).toContain("env1.exp 0.0001 @0.242");
    expect(f.log).toContain("env2.linear 0.15 @0.002");
  });
});
describe("play", () => {
  const sink = (running: boolean) => {
    const played: string[] = [];
    const s: Sink = { running: () => running, play: (cue) => void played.push(cue) };
    return { s, played };
  };
  const make = (m: Partial<Motivation>, focused: boolean, running: boolean) => {
    const k = sink(running);
    const settings = vi.fn(async () => ({ ...MOTIVATION_DEFAULTS, ...m }));
    return { sound: createSound({ settings, focused: () => focused, sink: k.s, now: () => 5 }), played: k.played, settings };
  };
  it("decides off, then unfocused, then no-context, then play, and records each", async () => {
    // Off wins over everything else.
    const off = make({ sounds: false }, false, false);
    expect(await off.sound.play("pass")).toBe("off");
    const unfocused = make({}, false, true);
    expect(await unfocused.sound.play("pass")).toBe("unfocused");
    const silent = make({}, true, false);
    expect(await silent.sound.play("finish")).toBe("no-context");
    const on = make({}, true, true);
    expect(await on.sound.play("reveal")).toBe("play");
    expect(on.played).toEqual(["reveal"]);
    for (const x of [off, unfocused, silent]) expect(x.played).toEqual([]);
    expect(on.sound.recent()).toEqual([{ cue: "reveal", decided: "play", at: 5 }]);
  });
  it("reads the Sounds setting on every call", async () => {
    let sounds = true;
    const s = createSound({ settings: async () => ({ ...MOTIVATION_DEFAULTS, sounds }), focused: () => true, sink: sink(true).s, now: () => 1 });
    expect(await s.play("pass")).toBe("play");
    sounds = false;
    expect(await s.play("pass")).toBe("off");
  });
  it("keeps the last 20 decisions and records what an offline sink rendered", async () => {
    const s = createSound({
      settings: async () => MOTIVATION_DEFAULTS,
      focused: () => true,
      sink: { running: () => true, play: async () => ({ rms: 0.02, duration: 0.21 }) },
      now: () => 9,
    });
    for (let i = 0; i < RECENT + 5; i++) await s.play("pass");
    expect(s.recent()).toHaveLength(RECENT);
    expect(s.recent()[0]).toEqual({ cue: "pass", decided: "play", at: 9, rms: 0.02, duration: 0.21 });
  });
  it("follows the window's focus through isAppFocused", async () => {
    const s = createSound({ settings: async () => MOTIVATION_DEFAULTS, focused: isAppFocused, sink: sink(true).s, now: () => 1 });
    const seen: boolean[] = [];
    onAppFocusChange((f) => seen.push(f));
    await vi.waitFor(() => expect(events.has("tauri://blur")).toBe(true));
    events.get("tauri://focus")!();
    expect(await s.play("pass")).toBe("play");
    events.get("tauri://blur")!();
    expect(isAppFocused()).toBe(false);
    expect(await s.play("pass")).toBe("unfocused");
    // The page's own focus event also means the app is in front.
    window.dispatchEvent(new Event("focus"));
    expect(await s.play("pass")).toBe("play");
    expect(seen.at(-1)).toBe(true);
  });
});
