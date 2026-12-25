// The Dock badge: a single 1 on the app icon while tonight's resume point
// waits (a set-up, unfinished activity) and today does not count as an
// evening yet. Never a growing number. Re-evaluated at start, when the app
// comes to the front, after work, when a setting changes, and at 04:00,
// when a new day starts.
import { api, motivationOf, PROGRESS_EVENT, type Catalog, type CourseManifest, type Journal, type Learning, type Motivation, type ProgressView } from "../api";
import { journal } from "../journal";
import { learning, loadContentIndex } from "../learning";
import { DAY_START_HOUR, eveningDate, evenings } from "./calendar";
import { now } from "./clock";
import { onAppFocusChange } from "./focus";
import { tonightPick } from "./tonight";

/** What the badge and the evening plan are computed from. */
export interface MotivationCtx {
  motivation: Motivation;
  catalog: Catalog;
  view: ProgressView;
  learning: Learning;
  index: CourseManifest[];
  journal: Journal;
  now: number;
}
/**
 * Reads everything the rules need. `fresh` reads journal.json again (the
 * evening plan); the badge uses the held copy, so a journal change never
 * makes it read the journal again.
 */
export async function loadMotivationCtx(opts: { fresh: boolean }): Promise<MotivationCtx> {
  const [catalog, view, settings, index, , j] = await Promise.all([
    api.getCatalog(),
    api.getProgress(),
    api.getSettings().catch(() => null),
    loadContentIndex(),
    learning.load(),
    opts.fresh ? journal.fresh() : journal.load().then(() => journal.get()),
  ]);
  return { motivation: motivationOf(settings), catalog, view, learning: learning.get(), index, journal: j, now: now() };
}
/** The switch is on, a resume point waits, and today is not an evening yet. */
export function dockBadge(ctx: Omit<MotivationCtx, "index">): boolean {
  if (!ctx.motivation.dock_badge) return false;
  const pick = tonightPick(ctx.catalog, ctx.view, ctx.learning);
  // A course's next part counts too: right after a chapter is finished the pick is the next one, not set up yet.
  if (!pick || pick.kind === "new") return false;
  return !evenings(ctx.journal.sessions).has(eveningDate(ctx.now));
}
/** Milliseconds from `ms` to the next local 04:00. */
export function untilDayStart(ms: number): number {
  const t = new Date(ms);
  const next = new Date(t.getFullYear(), t.getMonth(), t.getDate(), DAY_START_HOUR);
  if (next.getTime() <= ms) next.setDate(next.getDate() + 1);
  return next.getTime() - ms;
}

let shown: boolean | null = null;
let soon: ReturnType<typeof setTimeout> | null = null;
/** Evaluates the rule now and sets the badge when it changed (or always, with `force`); false on failure. */
export async function refreshBadge(force = false): Promise<boolean> {
  try {
    const show = dockBadge(await loadMotivationCtx({ fresh: false }));
    if (force || show !== shown) {
      await api.dockBadgeSet(show);
      shown = show;
    }
    return show;
  } catch {
    // The badge fails silent; the next event tries again.
    return false;
  }
}
/** After a work event: evaluated once 250 ms after the last call. */
export function refreshBadgeSoon(): void {
  if (soon) clearTimeout(soon);
  soon = setTimeout(() => {
    soon = null;
    void refreshBadge();
  }, 250);
}
/** Starts the badge; the returned function stops it. */
export function startBadge(): () => void {
  shown = null;
  let dayTimer: ReturnType<typeof setTimeout> | null = null;
  const armDay = () => {
    dayTimer = setTimeout(() => {
      void refreshBadge();
      armDay();
    }, untilDayStart(now()));
  };
  const offFocus = onAppFocusChange((focused) => {
    if (focused) void refreshBadge();
  });
  const offJournal = journal.onChange(refreshBadgeSoon);
  window.addEventListener(PROGRESS_EVENT, refreshBadgeSoon);
  armDay();
  void refreshBadge();
  return () => {
    offFocus();
    offJournal();
    window.removeEventListener(PROGRESS_EVENT, refreshBadgeSoon);
    if (dayTimer) clearTimeout(dayTimer);
    if (soon) clearTimeout(soon);
    soon = null;
  };
}
