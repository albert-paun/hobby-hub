// "Pause this session?": on a quit request in the middle of a working
// session, a sheet with the session's recap (the win first), the nearest
// milestone and the next step. Keep going is the default; Pause and quit
// leaves with one click; a second quit request leaves too. Asked once per
// session, again only after another step.
import { api, type Catalog, type CourseManifest, type Journal, type Learning, type Motivation, type ProgressView, type Session } from "../api";
import { journal } from "../journal";
import { learning } from "../learning";
import { navigate, parseRoute } from "../router";
import { h } from "../ui/dom";
import { setWorkbenchOverlay, workbenchGo } from "../workbench/lifecycle";
import { isWorking, sessionSteps } from "./calendar";
import { scheduleAtQuit } from "./evening";
import { openEveningSetting } from "./links";
import { buildRecapFor, recapView, SESSION_GAP_MS, type Recap } from "./recap";
import { tonightPick } from "./tonight";
export interface PauseCtx {
  motivation: Motivation;
  /** Every pending save succeeded. */
  saved: boolean;
  journal: Journal;
  catalog: Catalog;
  view: ProgressView;
  learning: Learning;
  index: CourseManifest[];
  now: number;
}
/** The newest session when it is still open (its last event at most 30 minutes ago). */
export function openSession(j: Journal, now: number): Session | null {
  const last = [...j.sessions].sort((a, b) => a.start - b.start).pop();
  if (!last) return null;
  return now - (last.end || last.start) <= SESSION_GAP_MS ? last : null;
}
/** journal_seen("pause", key): "<session start>:<steps in the session>". */
export const pauseKey = (s: Session) => `${s.start}:${sessionSteps(s)}`;
/** True when the stored answer covers `s`: the same session, and no step since. */
export function answered(j: Journal, s: Session): boolean {
  const m = /^(\d+):(\d+)$/.exec(j.seen.pause_answered ?? "");
  return !!m && Number(m[1]) === s.start && sessionSteps(s) <= Number(m[2]);
}
/**
 * The five conditions of the design: the switch is on, saving succeeded,
 * a working session is open, Tonight has a set-up resume point, and the
 * sheet was not answered in this session since its last step.
 */
export function shouldAskToPause(ctx: PauseCtx): boolean {
  if (!ctx.motivation.pause_prompt || !ctx.saved) return false;
  const s = openSession(ctx.journal, ctx.now);
  if (!s || !isWorking(s)) return false;
  const pick = tonightPick(ctx.catalog, ctx.view, ctx.learning);
  // A course's next part counts too: right after a chapter is finished the pick is the next one, not set up yet.
  if (!pick || pick.kind === "new") return false;
  return !answered(ctx.journal, s);
}
/** Opens `step` of `activity`: in the open workbench when it is that one, else through the workbench route. */
export async function openStep(activity: string, step: number): Promise<void> {
  if (workbenchGo(activity, step)) return;
  learning.setActivity(activity, { current_step: step });
  await learning.flush();
  navigate("workbench", activity);
}
export interface PauseSheet {
  el: HTMLElement;
  keepGoing(): void;
  /** Writes the answer and the recap as seen, then quits. */
  pauseAndQuit(): Promise<void>;
}
/** Shows the sheet in `app`; `onClose` runs when it goes, whichever way. */
export function showPauseSheet(app: HTMLElement, ctx: PauseCtx, onClose: () => void = () => {}): PauseSheet {
  const session = openSession(ctx.journal, ctx.now)!;
  const recap: Recap = buildRecapFor(session, ctx);
  const key = pauseKey(session);
  let closed = false;
  const remember = (j: Journal) => journal.set(j);
  const answer = () =>
    api
      .journalSeen("pause", key)
      .then(remember)
      .catch(() => {});
  const close = () => {
    if (closed) return false;
    closed = true;
    document.removeEventListener("keydown", onKey, true);
    backdrop.remove();
    setWorkbenchOverlay(false);
    onClose();
    return true;
  };
  const next = recap.next;
  const keepGoing = () => {
    if (!close()) return;
    void answer();
    // Home and Progress hold no work in progress, so keeping going means the work.
    const route = parseRoute(window.location.hash).name;
    if (next && (route === "home" || route === "progress")) void openStep(next.activity.id, next.step);
  };
  const toNext = () => {
    if (!next || !close()) return;
    void answer();
    void openStep(next.activity.id, next.step);
  };
  const remind = () => {
    if (!close()) return;
    void answer();
    openEveningSetting();
  };
  const pauseAndQuit = async () => {
    if (!close()) return;
    await Promise.all([answer(), api.journalSeen("recap", String(session.start)).then(remember, () => {})]);
    await scheduleAtQuit();
    await api.quitReady().catch(() => {});
  };
  // The one-time offer of an evening prompt, while it is off.
  const offer = !ctx.motivation.evening && !ctx.journal.seen.evening_offer && !!next;
  if (offer) void api.journalSeen("evening_offer", "").then(remember, () => {});
  const keep = h("button", { class: "btn btn-primary pause-keep", onclick: keepGoing }, "Keep going");
  const quit = h("button", { class: "btn btn-quiet pause-quit", onclick: () => void pauseAndQuit() }, "Pause and quit");
  const sheet = h(
    "div",
    { class: "pause-sheet", role: "alertdialog", "aria-modal": "true", "aria-labelledby": "pause-title" },
    h("h2", { class: "pause-title", id: "pause-title" }, "Pause this session?"),
    recapView(recap, { onNext: next ? toNext : null, offer: offer ? remind : null }),
    h("div", { class: "pause-actions" }, quit, keep),
  );
  const backdrop = h("div", { class: "pause-backdrop" }, sheet);
  const onKey = (ev: KeyboardEvent) => {
    if (ev.key === "Escape") {
      ev.preventDefault();
      ev.stopPropagation();
      keepGoing();
      return;
    }
    const buttons = [...sheet.querySelectorAll<HTMLButtonElement>("button")];
    const focused = document.activeElement instanceof HTMLButtonElement && buttons.includes(document.activeElement) ? document.activeElement : null;
    if (ev.key === "Enter") {
      ev.preventDefault();
      ev.stopPropagation();
      (focused ?? keep).click();
    } else if (ev.key === "Tab") {
      // Focus stays in the sheet.
      ev.preventDefault();
      const i = focused ? buttons.indexOf(focused) : -1;
      const n = buttons.length;
      buttons[(i + (ev.shiftKey ? -1 : 1) + n) % n]?.focus();
    }
  };
  document.addEventListener("keydown", onKey, true);
  app.append(backdrop);
  keep.focus();
  return { el: backdrop, keepGoing, pauseAndQuit };
}
