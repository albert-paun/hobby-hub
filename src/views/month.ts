// A month's summary (#/progress/yyyy-mm): its evenings and hours, what was
// built and finished, how skills moved, and records set.
import { api, motivationOf, type Activity, type Catalog, type Journal, type Session } from "../api";
import { fillBar } from "../components/progressBar";
import { journal } from "../journal";
import { learning } from "../learning";
import { durationText, eveningDate, evenings, goalFor, monthKey, monthTitle, weekKey } from "../motivation/calendar";
import { now } from "../motivation/clock";
import { setLine, setOf } from "../motivation/milestone";
import { builtIn, monthStats, sessionsIn } from "../motivation/months";
import { fallenKinds, records, recordText, type RecordKind } from "../motivation/records";
import { distanceText, levelAt, levelFraction, skillsBefore, skillsNow, skillsOf, type UnitsCtx } from "../motivation/skills";
import { href } from "../router";
import { clear, h } from "../ui/dom";
import { arrowLeft } from "../ui/icons";
import { builtCard } from "./progress";

/** Several sessions as one, for the units they added together. */
export function mergeSessions(list: Session[]): Session {
  const steps: Record<string, number> = {};
  for (const s of list) for (const [id, n] of Object.entries(s.steps)) steps[id] = (steps[id] ?? 0) + n;
  const all = (pick: (s: Session) => string[]) => [...new Set(list.flatMap(pick))];
  return {
    start: list[0]?.start ?? 0,
    end: list[list.length - 1]?.end ?? 0,
    active_min: list.reduce((n, s) => n + s.active_min, 0),
    active_by: {},
    steps,
    checks: list.reduce((n, s) => n + s.checks, 0),
    pages: all((s) => s.pages),
    finished: all((s) => s.finished),
    writing: all((s) => s.writing),
    built: all((s) => s.built),
    extras: all((s) => s.extras),
    extras_done: all((s) => s.extras_done),
  };
}
const monthOf = (s: Session) => monthKey(eveningDate(s.start));
/** Skill units at the start and the end of month `key`, by skill id. */
export function monthSkillUnits(key: string, catalog: Catalog, c: UnitsCtx): { from: Record<string, number>; to: Record<string, number> } {
  const sessions = c.journal.sessions;
  const sinceStart = sessions.filter((s) => monthOf(s) >= key);
  const afterEnd = sessions.filter((s) => monthOf(s) > key);
  return {
    from: skillsBefore(mergeSessions(sinceStart), catalog, c),
    to: afterEnd.length ? skillsBefore(mergeSessions(afterEnd), catalog, c) : skillsNow(catalog, c),
  };
}
/** Weeks whose goal was met by an evening in month `key`. */
export function goalsMetIn(j: Journal, key: string): number {
  const byWeek = new Map<string, string[]>();
  for (const d of [...evenings(j.sessions)].sort()) byWeek.set(weekKey(d), [...(byWeek.get(weekKey(d)) ?? []), d]);
  let met = 0;
  for (const [week, dates] of byWeek) {
    const goal = goalFor(j.goals, week);
    if (goal > 0 && dates.length >= goal && monthKey(dates[goal - 1]) === key) met += 1;
  }
  return met;
}
/**
 * Records set in month `key`, each at its value when the month ended: a
 * week that kept going after it passed the old best shows its final count.
 */
export function recordsSetIn(j: Journal, key: string): string[] {
  const inMonth = sessionsIn(j.sessions, key).sort((a, b) => a.start - b.start);
  const kinds = new Set<RecordKind>();
  for (const s of inMonth) for (const k of fallenKinds(j.sessions, s)) kinds.add(k);
  if (!kinds.size) return [];
  const end = inMonth[inMonth.length - 1].start;
  const atEnd = records(j.sessions.filter((s) => s.start <= end));
  return [...kinds].map((k) => `New record: ${recordText(k, atEnd)}`);
}

export async function renderMonth(root: HTMLElement, key: string): Promise<void> {
  const [catalog, view, , j, settings] = await Promise.all([
    api.getCatalog(),
    api.getProgress(),
    learning.load(),
    journal.fresh(),
    api.getSettings().catch(() => null),
  ]);
  // Opening the summary is what Home's month line waits for.
  void api
    .journalSeen("month", key)
    .then((next) => journal.set(next))
    .catch(() => {});
  const current = key === monthKey(eveningDate(now()));
  const title = `${monthTitle(key)}${current ? " so far" : ""}`;
  const stats = monthStats(j, key);
  const back = h("p", { class: "month-back" }, h("a", { class: "wb-back", href: href("progress") }, arrowLeft(), "Progress"));
  clear(root);
  if (stats.evenings === 0) {
    root.append(h("div", { class: "progress-page month-page" }, back, h("h1", {}, title), h("p", { class: "muted" }, `No evenings in ${monthTitle(key)}.`)));
    return;
  }
  const c = { learning: learning.get(), view, journal: j };
  const sections: HTMLElement[] = [];
  const numbers: [string, string][] = [
    ["Evenings", String(stats.evenings)],
    ["Time", durationText(stats.minutes)],
    ["Steps", String(stats.steps)],
    ["Pages", String(stats.pages)],
  ];
  sections.push(
    h(
      "div",
      { class: "month-numbers" },
      numbers.map(([label, value]) => h("div", { class: "month-number" }, h("span", { class: "month-value" }, value), h("span", { class: "month-label" }, label))),
    ),
  );
  const built = builtIn(j, key).sort((a, b) => b.created - a.created);
  if (built.length) {
    sections.push(h("section", { class: "progress-section" }, h("h2", {}, "Built"), h("div", { class: "built-grid" }, built.map((b) => builtCard(b, catalog, j)))));
  }
  const finishedIds = [...new Set(sessionsIn(j.sessions, key).flatMap((s) => s.finished))];
  const finished = finishedIds.map((id) => catalog.activities.find((a) => a.id === id)).filter((a): a is Activity => !!a);
  if (finished.length) {
    const sectionOf = (a: Activity) => catalog.sections.find((x) => x.id === a.section)?.title ?? a.section;
    sections.push(
      h(
        "section",
        { class: "progress-section" },
        h("h2", {}, "Finished"),
        h(
          "ul",
          { class: "month-finished" },
          finished.map((a) => {
            // "Coding · The Rust Book: 4 of 21 chapters finished"; only the section for a single with no set.
            const set = setOf(a, catalog, view);
            return h("li", {}, h("span", {}, a.title), h("span", { class: "muted" }, set ? `${sectionOf(a)} \u00b7 ${setLine(set)}` : sectionOf(a)));
          }),
        ),
      ),
    );
  }
  const units = monthSkillUnits(key, catalog, c);
  const moved = skillsOf(catalog).filter((s) => (units.to[s.id] ?? 0) > (units.from[s.id] ?? 0));
  if (moved.length) {
    sections.push(
      h(
        "section",
        { class: "progress-section" },
        h("h2", {}, "Skills"),
        h(
          "ul",
          { class: "month-skills" },
          moved.map((s) => {
            const from = levelAt(s, units.from[s.id] ?? 0);
            const to = levelAt(s, units.to[s.id] ?? 0);
            const text = to > from && from > 0 ? `level ${from} \u2192 level ${to}` : to > 0 ? `level ${to}` : (distanceText(s, units.to[s.id] ?? 0, to) ?? "");
            // A level reached this month shows the level it completed, full.
            const fraction = to > from ? 1 : levelFraction(s, units.to[s.id] ?? 0, to);
            return h("li", { class: "month-skill" }, h("span", { class: "month-skill-name" }, `${s.title}: ${text}`), fillBar(fraction, `${s.title} ${text}`));
          }),
        ),
      ),
    );
  }
  const recs = recordsSetIn(j, key);
  if (recs.length) {
    sections.push(h("section", { class: "progress-section" }, h("h2", {}, "Records"), h("ul", { class: "month-records" }, recs.map((r) => h("li", {}, r)))));
  }
  const goals = motivationOf(settings).weekly ? goalsMetIn(j, key) : 0;
  if (goals > 0) {
    sections.push(h("p", { class: "month-goals" }, `Weekly goal met: ${goals} ${goals === 1 ? "time" : "times"}`));
  }
  root.append(h("div", { class: "progress-page month-page" }, back, h("h1", {}, title), ...sections));
}
