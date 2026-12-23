// Personal records from the session log. The log is append-only, so a
// record never goes down. Pure.
import type { Session } from "../api";
import { durationText, eveningDate, isWorking, mondayOf, shortDate, weekKey } from "./calendar";

export interface WeekRecord {
  week: string;
  /** The week's Monday, "yyyy-mm-dd". */
  monday: string;
  evenings: number;
  minutes: number;
}
export interface PagesRecord {
  pages: number;
  date: string;
}
export interface SessionRecord {
  minutes: number;
  date: string;
}
export interface Records {
  bestWeek: WeekRecord | null;
  mostPages: PagesRecord | null;
  longest: SessionRecord | null;
}
export type RecordKind = keyof Records;

/** Best week (most evenings, ties to more minutes), most pages in an evening, longest working session. */
export function records(sessions: Session[]): Records {
  const working = sessions.filter(isWorking).sort((a, b) => a.start - b.start);
  const weeks = new Map<string, { dates: Set<string>; minutes: number; monday: string }>();
  const pages = new Map<string, number>();
  let longest: SessionRecord | null = null;
  for (const s of working) {
    const date = eveningDate(s.start);
    const key = weekKey(date);
    const w = weeks.get(key) ?? { dates: new Set<string>(), minutes: 0, monday: mondayOf(date) };
    w.dates.add(date);
    w.minutes += s.active_min;
    weeks.set(key, w);
    pages.set(date, (pages.get(date) ?? 0) + s.pages.length);
    if (s.active_min > 0 && (!longest || s.active_min > longest.minutes)) longest = { minutes: s.active_min, date };
  }
  let bestWeek: WeekRecord | null = null;
  for (const [week, w] of weeks) {
    const better = !bestWeek || w.dates.size > bestWeek.evenings || (w.dates.size === bestWeek.evenings && w.minutes > bestWeek.minutes);
    if (better) bestWeek = { week, monday: w.monday, evenings: w.dates.size, minutes: w.minutes };
  }
  let mostPages: PagesRecord | null = null;
  for (const [date, n] of pages) if (n > 0 && (!mostPages || n > mostPages.pages)) mostPages = { pages: n, date };
  return { bestWeek, mostPages, longest };
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
/** "best week (5 evenings)", for "New record: …". */
export function recordText(kind: RecordKind, r: Records): string {
  if (kind === "bestWeek") return `best week (${plural(r.bestWeek!.evenings, "evening", "evenings")})`;
  if (kind === "mostPages") return `most pages in an evening (${r.mostPages!.pages})`;
  return `longest working session (${durationText(r.longest!.minutes)})`;
}
/** The Progress page's rows: [label, value]. */
export function recordRows(r: Records): [string, string][] {
  const rows: [string, string][] = [];
  if (r.bestWeek) rows.push(["Best week", `${plural(r.bestWeek.evenings, "evening", "evenings")} \u00b7 week of ${shortDate(r.bestWeek.monday)}`]);
  if (r.mostPages) rows.push(["Most pages in an evening", `${r.mostPages.pages} \u00b7 ${shortDate(r.mostPages.date)}`]);
  if (r.longest) rows.push(["Longest working session", `${durationText(r.longest.minutes)} \u00b7 ${shortDate(r.longest.date)}`]);
  return rows;
}

/** A record `session` beat, with its "New record: …" text at that moment. */
export interface Fallen {
  kind: RecordKind;
  text: string;
}
/**
 * The records `session` beat. A record falls only when an earlier one
 * existed. The week and the evening are compared with other weeks and
 * evenings, and fall once, at the session that first passes them, so the
 * first week or evening never "beats" itself.
 */
export function fallen(sessions: Session[], session: Session): Fallen[] {
  const earlier = sessions.filter((s) => s.start < session.start);
  const upTo = [...earlier, session];
  const date = eveningDate(session.start);
  const week = weekKey(date);
  const out: Fallen[] = [];
  if (isWorking(session)) {
    const otherWeeks = records(earlier.filter((s) => weekKey(eveningDate(s.start)) !== week)).bestWeek?.evenings ?? 0;
    const thisWeek = (list: Session[]) => records(list.filter((s) => weekKey(eveningDate(s.start)) === week)).bestWeek?.evenings ?? 0;
    if (otherWeeks > 0 && thisWeek(earlier) <= otherWeeks && thisWeek(upTo) > otherWeeks) {
      out.push({ kind: "bestWeek", text: `New record: ${recordText("bestWeek", records(upTo))}` });
    }
    const otherEvenings = records(earlier.filter((s) => eveningDate(s.start) !== date)).mostPages?.pages ?? 0;
    const tonight = (list: Session[]) => records(list.filter((s) => eveningDate(s.start) === date)).mostPages?.pages ?? 0;
    if (otherEvenings > 0 && tonight(earlier) <= otherEvenings && tonight(upTo) > otherEvenings) {
      out.push({ kind: "mostPages", text: `New record: most pages in an evening (${tonight(upTo)})` });
    }
    const longest = records(earlier).longest?.minutes ?? 0;
    if (longest > 0 && session.active_min > longest) {
      out.push({ kind: "longest", text: `New record: ${recordText("longest", { bestWeek: null, mostPages: null, longest: { minutes: session.active_min, date } })}` });
    }
  }
  return out;
}
/** The records `session` beat, as "New record: …" texts. */
export function fallenRecords(sessions: Session[], session: Session): string[] {
  return fallen(sessions, session).map((f) => f.text);
}
/** The kinds of record `session` beat. */
export function fallenKinds(sessions: Session[], session: Session): RecordKind[] {
  return fallen(sessions, session).map((f) => f.kind);
}
