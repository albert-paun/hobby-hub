// Three short, quiet cues synthesised with Web Audio: a check passed or a
// step done, an activity finished, and something new (an extra, a level).
// One shared AudioContext, created and resumed on the first trusted click or
// key press (WebKit starts audio only from a user gesture). The smoke build
// (VITE_HH_SMOKE) renders each cue offline instead and records its loudness,
// so nothing reaches the speakers during a real-app run.
import { api, motivationOf, type Motivation } from "../api";
import { now } from "../motivation/clock";
import { isAppFocused } from "../motivation/focus";
export type Cue = "pass" | "finish" | "reveal";
export type Decision = "off" | "unfocused" | "no-context" | "play";
export interface SoundRecord {
  cue: Cue;
  decided: Decision;
  /** ms since 1970. */
  at: number;
  /** Offline renders only: root mean square of the rendered samples, and seconds until silence. */
  rms?: number;
  duration?: number;
}
/** About -18 dBFS at the peak. */
export const MASTER_GAIN = 0.12;
export const RECENT = 20;
interface Voice {
  freq: number;
  /** Seconds after the cue starts. */
  delay: number;
  attack: number;
  decay: number;
  /** Relative to the cue's master gain. */
  gain: number;
}
/** Each cue's partials: frequency, start, attack, decay and level. */
export const CUES: Record<Cue, Voice[]> = {
  pass: [
    { freq: 880, delay: 0, attack: 0.006, decay: 0.18, gain: 0.6 },
    { freq: 1320, delay: 0, attack: 0.006, decay: 0.18, gain: 0.3 },
  ],
  finish: [
    { freq: 784, delay: 0, attack: 0.006, decay: 0.26, gain: 0.45 },
    { freq: 988, delay: 0.09, attack: 0.006, decay: 0.26, gain: 0.45 },
    { freq: 1175, delay: 0.18, attack: 0.006, decay: 0.26, gain: 0.45 },
  ],
  reveal: [
    { freq: 1046, delay: 0, attack: 0.002, decay: 0.24, gain: 0.7 },
    { freq: 2093, delay: 0, attack: 0.002, decay: 0.24, gain: 0.15 },
  ],
};
const SILENT = 0.0001;
/**
 * Builds `cue` on `ctx` starting at time `at` (seconds on ctx's clock), into
 * one master gain on the destination. Returns when the last voice stops.
 */
export function buildCue(ctx: BaseAudioContext, cue: Cue, at: number): number {
  const master = ctx.createGain();
  master.gain.setValueAtTime(MASTER_GAIN, at);
  master.connect(ctx.destination);
  let end = at;
  for (const v of CUES[cue]) {
    const t = at + v.delay;
    const osc = ctx.createOscillator();
    osc.type = "sine";
    osc.frequency.setValueAtTime(v.freq, t);
    const env = ctx.createGain();
    env.gain.setValueAtTime(SILENT, t);
    env.gain.linearRampToValueAtTime(v.gain, t + v.attack);
    env.gain.exponentialRampToValueAtTime(SILENT, t + v.attack + v.decay);
    osc.connect(env);
    env.connect(master);
    const stop = t + v.attack + v.decay + 0.02;
    osc.start(t);
    osc.stop(stop);
    end = Math.max(end, stop);
  }
  return end;
}
/** Where cues go: the speakers, or an offline render. */
export interface Sink {
  running(): boolean;
  /** Plays `cue`; an offline sink resolves with what it rendered. */
  play(cue: Cue): void | Promise<{ rms: number; duration: number }>;
}
/** The shared live context, made on the first trusted gesture. */
export function liveSink(): Sink & { arm(): void } {
  let ctx: AudioContext | null = null;
  let armed = false;
  const unlock = (ev: Event) => {
    if (!ev.isTrusted) return;
    const Ctor = window.AudioContext;
    if (!Ctor) return;
    try {
      ctx ??= new Ctor();
      if (ctx.state !== "running") void ctx.resume().catch(() => {});
    } catch {
      ctx = null;
      return;
    }
    window.removeEventListener("pointerdown", unlock, true);
    window.removeEventListener("keydown", unlock, true);
  };
  return {
    arm() {
      if (armed || typeof window === "undefined") return;
      armed = true;
      window.addEventListener("pointerdown", unlock, true);
      window.addEventListener("keydown", unlock, true);
    },
    running: () => ctx?.state === "running",
    play(cue) {
      if (ctx) buildCue(ctx, cue, ctx.currentTime + 0.01);
    },
  };
}
export const OFFLINE_RATE = 44100;
export const OFFLINE_SECONDS = 0.5;
/** Renders each cue into an OfflineAudioContext (1 channel, 44.1 kHz, 0.5 s); never audible. */
export function offlineSink(): Sink {
  return {
    running: () => typeof OfflineAudioContext !== "undefined",
    async play(cue) {
      const off = new OfflineAudioContext(1, Math.round(OFFLINE_RATE * OFFLINE_SECONDS), OFFLINE_RATE);
      buildCue(off, cue, 0);
      const data = (await off.startRendering()).getChannelData(0);
      let sum = 0;
      let last = -1;
      for (let i = 0; i < data.length; i++) {
        sum += data[i] * data[i];
        if (Math.abs(data[i]) > 1e-4) last = i;
      }
      return { rms: Math.sqrt(sum / Math.max(1, data.length)), duration: (last + 1) / OFFLINE_RATE };
    },
  };
}
export interface SoundDeps {
  /** Read on every play, so the Sounds switch applies at once. */
  settings(): Promise<Motivation>;
  focused(): boolean;
  sink: Sink;
  now(): number;
}
export interface Sound {
  /** Plays `cue` unless Sounds is off, the app is not in front or there is no audio yet; resolves to the decision. */
  play(cue: Cue): Promise<Decision>;
  /** The last 20 decisions, oldest first. */
  recent(): SoundRecord[];
}
export function createSound(d: SoundDeps): Sound {
  const log: SoundRecord[] = [];
  const record = (r: SoundRecord) => {
    log.push(r);
    if (log.length > RECENT) log.splice(0, log.length - RECENT);
    return r;
  };
  return {
    async play(cue) {
      const m = await d.settings();
      const decided: Decision = !m.sounds ? "off" : !d.focused() ? "unfocused" : !d.sink.running() ? "no-context" : "play";
      const r = record({ cue, decided, at: d.now() });
      if (decided !== "play") return decided;
      try {
        const rendered = await d.sink.play(cue);
        if (rendered) Object.assign(r, rendered);
      } catch {
        // A cue that cannot play is silent; nothing depends on it.
      }
      return decided;
    },
    recent: () => log.map((r) => ({ ...r })),
  };
}
declare global {
  interface Window {
    __hhSmokeSound?: Sound;
  }
}
const live = liveSink();
const settingsNow = () => api.getSettings().then(motivationOf, () => motivationOf(null));
/** The app's sound: live, or offline in the smoke build. */
export const sound: Sound = createSound({
  settings: settingsNow,
  focused: isAppFocused,
  sink: import.meta.env.VITE_HH_SMOKE ? offlineSink() : live,
  now,
});
if (import.meta.env.VITE_HH_SMOKE && typeof window !== "undefined") window.__hhSmokeSound = sound;
/** Listens for the first trusted gesture, so audio is ready by the first cue. */
export function armSound(): void {
  if (!import.meta.env.VITE_HH_SMOKE) live.arm();
}
