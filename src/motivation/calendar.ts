// Days, weeks and months of the session log. Pure: times come in as ms since
// 1970 (UTC) and are read in the local time zone. A day runs from 04:00 to
// 04:00, so work past midnight counts for the evening it started in.
import type { Session } from "../api";

export const DAY_START_HOUR = 4;
const DAY_MS = 86_400_000;
export const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const SHORT = MONTHS.map((m) => m.slice(0, 3));
const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

const pad = (n: number) => String(n).padStart(2, "0");
const ymd = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`;
/** A "yyyy-mm-dd" date as a UTC midnight, for day arithmetic free of DST. */
const utc = (date: string) => {
  const [y, m, d] = date.split("-").map(Number);
  return Date.UTC(y, m - 1, d);
};
const fromUtc = (ms: number) => {
  const t = new Date(ms);
  return ymd(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate());
};

/** The local "yyyy-mm-dd" of the evening `ms` belongs to. */
export function eveningDate(ms: number): string {
  const t = new Date(ms);
  if (t.getHours() < DAY_START_HOUR) {
    const prev = new Date(t.getFullYear(), t.getMonth(), t.getDate() - 1);
    return ymd(prev.getFullYear(), prev.getMonth() + 1, prev.getDate());
  }
  return ymd(t.getFullYear(), t.getMonth() + 1, t.getDate());
}
export function addDays(date: string, n: number): string {
  return fromUtc(utc(date) + n * DAY_MS);
}
/** 0 for Monday to 6 for Sunday. */
export function weekday(date: string): number {
  return (new Date(utc(date)).getUTCDay() + 6) % 7;
}
export function mondayOf(date: string): string {
  return addDays(date, -weekday(date));
}
/** The ISO week of a date, "2026-W52". */
export function weekKey(date: string): string {
  const thursday = utc(addDays(date, 3 - weekday(date)));
  const year = new Date(thursday).getUTCFullYear();
  const week = 1 + Math.floor((thursday - Date.UTC(year, 0, 1)) / (7 * DAY_MS));
  return `${year}-W${pad(week)}`;
}
/** "yyyy-mm" of a date. */
export function monthKey(date: string): string {
  return date.slice(0, 7);
}
/** The month before a "yyyy-mm" key. */
export function previousMonth(key: string): string {
  const [y, m] = key.split("-").map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${pad(m - 1)}`;
}
/** "November" */
export function monthName(key: string): string {
  return MONTHS[Number(key.slice(5, 7)) - 1] ?? key;
}
/** "November 2026" */
export function monthTitle(key: string): string {
  return `${monthName(key)} ${key.slice(0, 4)}`;
}
/** "3 Dec" */
export function shortDate(date: string): string {
  return `${Number(date.slice(8, 10))} ${SHORT[Number(date.slice(5, 7)) - 1] ?? ""}`;
}
export function weekdayName(date: string): string {
  return WEEKDAYS[weekday(date)];
}
/** "42 min", "1 h 25 min", "2 h". */
export function durationText(min: number): string {
  const m = Math.max(0, Math.round(min));
  if (m < 60) return `${m} min`;
  const rest = m % 60;
  return rest ? `${Math.floor(m / 60)} h ${rest} min` : `${m / 60} h`;
}

const stepsIn = (s: Session) => Object.values(s.steps).reduce((n, v) => n + v, 0);
/** A session with real work in it: a step, check, page, finish or writing piece, or 10 active minutes. */
export function isWorking(s: Session): boolean {
  return stepsIn(s) > 0 || s.checks > 0 || s.pages.length > 0 || s.finished.length > 0 || s.writing.length > 0 || s.active_min >= 10;
}
export function sessionSteps(s: Session): number {
  return stepsIn(s);
}
/** The dates that had a working session. */
export function evenings(sessions: Session[]): Set<string> {
  return new Set(sessions.filter(isWorking).map((s) => eveningDate(s.start)));
}
/** Evenings in the ISO week `week`. */
export function weekEvenings(sessions: Session[], week: string): number {
  return [...evenings(sessions)].filter((d) => weekKey(d) === week).length;
}
export interface Dot {
  date: string;
  evening: boolean;
  today: boolean;
}
/** Monday to Sunday of the week `now` is in. */
export function weekDots(sessions: Session[], now: number): Dot[] {
  const today = eveningDate(now);
  const monday = mondayOf(today);
  const done = evenings(sessions);
  return Array.from({ length: 7 }, (_, i) => {
    const date = addDays(monday, i);
    return { date, evening: done.has(date), today: date === today };
  });
}
/** "New week" only on the week's Monday while it has no evening; "This week" on every other day. */
export function weekLabel(sessions: Session[], now: number): string {
  const today = eveningDate(now);
  return weekday(today) === 0 && !evenings(sessions).has(today) ? "New week" : "This week";
}
/** "Tonight" from 17:00 to 03:59, "Today" from 04:00 to 16:59. */
export function dayLabel(now: number): "Tonight" | "Today" {
  const hour = new Date(now).getHours();
  return hour >= 17 || hour < DAY_START_HOUR ? "Tonight" : "Today";
}
/** The goal for `week`: the latest entry at or before it; 0 is no goal. */
export function goalFor(goals: Record<string, number>, week: string): number {
  const keys = Object.keys(goals)
    .filter((k) => k <= week)
    .sort();
  return keys.length ? goals[keys[keys.length - 1]] : 0;
}
