// Active minutes: once a minute, while the learner is in a workbench or in
// Writing with the app in front, Rust is told one more minute was worked
// (journal_tick). A minute counts when there was input in the last 3
// minutes, or the docs web view shows and there was input in the last 30
// (the Hardware Simulator and Learn Git Branching send no events to this
// page). Other pages never count, so browsing Home is not work.
import { api } from "../api";
import { journal } from "../journal";
import { parseRoute } from "../router";
import { isAppFocused } from "./focus";
export const TICK_MS = 60_000;
export const INPUT_MS = 3 * 60_000;
export const WEB_INPUT_MS = 30 * 60_000;
const EVENTS = ["keydown", "pointerdown", "wheel", "scroll", "input"] as const;
let webVisible = false;
/** The Lesson reports whether the native docs view is on screen. */
export function setWebViewVisible(visible: boolean): void {
  webVisible = visible;
}
export interface ClockDeps {
  /** The workbench's activity, null in Writing, undefined anywhere else. */
  where(): string | null | undefined;
  focused(): boolean;
  webVisible(): boolean;
  tick(activity: string | null): Promise<void>;
  refresh(): void;
  now(): number;
}
/** Where a minute is counted: the workbench's activity, null for Writing, undefined elsewhere. */
export function routeActivity(hash: string): string | null | undefined {
  const r = parseRoute(hash);
  if (r.name === "workbench") return r.param ?? undefined;
  if (r.name === "writing") return null;
  return undefined;
}
/** True when the minute ending at `now` counts, given the last input at `lastInput`. */
export function minuteCounts(now: number, lastInput: number, web: boolean): boolean {
  const since = now - lastInput;
  return since < INPUT_MS || (web && since < WEB_INPUT_MS);
}
/** Starts the clock; returns a stop function. */
export function startSessionClock(deps: Partial<ClockDeps> = {}): () => void {
  const d: ClockDeps = {
    where: () => routeActivity(window.location.hash),
    focused: isAppFocused,
    webVisible: () => webVisible,
    tick: (a) => api.journalTick(a),
    refresh: () => journal.refreshSoon(),
    now: () => Date.now(),
    ...deps,
  };
  let lastInput = Number.NEGATIVE_INFINITY;
  // Script events in the smoke run count as input too: only a time is kept.
  const onInput = () => {
    lastInput = d.now();
  };
  for (const name of EVENTS) window.addEventListener(name, onInput, { capture: true, passive: true });
  const timer = setInterval(() => {
    const where = d.where();
    if (where === undefined || !d.focused()) return;
    if (!minuteCounts(d.now(), lastInput, d.webVisible())) return;
    void d
      .tick(where)
      .then(() => d.refresh())
      .catch(() => {});
  }, TICK_MS);
  return () => {
    clearInterval(timer);
    for (const name of EVENTS) window.removeEventListener(name, onInput, { capture: true });
  };
}
