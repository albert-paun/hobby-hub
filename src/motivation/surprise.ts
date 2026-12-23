// Occasional meaningful surprises: after a completed step, now and then one
// of the activity's authored extras (a bonus challenge, an idea, a related
// activity) is revealed. Never points; at most one an evening. Pure, with
// the random source injected.
import type { Activity, ExtraDef, Journal, Learning, Motivation, ProgressView } from "../api";
import { eveningDate } from "./calendar";
import { extraKey } from "./skills";

/** Completed steps since the last reveal that guarantee one. */
export const SURPRISE_SINCE = 5;
export const SURPRISE_CHANCE = 0.25;

export interface RevealCtx {
  activity: Activity;
  /** The step just completed, 1-based. */
  step: number;
  journal: Journal;
  view: ProgressView;
  learning: Learning;
  motivation: Motivation;
  now: number;
  /** The activity's final Mark done: the completion card is the peak there. */
  final?: boolean;
  /** A done mark toggled back on after removing it this session. */
  again?: boolean;
  /** Activities Home already offers (Try next, Now open): their reveals come last. */
  offered?: ReadonlySet<string>;
}

/**
 * Extras that could be revealed now: an activity Home already offers comes
 * after the rest, so a reveal is news where it can be; then lowest
 * after_step first, then catalog order.
 */
export function eligibleExtras(ctx: RevealCtx): ExtraDef[] {
  const { activity: a, journal: j, view } = ctx;
  const offered = (e: ExtraDef) => Number(e.kind === "activity" && !!ctx.offered?.has(e.activity ?? ""));
  return (a.extras ?? [])
    .map((e, i) => ({ e, i }))
    .filter(({ e }) => {
      if (j.extras[extraKey(a, e.id)]?.revealed) return false;
      if (e.after_step > ctx.step) return false;
      if (e.kind === "activity") {
        const target = e.activity ?? "";
        const started = target in view.progress.setup_done || view.progress.completed.includes(target) || !!ctx.learning.activities[target];
        return view.unlocked.includes(target) && !started;
      }
      return true;
    })
    .sort((x, y) => offered(x.e) - offered(y.e) || x.e.after_step - y.e.after_step || x.i - y.i)
    .map(({ e }) => e);
}
/** The newest reveal, ms since 1970, or 0. */
function lastReveal(j: Journal): number {
  return Object.values(j.extras).reduce((n, s) => Math.max(n, s.revealed || 0), 0);
}
/**
 * The extra to reveal after a completed step, or null: none with Surprises
 * off, on the final Mark done, on a mark toggled back on, or when one was
 * already revealed this evening (audit finding 33). Otherwise one when 5
 * steps have passed since the last, or with a 1 in 4 chance.
 */
export function maybeReveal(ctx: RevealCtx, rng: () => number = Math.random): ExtraDef | null {
  if (!ctx.motivation.surprises || ctx.final || ctx.again) return null;
  const last = lastReveal(ctx.journal);
  if (last > 0 && eveningDate(last) === eveningDate(ctx.now)) return null;
  const [first] = eligibleExtras(ctx);
  if (!first) return null;
  return ctx.journal.surprise.since >= SURPRISE_SINCE || rng() < SURPRISE_CHANCE ? first : null;
}
