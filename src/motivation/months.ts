// Month totals from the session log, for Home's month line, Progress and
// the month summary. Pure.
import type { BuiltEntry, Journal, Session } from "../api";
import { eveningDate, evenings, monthKey, sessionSteps } from "./calendar";

export interface MonthStats {
  key: string;
  evenings: number;
  minutes: number;
  steps: number;
  pages: number;
  built: number;
}
/** Sessions whose evening is in month `key`. */
export function sessionsIn(sessions: Session[], key: string): Session[] {
  return sessions.filter((s) => monthKey(eveningDate(s.start)) === key);
}
/** Built entries made in month `key`; backfilled and removed ones are not. */
export function builtIn(j: Journal, key: string): BuiltEntry[] {
  return j.built.filter((b) => !b.hidden && !b.backfilled && monthKey(eveningDate(b.created)) === key);
}
export function monthStats(j: Journal, key: string): MonthStats {
  const in_ = sessionsIn(j.sessions, key);
  return {
    key,
    evenings: evenings(in_).size,
    minutes: in_.reduce((n, s) => n + s.active_min, 0),
    steps: in_.reduce((n, s) => n + sessionSteps(s), 0),
    pages: in_.reduce((n, s) => n + s.pages.length, 0),
    built: builtIn(j, key).length,
  };
}
/** Months with at least one evening, newest first. */
export function monthsWithEvenings(j: Journal): string[] {
  return [...new Set([...evenings(j.sessions)].map(monthKey))].sort().reverse();
}
