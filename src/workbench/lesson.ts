// The Lesson column: the current step as a fixed card, with that step's
// reading right under it. The header shows where the learner is (Step 3 of
// 7, one segment per step) and moves between steps without marking
// anything. The body is a bundled page in the reader, a web page in the
// native child webview, a link card for a web page that is not loaded, or
// the full steps list for activities without reading (bodyFor). This module
// is the only caller of the web pane commands, so a step change, a popover
// or hiding the column never reloads a page the learner is working in.
import { opensInBrowser } from "../browserHosts";
import {
  api as realApi,
  motivationOf,
  type Activity,
  type ActivityPatch,
  type ActivityState,
  type AiEvent,
  type BuiltEntry,
  type Catalog,
  type CheckResult,
  type CourseManifest,
  type ExtraDef,
  type ExtraState,
  type GuideStep,
  type Journal,
  type Learning,
  type Motivation,
  type PaneBounds,
  type ProgressView,
  type WebPaneEvent,
} from "../api";
import { continueButton } from "../components/activityCard";
import { segmentBar } from "../components/progressBar";
import { courseOf, partsOf } from "../courses";
import { courseUrl, resolveCourseUrl } from "../courseUrls";
import { journal as realJournal } from "../journal";
import { navigate } from "../router";
import { courseProgress, learning as realLearning, pageKey, rangeResume, stepPages } from "../learning";
import { eveningDate, goalFor, isWorking, weekEvenings, weekKey } from "../motivation/calendar";
import { now as clockNow } from "../motivation/clock";
import { rescheduleSoon } from "../motivation/evening";
import { isNear, milestoneText, nextMilestone, opensOnFinish, setLine, setOf } from "../motivation/milestone";
import { setWebViewVisible } from "../motivation/session";
import { extraKey, levelAt, skillLevel, skillUnits, skillsFed, distanceText, type UnitsCtx } from "../motivation/skills";
import { maybeReveal } from "../motivation/surprise";
import { errorText, h, type Child } from "../ui/dom";
import { book, check, chevronDown, chevronLeft, chevronRight, circle, externalLink, list, rotateCw } from "../ui/icons";
import { sound as realSound, type Cue } from "../ui/sound";
import { recentlyUnlocked, tryNextList } from "../views/home";
import { createReader as realCreateReader, pageLabel, type Reader, type ReaderOptions } from "./coursePane";
import { commandRow, stepText } from "./guide";

const ACTIVITYBAR = 48;
/** The Lesson never gets narrower than this, and the editor keeps this much too. */
export const LESSON_MIN = 360;
export const EDITOR_MIN = 360;
/** Starting shares of the workbench right of the activity bar. */
const READING_SHARE = 0.45;
const STEPS_SHARE = 0.34;
/** While a web view shows (Learn Git Branching, the Nand2Tetris IDE), unless the learner dragged the edge. */
const WEB_SHARE = 0.6;
const MAX_SHARE = 0.6;
const WIDTH_KEY = "hh.lesson.width";
const STEPS_WIDTH_KEY = "hh.lesson.width.steps";
const COLLAPSED_KEY = "hh.lesson.cardCollapsed";
/** The completion card previews this many newly open activities, then "N more on …". */
const COMPLETION_PREVIEWS = 2;
/** A web page still loading after this long gets the "has not loaded" notice. */
export const LOAD_TIMEOUT_MS = 20000;
const STOPPED = "stopped";

// ---- pure rules ----

/** The same page, ignoring the #fragment. */
export function sameUrl(a: string | null | undefined, b: string | null | undefined): boolean {
  return !!a && !!b && a.split("#")[0] === b.split("#")[0];
}

/** True when a step reads something or the activity names its reading (not rule R1). */
export function hasReading(activity: Activity): boolean {
  return activity.steps.some((s) => !!s.read) || !!activity.reading?.length;
}

/** What the Lesson body shows now, as bodyFor needs it. */
export interface ShownBody {
  body: "none" | "reader" | "web" | "card" | "steps";
  /** The reader's page, the URL the Lesson opened in the web view, or the link card's page. */
  url: string | null;
  /** The web view's page from its last `web-pane` event. */
  liveUrl: string | null;
  /** A web view hidden under the reader or a link card. */
  hiddenWeb: { openedUrl: string | null; liveUrl: string | null } | null;
}

export type BodyPlan =
  /** Keep what is shown, with an offer bar for `offer` when it is set. */
  | { kind: "keep"; offer: string | null }
  /** The reader at `url`: at its #anchor when it has one, else at the saved position. */
  | { kind: "reader"; url: string }
  | { kind: "card"; url: string }
  | { kind: "steps" };

/** A bundled page opens at its saved position rather than at an #anchor; a web page gets its link card. */
function planFor(url: string, l: Learning, index: CourseManifest[]): BodyPlan {
  const ref = resolveCourseUrl(index, url);
  if (!ref) return { kind: "card", url };
  return { kind: "reader", url: ref.anchor && l.pages[pageKey(ref.source, ref.page)] ? url.split("#")[0] : url };
}

/**
 * The body for step `step` (1-based), from what is `shown` (rules R1-R4 of
 * the design). `l` must hold visited_steps from before this step change, so
 * a first visit still scrolls to the step's #anchor. Never asks for the web
 * view to navigate: a web page the view does not show gets an offer bar or
 * a link card, and only the learner's Open here loads it.
 */
export function bodyFor(step: number, activity: Activity, shown: ShownBody, l: Learning, index: CourseManifest[]): BodyPlan {
  // R1: no reading at all.
  if (!hasReading(activity)) return shown.body === "none" ? { kind: "steps" } : { kind: "keep", offer: null };
  const s = activity.steps[step - 1];
  const state = l.activities[activity.id];
  const visited = state?.visited_steps.includes(step) ?? false;
  // R2: a bundled page holds nothing that can be lost, so the reader goes to it.
  if (s?.read && resolveCourseUrl(index, s.read)) {
    const target = (s.read_to ? rangeResume(s, state, l, index) : null) ?? s.read;
    const anchor = resolveCourseUrl(index, target)?.anchor;
    return { kind: "reader", url: anchor && !visited ? target : target.split("#")[0] };
  }
  // R3: a web page.
  if (s?.read) {
    const url = s.read;
    if (shown.body === "web" && (sameUrl(url, shown.url) || sameUrl(url, shown.liveUrl))) return { kind: "keep", offer: null };
    if (shown.hiddenWeb && (sameUrl(url, shown.hiddenWeb.openedUrl) || sameUrl(url, shown.hiddenWeb.liveUrl))) return { kind: "keep", offer: url };
    // A card holds nothing, so another page's card is replaced.
    if (shown.body === "card") return sameUrl(url, shown.url) ? { kind: "keep", offer: null } : { kind: "card", url };
    if (shown.body === "none") return { kind: "card", url };
    return { kind: "keep", offer: url };
  }
  // R4: no read, so the body stays as it is.
  if (shown.body !== "none") return { kind: "keep", offer: null };
  const earlier = activity.steps.slice(0, step - 1).reverse().find((x) => x.read)?.read;
  const later = activity.steps.slice(step).find((x) => x.read)?.read;
  const first = activity.reading?.[0];
  const m = first ? index.find((x) => x.id === first.source) : undefined;
  const fromReading = m && first ? courseUrl(m, first.from) : null;
  const url = [state?.last_url, earlier, later, fromReading].find((u): u is string => !!u);
  return url ? planFor(url, l, index) : { kind: "steps" };
}

/** Activities locked in `before` and open in `after`, in catalog order. */
export function newlyUnlocked(before: ProgressView, after: ProgressView, catalog: Catalog): Activity[] {
  return catalog.activities.filter((a) => after.unlocked.includes(a.id) && !before.unlocked.includes(a.id));
}
/** What the completion card needs: the progress before and after Mark done. */
export interface Completion {
  before: ProgressView;
  after: ProgressView;
  catalog: Catalog;
  sectionTitle: string;
}
export type PrimaryAction = "check" | "next" | "done-next" | "mark-done" | "finished";
export type QuietAction = "skip" | "mark-done" | null;

/** The step card's buttons (the action table of the design). Finishing is never gated. */
export function stepActions(step: number, total: number, hasCheck: boolean, done: boolean, activityDone: boolean): { primary: PrimaryAction; quiet: QuietAction } {
  if (activityDone) return { primary: "finished", quiet: null };
  const last = step === total;
  if (last) return hasCheck && !done ? { primary: "check", quiet: "mark-done" } : { primary: "mark-done", quiet: null };
  if (hasCheck) return done ? { primary: "next", quiet: null } : { primary: "check", quiet: "skip" };
  return done ? { primary: "next", quiet: null } : { primary: "done-next", quiet: null };
}

/** True when the file column and the Lesson cannot both fit next to the editor. */
export function isNarrow(W: number, E: number): boolean {
  return W > 0 && W < ACTIVITYBAR + E + LESSON_MIN + EDITOR_MIN;
}

/**
 * The Lesson's displayed width: the learner's stored fraction of W, else
 * the starting share (60% while a web view shows), clamped so the Lesson
 * keeps 360 px and the editor keeps 360 px next to a file column E wide.
 */
export function lessonWidth(W: number, E: number, o: { stored: number | null; web: boolean; steps: boolean }): number {
  const desired = o.stored !== null ? o.stored * W : (W - ACTIVITYBAR) * (o.web ? WEB_SHARE : o.steps ? STEPS_SHARE : READING_SHARE);
  const max = Math.min(MAX_SHARE * W, W - ACTIVITYBAR - E - EDITOR_MIN);
  return Math.round(Math.max(LESSON_MIN, Math.min(max, desired)));
}

// ---- the check runner ----

export interface AiState {
  running: boolean;
  /** Claude's latest progress line while it runs. */
  live: string;
  text: string | null;
  codeRemoved: boolean;
  error: string | null;
}
/** The last check of a step this session. */
export interface CheckOutcome {
  result: CheckResult | null;
  /** Why the check did not start (a file is not saved). */
  blocked: string | null;
  error: string | null;
  stopped: boolean;
  ai: AiState | null;
}
export interface CheckApi {
  runCheck: typeof realApi.runCheck;
  aiCheck: typeof realApi.aiCheck;
  aiCancel: typeof realApi.aiCancel;
}
export interface CheckRunner {
  running(): { step: number; kind: "check" | "claude" } | null;
  outcome(step: number): CheckOutcome | undefined;
  run(step: number): Promise<void>;
  askClaude(step: number): Promise<void>;
  stop(): void;
  onChange(cb: () => void): () => void;
  dispose(): void;
}
const outcomeOf = (o: Partial<CheckOutcome>): CheckOutcome => ({ result: null, blocked: null, error: null, stopped: false, ai: null, ...o });

/**
 * The one owner of check state in a workbench: what runs (one check or
 * Claude run at a time) and each step's last result. The step card and the
 * Check tab both render it and call it.
 */
export function createCheckRunner(
  api: CheckApi,
  o: { activityId: string; flush: () => Promise<string | null>; onPassed: (step: number) => void },
): CheckRunner {
  let running: { step: number; kind: "check" | "claude"; runId: string } | null = null;
  const results = new Map<number, CheckOutcome>();
  const listeners = new Set<() => void>();
  let disposed = false;
  const emit = () => {
    if (!disposed) for (const cb of [...listeners]) cb();
  };
  return {
    running: () => (running ? { step: running.step, kind: running.kind } : null),
    outcome: (step) => results.get(step),
    async run(step) {
      if (running || disposed) return;
      const runId = crypto.randomUUID();
      running = { step, kind: "check", runId };
      results.delete(step);
      emit();
      try {
        const blocked = await o.flush();
        if (blocked !== null) {
          results.set(step, outcomeOf({ blocked }));
          return;
        }
        const result = await api.runCheck(o.activityId, step, runId);
        if (disposed) return;
        if (result.passed) o.onPassed(step);
        results.set(step, outcomeOf({ result }));
      } catch (e) {
        const msg = errorText(e);
        results.set(step, msg === STOPPED ? outcomeOf({ stopped: true }) : outcomeOf({ error: msg }));
      } finally {
        if (running?.runId === runId) running = null;
        emit();
      }
    },
    async askClaude(step) {
      const outcome = results.get(step);
      if (running || disposed || !outcome?.result) return;
      const result = outcome.result;
      const runId = crypto.randomUUID();
      running = { step, kind: "claude", runId };
      const ai: AiState = { running: true, live: "Claude is reading your files", text: null, codeRemoved: false, error: null };
      outcome.ai = ai;
      emit();
      const onEvent = (e: AiEvent) => {
        if (e.kind !== "progress") return;
        ai.live = e.line.trim();
        emit();
      };
      try {
        const feedback = await api.aiCheck(o.activityId, step, result, runId, onEvent);
        ai.text = feedback.text;
        ai.codeRemoved = feedback.code_removed;
      } catch (e) {
        const msg = errorText(e);
        // Stopped: the Ask button comes back.
        if (msg === STOPPED) outcome.ai = null;
        else ai.error = msg;
      } finally {
        ai.running = false;
        if (running?.runId === runId) running = null;
        emit();
      }
    },
    stop() {
      if (running) void api.aiCancel(running.runId).catch(() => {});
    },
    onChange(cb) {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    dispose() {
      if (running) void api.aiCancel(running.runId).catch(() => {});
      disposed = true;
      listeners.clear();
    },
  };
}

// ---- the Lesson ----

export interface LessonApi extends CheckApi {
  webPaneOpen: typeof realApi.webPaneOpen;
  webPaneShow: typeof realApi.webPaneShow;
  webPaneHide: typeof realApi.webPaneHide;
  webPaneBounds: typeof realApi.webPaneBounds;
  webPaneBack: typeof realApi.webPaneBack;
  webPaneReload: typeof realApi.webPaneReload;
  webPaneClose: typeof realApi.webPaneClose;
  onWebPane: typeof realApi.onWebPane;
  openLink: typeof realApi.openLink;
}
/** The learning client's part the Lesson uses (src/learning.ts). */
export interface LessonLearning {
  get(): Learning;
  activity(id: string): ActivityState | undefined;
  setActivity(id: string, patch: ActivityPatch): void;
}

/** The motivation system's parts the Lesson uses; tests pass fakes. */
export interface LessonMotivation {
  journal: { get(): Journal; fresh(): Promise<Journal>; set(j: Journal): Journal; refreshSoon(): void };
  revealExtra(activity: string, extra: string): Promise<ExtraState>;
  extraDone(activity: string, extra: string, done: boolean): Promise<ExtraState>;
  skillFloor(levels: Record<string, number>): Promise<Journal>;
  /** Settings › Motivation, read when needed so a change applies at once. */
  settings(): Promise<Motivation>;
  sound: { play(cue: Cue): unknown };
  rng(): number;
  now(): number;
  /** Sends pending learning patches, so Rust has logged the step before a reveal. */
  flushLearning(): Promise<unknown>;
  /** Whether the docs web view is on screen, for the active-minute clock. */
  webVisible(visible: boolean): void;
  pickPhoto(): Promise<string | null>;
  builtSetPhoto(key: string, path: string): Promise<BuiltEntry>;
  /** The resume point moved: schedule the evening prompt and badge again. */
  reschedule?(): void;
}
const realMotivation: LessonMotivation = {
  journal: realJournal,
  revealExtra: (a, e) => realApi.journalRevealExtra(a, e),
  extraDone: (a, e, done) => realApi.journalExtraDone(a, e, done),
  skillFloor: (levels) => realApi.journalSkillFloor(levels),
  settings: () => realApi.getSettings().then(motivationOf, () => motivationOf(null)),
  sound: realSound,
  rng: Math.random,
  now: clockNow,
  flushLearning: () => realLearning.flush(),
  webVisible: setWebViewVisible,
  pickPhoto: () => realApi.pickPhoto(),
  builtSetPhoto: (key, path) => realApi.builtSetPhoto(key, path),
  reschedule: rescheduleSoon,
};

export interface LessonOptions {
  activity: Activity;
  index: CourseManifest[];
  /** Step Run and Type buttons; the workbench runs them once every file is saved. */
  run: (command: string, newTerminal: boolean, enter: boolean) => void;
  /** Saves every file before a check: null when it may start, else why not. */
  flush: () => Promise<string | null>;
  /** Shows the bottom panel with the Check tab selected. */
  showCheck: () => void;
  isDone: () => boolean;
  /** The title bar's Mark done. */
  markDone: () => Promise<void>;
  setMessage: (text: string, isError?: boolean) => void;
  /** The workbench width W and the file column width E, in px (0 when closed). */
  workbenchWidth: () => number;
  fileWidth: () => number;
  api?: LessonApi;
  learning?: LessonLearning;
  createReader?: (host: HTMLElement, o: ReaderOptions) => Reader;
  /** The catalog and the progress now, for level and finish lines and surprises; without them those are left out. */
  catalog?: Catalog;
  view?: () => ProgressView;
  motivation?: LessonMotivation;
}

export interface Lesson {
  el: HTMLElement;
  runner: CheckRunner;
  /** True when a step has a check, so the workbench adds the Check tab. */
  hasChecks: boolean;
  /** Picks the body for the current step; call once the column is in the page. */
  start(): void;
  current(): number;
  go(step: number): void;
  next(): void;
  onStepChange(cb: () => void): void;
  setVisible(visible: boolean): void;
  isVisible(): boolean;
  /** Recomputes the width after the workbench or the file column changed. */
  relayout(): void;
  /** Redraws the header and card, after the title bar's Mark done. */
  refresh(): void;
  /**
   * Shows the completion card in the step card area, after Mark done
   * succeeded. It stays until Close, a step change or the activity is marked
   * not done again; it blocks nothing.
   */
  showCompletion(c: Completion): void;
  /** Something covers the Lesson (the pause sheet): the native web view hides, and shows again without a reload. */
  setOverlay(open: boolean): void;
  dispose(): void;
}

const rectOf = (el: HTMLElement): PaneBounds => {
  const r = el.getBoundingClientRect();
  return { x: r.left, y: r.top, width: r.width, height: r.height, viewportHeight: window.innerHeight };
};
const hostName = (url: string | null) => {
  try {
    return url ? new URL(url).hostname.replace(/^www\./, "") : "";
  } catch {
    return "";
  }
};
const iconButton = (label: string, icon: SVGSVGElement, onclick: () => void, cls = "") =>
  h("button", { class: `icon-btn ${cls}`.trim(), "aria-label": label, title: label, onclick }, icon);
/** The nodes among `kids`, for replaceChildren. */
const nodes = (...kids: (Node | string | null | false | undefined)[]) => kids.filter((k): k is Node | string => !!k);
/** The first line of a step text, for the step list and the collapsed card. */
const firstLine = (text: string, max = 80) => {
  const t = text.replace(/`/g, "");
  if (t.length <= max) return t;
  const cut = t.slice(0, max);
  const space = cut.lastIndexOf(" ");
  return `${(space > max / 2 ? cut.slice(0, space) : cut).replace(/[.,;:]$/, "")}\u2026`;
};

/** The lines under the step card's status after a pass or Done · next step. */
interface Feedback {
  /** The step the lines are shown on. */
  step: number;
  /** A level reached, else the nearest milestone when it is 3 steps or fewer away. */
  first: { kind: "level" | "finish"; text: string } | null;
  /** A revealed extra; it takes the Next line's place. */
  surprise: ExtraDef | null;
  next: string | null;
  /** performance.now() when each line appeared, for the one-time fade. */
  at: number;
  surpriseAt: number;
}
/** A new line fades in (200 ms); later redraws within this window keep the animation. */
const FRESH_MS = 200;
/** The reveal tone starts this long after the pass tone. */
const CUE_GAP_MS = 220;
/** Weeks whose goal-met tone played this app session, so it plays once. */
const goalCued = new Set<string>();
const fresh = (at: number) => at > 0 && performance.now() - at < FRESH_MS;

export function createLesson(o: LessonOptions): Lesson {
  const api = o.api ?? realApi;
  const mot = o.motivation ?? realMotivation;
  const learning = o.learning ?? realLearning;
  const makeReader = o.createReader ?? realCreateReader;
  const { activity, index } = o;
  const id = activity.id;
  const total = activity.steps.length;
  const stepsKind = !hasReading(activity);
  const hasChecks = activity.steps.some((s) => !!s.check);
  let disposed = false;
  let started = false;
  let current = courseProgress(activity, learning.get(), index).currentStep;
  let visible = true;
  let collapsed = localStorage.getItem(COLLAPSED_KEY) === "1";
  let completion: Completion | null = null;
  const stepListeners: (() => void)[] = [];
  /** The pause sheet covers the window: the native view stays hidden. */
  let overlay = false;
  let feedback: Feedback | null = null;
  /** A revealed bonus extra shown in the card in place of the step. */
  let extraOpen: ExtraDef | null = null;
  /** Steps whose done mark was removed here: marking one again is no new completion. */
  const removed = new Set<number>();
  /** When each step's check last passed, for the one-time check stroke draw. */
  const passedAt = new Map<number, number>();
  let completionAt = 0;

  // Body state.
  let body: ShownBody["body"] = "none";
  let cardUrl: string | null = null;
  let offer: string | null = null;
  const web = { exists: false, openedUrl: null as string | null, liveUrl: null as string | null, title: "", loading: false, failed: false };
  /** The native view is shown on screen right now. */
  let native = false;
  let popover: { kind: "steps" | "docs"; trigger: HTMLElement } | null = null;
  /** The card's primary action is drawn quiet, because a link card shows below it. */
  let cardQuiet = false;

  const doneSteps = () => new Set(learning.activity(id)?.done_steps ?? []);
  const setActivity = (patch: ActivityPatch) => learning.setActivity(id, patch);
  const fail = (e: unknown) => o.setMessage(errorText(e), true);

  // ---- levels, finish lines and surprises ----
  const unitsCtx = (): UnitsCtx | null => {
    const view = o.view?.();
    return view ? { learning: learning.get(), view, journal: mot.journal.get() } : null;
  };
  /** The shown and the computed level of each skill this activity feeds. */
  const levelsNow = (view?: ProgressView): Map<string, { level: number; computed: number }> => {
    const out = new Map<string, { level: number; computed: number }>();
    const c = o.catalog;
    const u = unitsCtx();
    if (!c || !u) return out;
    const ctx = view ? { ...u, view } : u;
    for (const s of skillsFed(activity, c)) {
      const units = skillUnits(s, c, ctx);
      out.set(s.id, { level: skillLevel(s, units, ctx.journal), computed: levelAt(s, units) });
    }
    return out;
  };
  /** New highs go to journal.skill_floor, so a level never falls. */
  const reportHighs = (levels: Map<string, { computed: number }>) => {
    const floor = mot.journal.get().skill_floor;
    const highs = Object.fromEntries([...levels].filter(([sid, l]) => l.computed > (floor[sid] ?? 0)).map(([sid, l]) => [sid, l.computed]));
    if (Object.keys(highs).length === 0) return;
    void Promise.resolve()
      .then(() => mot.skillFloor(highs))
      .then((j) => mot.journal.set(j))
      .catch(() => {});
  };
  const skillTitle = (sid: string) => o.catalog?.skills?.find((s) => s.id === sid)?.title ?? sid;
  /** The finish line: the nearest milestone, on the card only when it is 3 steps or fewer away. */
  const finishLine = (): string | null => {
    const c = o.catalog;
    const u = unitsCtx();
    if (!c || !u) return null;
    const m = nextMilestone(activity, c, u);
    if (!isNear(m)) return null;
    return milestoneText(m, { inCard: true, opens: m.kind === "skill" ? null : (opensOnFinish(activity, c, u.view)[0] ?? null) });
  };
  /**
   * After step `step` was completed (a pass, Done · next step or the done
   * mark): the lines under the status, the segment's fill and scale, the
   * tone, and now and then a surprise.
   */
  function completed(step: number, how: "pass" | "next" | "mark", before: Map<string, { level: number }>, newly: boolean): void {
    const after = levelsNow();
    const reached = [...after].find(([sid, l]) => l.level > (before.get(sid)?.level ?? 0));
    const finish = reached ? null : finishLine();
    const first: Feedback["first"] = reached
      ? { kind: "level", text: `${skillTitle(reached[0])} \u00b7 level ${reached[1].level}` }
      : finish
        ? { kind: "finish", text: finish }
        : null;
    // The lines go under the card shown now. Done · next step has already
    // moved it on, so it names nothing further.
    const shownOn = current;
    const next = how !== "next" && step === current && step < total ? `Next: ${firstLine(activity.steps[step].text)}` : null;
    feedback = { step: shownOn, first, surprise: null, next, at: performance.now(), surpriseAt: 0 };
    reportHighs(after);
    mot.journal.refreshSoon();
    mot.reschedule?.();
    void Promise.resolve(mot.sound.play("pass")).catch(() => {});
    const passAt = performance.now();
    void afterwards(step, shownOn, newly && !removed.has(step), !!reached).then((cue) => {
      if (!cue || disposed) return;
      // The reveal tone follows the pass tone instead of sounding over it.
      setTimeout(() => void Promise.resolve(mot.sound.play("reveal")).catch(() => {}), Math.max(0, CUE_GAP_MS - (performance.now() - passAt)));
    });
  }
  /** The segment of `step` fills and scales once (the header was just drawn). */
  const popSegment = (step: number) => header.querySelector(`.seg[data-step="${step}"]`)?.classList.add("seg-pop");
  /** True when the open session is the evening that met this week's goal. */
  const goalJustMet = (j: Journal): string | null => {
    const sessions = [...j.sessions].sort((a, b) => a.start - b.start);
    const last = sessions.pop();
    if (!last || !isWorking(last)) return null;
    const week = weekKey(eveningDate(last.start));
    const goal = goalFor(j.goals, week);
    if (goal <= 0 || goalCued.has(week)) return null;
    return weekEvenings(sessions, week) < goal && weekEvenings([...sessions, last], week) >= goal ? week : null;
  };
  /**
   * After a completed step, with the journal read again: maybe a surprise
   * (never on the final Mark done), and whether the reveal tone plays: for
   * a surprise shown, a level reached, or the weekly goal met.
   */
  async function afterwards(step: number, shownOn: number, mayReveal: boolean, levelReached: boolean): Promise<boolean> {
    if (!o.view) return levelReached;
    try {
      const m = await mot.settings();
      if (disposed) return false;
      await mot.flushLearning();
      const j = await mot.journal.fresh();
      let cue = levelReached;
      if (m.weekly) {
        const week = goalJustMet(j);
        if (week) {
          goalCued.add(week);
          cue = true;
        }
      }
      if (!mayReveal || !m.surprises || !activity.extras?.length) return cue;
      const view = o.view();
      const offered = new Set(o.catalog ? [...tryNextList(o.catalog, view), ...recentlyUnlocked(o.catalog, view)].map((a) => a.id) : []);
      const e = maybeReveal({ activity, step, journal: j, view, learning: learning.get(), motivation: m, now: mot.now(), offered }, mot.rng);
      if (!e || disposed) return cue;
      const state = await mot.revealExtra(id, e.id);
      const held = mot.journal.get();
      mot.journal.set({ ...held, extras: { ...held.extras, [extraKey(activity, e.id)]: state }, surprise: { since: 0 } });
      if (disposed || !feedback || feedback.step !== shownOn || current !== shownOn) return cue;
      feedback.surprise = e;
      feedback.surpriseAt = performance.now();
      drawCard();
      return true;
    } catch {
      // A surprise that cannot be stored is not shown; nothing depends on it.
      return levelReached;
    }
  }
  const runner = createCheckRunner(api, {
    activityId: id,
    flush: o.flush,
    onPassed: (step) => {
      const newly = !doneSteps().has(step);
      const before = levelsNow();
      if (newly) setActivity({ done_add: [step] });
      passedAt.set(step, performance.now());
      completed(step, "pass", before, newly);
      // The card is drawn when the runner reports the result.
      drawHeader();
      drawSteps();
      boundsNow();
      popSegment(step);
    },
  });

  // ---- elements ----
  const header = h("header", { class: "lesson-header" });
  const card = h("section", { class: "step-card" });
  const offerBar = h("div", { class: "offer-bar", hidden: true });
  const readerHost = h("div", { class: "lesson-reader", hidden: true });
  const webBar = h("header", { class: "cp-bar lesson-web-bar" });
  const webNotice = h("div", { class: "cp-notice", role: "status", hidden: true });
  const webHost = h("div", { class: "cp-web-host" });
  const webBox = h("div", { class: "lesson-web", hidden: true }, webBar, webNotice, webHost);
  const linkCard = h("div", { class: "link-card", hidden: true });
  const stepsList = h("ol", { class: "steps-list", hidden: true, "aria-label": "Steps" });
  const pop = h("div", { class: "lesson-popover", role: "dialog", hidden: true });
  const lessonBody = h("div", { class: "lesson-body" }, offerBar, readerHost, webBox, linkCard, stepsList);
  const handle = h("div", { class: "lesson-resize", role: "separator", "aria-orientation": "vertical", "aria-label": "Resize lesson" });
  const el = h("aside", { class: "lesson", "aria-label": "Lesson" }, header, card, lessonBody, pop, handle);

  const reader = makeReader(readerHost, {
    activity,
    index,
    onStatus: (m, e) => o.setMessage(m, e),
    onLink: (url) => void openDoc(url),
    webHost: () => (web.exists && body !== "web" ? hostName(web.liveUrl ?? web.openedUrl) : null),
    onBackToWeb: () => void backToWeb(),
    onBackToSteps: stepsKind ? () => setBody("steps") : undefined,
    onPage: () => markChips(),
  });

  // ---- width ----
  const storedFraction = (): number | null => {
    const v = parseFloat(localStorage.getItem(stepsKind ? STEPS_WIDTH_KEY : WIDTH_KEY) ?? "");
    return Number.isFinite(v) && v > 0 && v < 1 ? v : null;
  };
  const relayout = () => {
    const W = o.workbenchWidth();
    // Before layout there is nothing to fit.
    if (W <= 0) return;
    el.style.width = `${lessonWidth(W, o.fileWidth(), { stored: storedFraction(), web: body === "web", steps: stepsKind })}px`;
    boundsNow();
  };
  handle.addEventListener("pointerdown", (down: PointerEvent) => {
    down.preventDefault();
    const startX = down.clientX;
    const startWidth = el.getBoundingClientRect().width || parseFloat(el.style.width) || 0;
    let width = startWidth;
    const move = (ev: PointerEvent) => {
      const W = o.workbenchWidth();
      const max = Math.max(LESSON_MIN, Math.min(MAX_SHARE * W, W - ACTIVITYBAR - o.fileWidth() - EDITOR_MIN));
      width = Math.min(max, Math.max(LESSON_MIN, startWidth + ev.clientX - startX));
      el.style.width = `${Math.round(width)}px`;
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      const W = o.workbenchWidth();
      if (W > 0) localStorage.setItem(stepsKind ? STEPS_WIDTH_KEY : WIDTH_KEY, String(width / W));
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  });

  // ---- the web view ----
  const webWanted = () => body === "web" && web.exists && visible && popover === null && !overlay && !disposed;
  const boundsNow = () => {
    if (native && !disposed) api.webPaneBounds(rectOf(webHost)).catch(() => {});
  };
  let frame = 0;
  const scheduleBounds = () => {
    if (frame || !native) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      boundsNow();
    });
  };
  const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(scheduleBounds);
  observer?.observe(webHost);
  window.addEventListener("resize", scheduleBounds);

  /**
   * Hides the native view when DOM content has to show over its box, and
   * shows it again (webPaneShow, never a reload) when it may. With no view
   * left, the page's link card takes its place.
   */
  const syncNative = async (): Promise<void> => {
    if (native && !webWanted()) {
      native = false;
      mot.webVisible(false);
      api.webPaneHide().catch(() => {});
      return;
    }
    if (native || !webWanted()) return;
    native = true;
    mot.webVisible(true);
    let ok: boolean;
    try {
      ok = await api.webPaneShow(rectOf(webHost));
    } catch (e) {
      o.setMessage(`Couldn't show the page: ${errorText(e)}`, true);
      ok = false;
    }
    if (ok || disposed) return;
    native = false;
    mot.webVisible(false);
    web.exists = false;
    if (body === "web") showCard(web.openedUrl ?? "");
  };

  const drawWebBar = () => {
    const readerUrl = reader.url();
    const source = readerUrl ? resolveCourseUrl(index, readerUrl) : null;
    const m = source ? index.find((x) => x.id === source.source) : undefined;
    webBar.replaceChildren(
      iconButton("Back", chevronLeft(16), () => void api.webPaneBack().catch(fail), "cp-web-back"),
      ...(m ? [iconButton(`Back to ${m.short_title}`, book(16), () => setBody("reader"), "cp-to-reader")] : []),
      ...(stepsKind ? [h("button", { class: "btn btn-quiet cp-back-steps", onclick: () => setBody("steps") }, "Back to steps")] : []),
      h(
        "h2",
        { class: "cp-heading", title: web.liveUrl ?? web.openedUrl ?? "" },
        h("span", { class: "cp-source" }, hostName(web.liveUrl ?? web.openedUrl)),
        h("span", { class: "cp-page" }, web.failed ? "Not loaded" : web.loading ? "Loading..." : web.title),
      ),
      iconButton("Reload", rotateCw(16), () => void api.webPaneReload().catch(fail), "cp-reload"),
      iconButton("Open in browser", externalLink(16), () => void ((web.liveUrl ?? web.openedUrl) && api.openLink((web.liveUrl ?? web.openedUrl)!).catch(fail)), "cp-browser"),
    );
  };

  let loadTimer: ReturnType<typeof setTimeout> | null = null;
  const clearLoadTimer = () => {
    if (loadTimer) clearTimeout(loadTimer);
    loadTimer = null;
  };
  /** macOS reports no load failure, so a page that never finishes gets this notice. */
  const startLoadTimer = () => {
    clearLoadTimer();
    loadTimer = setTimeout(() => {
      loadTimer = null;
      if (disposed || !web.loading) return;
      web.failed = true;
      const url = web.liveUrl ?? web.openedUrl;
      webNotice.replaceChildren(
        h("span", {}, "This page has not loaded. Check your internet connection, or open it in your browser."),
        h(
          "span",
          { class: "cp-notice-actions" },
          h("button", { class: "btn btn-quiet cp-notice-reload", onclick: () => void api.webPaneReload().catch(fail) }, rotateCw(14), "Reload"),
          h("button", { class: "btn btn-quiet cp-notice-open", onclick: () => void (url && api.openLink(url).catch(fail)) }, externalLink(14), "Open in browser"),
        ),
      );
      webNotice.hidden = false;
      drawWebBar();
      boundsNow();
    }, LOAD_TIMEOUT_MS);
  };

  const onWebEvent = (e: WebPaneEvent) => {
    if (disposed) return;
    if (e.blocked) {
      const blocked = e.blocked;
      webNotice.replaceChildren(
        h("span", {}, `${hostName(blocked)} opens in your browser.`),
        h("button", { class: "btn btn-quiet cp-notice-open", onclick: () => void api.openLink(blocked).catch(fail) }, externalLink(14), "Open in browser"),
      );
      webNotice.hidden = false;
      boundsNow();
      return;
    }
    // Navigation inside the view changes only the live URL, not last_url.
    if (e.url) web.liveUrl = e.url;
    if (e.loading !== undefined) {
      web.loading = e.loading;
      const hadNotice = !webNotice.hidden;
      if (e.loading) {
        web.title = "";
        webNotice.hidden = true;
        startLoadTimer();
      } else {
        clearLoadTimer();
        // A late finish clears the "has not loaded" notice.
        if (web.failed) webNotice.hidden = true;
      }
      web.failed = false;
      if (hadNotice && webNotice.hidden) boundsNow();
    }
    if (e.title !== undefined) web.title = e.title;
    drawWebBar();
  };
  let listening = false;
  let unlisten: (() => void) | null = null;
  const listenOnce = async () => {
    if (listening) return;
    listening = true;
    try {
      const stop = await api.onWebPane(onWebEvent);
      if (disposed) stop();
      else unlisten = stop;
    } catch {
      // Without events the toolbar only lacks the page title.
    }
  };

  // ---- body states ----
  const showOnly = (which: "reader" | "web" | "card" | "steps" | "none") => {
    readerHost.hidden = which !== "reader";
    webBox.hidden = which !== "web";
    linkCard.hidden = which !== "card";
    stepsList.hidden = which !== "steps";
    // A link card holds the screen's primary button, so the card's turns quiet.
    if ((which === "card") !== cardQuiet) drawCard();
    markChips();
  };
  /** Switches the body; the web view is hidden or shown to match. */
  function setBody(next: "reader" | "steps" | "web"): void {
    if (body === "reader" && next !== "reader") reader.hide();
    body = next;
    showOnly(next);
    if (next === "reader") {
      const url = reader.url();
      if (url) void reader.show(url);
    }
    if (next === "steps") drawSteps();
    if (next === "web") drawWebBar();
    reader.refreshBar();
    relayout();
    void syncNative();
  }
  function showReader(url: string): void {
    if (body !== "reader") {
      body = "reader";
      showOnly("reader");
      relayout();
      void syncNative();
    }
    void reader.show(url).then(() => reader.refreshBar());
  }
  function showCard(url: string): void {
    if (body === "reader") reader.hide();
    body = "card";
    cardUrl = url;
    showOnly("card");
    const name = pageName(url);
    const browser = opensInBrowser(url);
    linkCard.replaceChildren(
      h("p", { class: "link-card-text" }, "This step uses ", h("em", {}, name), ` (${hostName(url)})`),
      h(
        "button",
        { class: "btn btn-primary link-open", onclick: () => void (browser ? api.openLink(url).catch(fail) : openWeb(url)) },
        browser ? [externalLink(14), "Open in browser"] : "Open here",
      ),
    );
    reader.refreshBar();
    relayout();
    void syncNative();
  }
  const pageName = (url: string) => activity.links.find((l) => sameUrl(l.url, url))?.label ?? hostName(url);

  /** Loads `url` in the web view. Only the learner's Open here, a Docs link and the web bar get here. */
  async function openWeb(url: string): Promise<void> {
    if (disposed) return;
    if (opensInBrowser(url)) {
      try {
        if ((await api.webPaneOpen(url, { x: 0, y: 0, width: 0, height: 0 })) === "browser") o.setMessage("Opened in your browser");
      } catch (e) {
        fail(e);
      }
      return;
    }
    const before = { body, cardUrl };
    if (body === "reader") reader.hide();
    body = "web";
    showOnly("web");
    web.openedUrl = url;
    web.liveUrl = null;
    web.title = "";
    web.loading = true;
    web.failed = false;
    webNotice.hidden = true;
    offer = null;
    drawOffer();
    drawWebBar();
    relayout();
    void listenOnce();
    let where: "pane" | "browser";
    try {
      where = await api.webPaneOpen(url, rectOf(webHost));
    } catch (e) {
      fail(e);
      restore(before);
      return;
    }
    if (disposed) return;
    if (where === "browser") {
      o.setMessage("Opened in your browser");
      restore(before);
      return;
    }
    web.exists = true;
    native = true;
    mot.webVisible(true);
    setActivity({ last_url: url });
    if (web.loading) startLoadTimer();
    reader.refreshBar();
    // A popover opened meanwhile, or the Lesson was hidden.
    void syncNative();
    scheduleBounds();
  }
  /** Back to how the body looked before a page went to the browser instead. */
  const restore = (before: { body: ShownBody["body"]; cardUrl: string | null }) => {
    if (before.body === "card" && before.cardUrl) showCard(before.cardUrl);
    else if (before.body === "reader" || before.body === "steps") setBody(before.body);
    else if (before.body === "web" && web.exists) setBody("web");
    else if (web.openedUrl) showCard(web.openedUrl);
  };
  /** Back to <host>: the hidden view as the learner left it. */
  async function backToWeb(): Promise<void> {
    if (!web.exists) return;
    offer = null;
    drawOffer();
    setBody("web");
  }
  /** A Docs link or a link in the reader text: bundled pages in the reader, others in the web view. */
  async function openDoc(url: string): Promise<void> {
    if (resolveCourseUrl(index, url)) {
      offer = null;
      drawOffer();
      showReader(url);
      closePopover();
      return;
    }
    // The web view is navigated next, so it is not shown again first.
    closePopover(false);
    await openWeb(url);
  }

  // ---- offer bar ----
  function drawOffer(): void {
    offerBar.hidden = offer === null;
    if (offer === null) {
      offerBar.replaceChildren();
      return;
    }
    const url = offer;
    const browser = opensInBrowser(url);
    offerBar.replaceChildren(
      ...nodes(
        h("span", { class: "offer-text" }, "This step uses ", h("em", {}, pageName(url))),
        !browser && h("button", { class: "btn btn-quiet offer-open", onclick: () => void offerOpen(url) }, "Open here"),
        h("button", { class: "btn btn-quiet offer-browser", onclick: () => void api.openLink(url).catch(fail) }, externalLink(14), "Open in browser"),
      ),
    );
  }
  async function offerOpen(url: string): Promise<void> {
    offer = null;
    drawOffer();
    // The hidden view already holds the page: show it, do not reload it.
    if (web.exists && body !== "web" && (sameUrl(url, web.openedUrl) || sameUrl(url, web.liveUrl))) {
      setBody("web");
      return;
    }
    await openWeb(url);
  }

  // ---- popovers ----
  function closePopover(sync = true): void {
    if (!popover) return;
    popover.trigger.setAttribute("aria-expanded", "false");
    popover = null;
    pop.hidden = true;
    pop.replaceChildren();
    if (sync) void syncNative();
  }
  function openPopover(kind: "steps" | "docs", trigger: HTMLElement, content: Child): void {
    if (popover?.kind === kind) {
      closePopover();
      return;
    }
    if (popover) closePopover();
    popover = { kind, trigger };
    trigger.setAttribute("aria-expanded", "true");
    pop.setAttribute("aria-label", kind === "steps" ? "Steps" : "Docs");
    pop.replaceChildren(h("div", { class: "lesson-popover-body" }, content));
    pop.hidden = false;
    // The native view draws over the DOM, so it hides while the popover is open.
    void syncNative();
  }
  const onDocPointer = (ev: Event) => {
    if (!popover) return;
    const t = ev.target as Node;
    if (pop.contains(t) || popover.trigger.contains(t)) return;
    closePopover();
  };
  const onKey = (ev: KeyboardEvent) => {
    if (ev.key === "Escape" && popover) closePopover();
  };
  document.addEventListener("pointerdown", onDocPointer, true);
  document.addEventListener("keydown", onKey);

  const stepListPopover = () => {
    const done = doneSteps();
    return h(
      "ol",
      { class: "step-pick-list" },
      activity.steps.flatMap((s, i) => [
        h(
          "li",
          {},
          h(
            "button",
            {
              class: `step-pick${done.has(i + 1) ? " done" : ""}`,
              "aria-current": i + 1 === current && !extraOpen ? "step" : null,
              onclick: () => go(i + 1),
            },
            h("span", { class: "step-pick-num" }, String(i + 1)),
            h("span", { class: "step-pick-text" }, firstLine(s.text)),
            done.has(i + 1) ? h("span", { class: "step-pick-mark", "aria-label": "Done" }, check(12)) : null,
          ),
        ),
        // Revealed bonus extras, under the step they follow.
        ...extrasAfter(i + 1).map((e) => {
          const extraDone = !!extraState(e)?.done;
          return h(
            "li",
            {},
            h(
              "button",
              { class: `step-pick step-pick-extra${extraDone ? " done" : ""}`, "aria-current": extraOpen?.id === e.id ? "step" : null, onclick: () => openExtra(e) },
              h("span", { class: "step-pick-num" }),
              h("span", { class: "step-pick-text" }, `Extra \u00b7 ${e.title}`),
              extraDone ? h("span", { class: "step-pick-mark", "aria-label": "Done" }, check(12)) : null,
            ),
          );
        }),
      ]),
    );
  };
  const docsPopover = () =>
    h(
      "ul",
      { class: "docs-list" },
      activity.links.map((l) =>
        h(
          "li",
          {},
          h(
            "button",
            { class: "docs-link", title: opensInBrowser(l.url) ? `${hostName(l.url)} opens in your browser` : l.url, onclick: () => void openDoc(l.url) },
            opensInBrowser(l.url) ? externalLink(12) : book(12),
            l.label,
          ),
        ),
      ),
    );

  // ---- header, card, steps list ----
  function drawHeader(): void {
    const stepButton = h(
      "button",
      { class: "btn btn-quiet lesson-step", "aria-haspopup": "dialog", "aria-expanded": String(popover?.kind === "steps"), title: "All steps" },
      `Step ${current} of ${total}`,
      chevronDown(14),
    );
    stepButton.addEventListener("click", () => openPopover("steps", stepButton, stepListPopover()));
    const segments = segmentBar(total, doneSteps(), current, { setup: true });
    segments.addEventListener("click", (ev) => {
      const n = Number((ev.target as HTMLElement).closest?.("[data-step]")?.getAttribute("data-step"));
      if (n) go(n);
    });
    const prev = iconButton(current > 1 ? `Go to step ${current - 1}` : "No earlier step", chevronLeft(16), () => go(current - 1), "lesson-prev");
    const next = iconButton(current < total ? `Go to step ${current + 1}` : "No later step", chevronRight(16), () => go(current + 1), "lesson-next");
    (prev as HTMLButtonElement).disabled = current <= 1;
    (next as HTMLButtonElement).disabled = current >= total;
    let docs: HTMLElement | null = null;
    if (activity.links.length > 0) {
      const d = h("button", { class: "btn btn-quiet lesson-docs", "aria-haspopup": "dialog", "aria-expanded": String(popover?.kind === "docs") }, list(14), "Docs");
      d.addEventListener("click", () => openPopover("docs", d, docsPopover()));
      docs = d;
    }
    header.replaceChildren(...nodes(stepButton, segments, prev, next, docs));
    if (popover) popover.trigger = (popover.kind === "steps" ? stepButton : docs) ?? popover.trigger;
  }

  /** The done mark: a toggle for a step without a check, a plain mark for a checked one. */
  const doneMark = (n: number, done: boolean) => {
    if (activity.steps[n - 1]?.check) {
      return h("span", { class: `step-mark${done ? " done" : ""}`, role: "img", "aria-label": done ? "Done" : "Not done" }, done ? check(14) : circle(12));
    }
    const label = done ? "Mark as not done" : "Mark as done";
    return h(
      "button",
      {
        class: `step-mark step-mark-toggle${done ? " done" : ""}`,
        "aria-label": label,
        title: label,
        "aria-pressed": String(done),
        onclick: () => {
          if (done) {
            removed.add(n);
            setActivity({ done_remove: [n] });
            draw();
            return;
          }
          const before = levelsNow();
          setActivity({ done_add: [n] });
          completed(n, "mark", before, true);
          draw();
          popSegment(n);
        },
      },
      done ? check(14) : circle(12),
    );
  };

  const markDoneLabel = `Mark done (+${activity.points} points)`;
  async function markActivityDone(): Promise<void> {
    const n = current;
    // A last step without a check is done with the activity.
    if (!activity.steps[n - 1]?.check && !doneSteps().has(n)) setActivity({ done_add: [n] });
    await o.markDone();
    draw();
  }
  function runAction(a: PrimaryAction | QuietAction): void {
    const n = current;
    switch (a) {
      case "check":
        o.showCheck();
        void runner.run(n);
        return;
      case "next":
      case "skip":
        go(n + 1);
        return;
      case "done-next": {
        const before = levelsNow();
        const newly = !doneSteps().has(n);
        setActivity({ done_add: [n] });
        go(n + 1);
        completed(n, "next", before, newly);
        draw();
        popSegment(n);
        return;
      }
      case "mark-done":
        void markActivityDone();
        return;
      default:
        return;
    }
  }
  const actionButton = (a: PrimaryAction | QuietAction, primary: boolean) => {
    if (!a) return null;
    if (a === "finished") return h("span", { class: "card-finished" }, check(14), "Finished");
    const text = { check: "Check", next: "Next step", "done-next": "Done \u00b7 next step", "mark-done": markDoneLabel, skip: "Skip for now" }[a];
    const b = h("button", { class: `btn ${primary ? "btn-primary" : "btn-quiet"} card-${a}`, onclick: () => runAction(a) }, text);
    if (a === "check") {
      const label = activity.steps[current - 1]?.check?.label;
      b.title = label ? `Check: ${label}` : "Check this step's result";
      b.disabled = runner.running() !== null;
    }
    return b;
  };
  const statusLine = (n: number) => {
    if (!activity.steps[n - 1]?.check) return null;
    const r = runner.running();
    const details = () => h("button", { class: "btn btn-quiet card-details", onclick: () => o.showCheck() }, "Show details");
    if (r?.step === n && r.kind === "check") {
      return h("p", { class: "card-status running" }, "Checking\u2026 ", h("button", { class: "btn btn-quiet card-stop", onclick: () => runner.stop() }, "Stop"));
    }
    const out = runner.outcome(n);
    if (!out) return null;
    if (out.result?.passed) return h("p", { class: `card-status passed${fresh(passedAt.get(n) ?? 0) ? " just-passed" : ""}` }, check(12), "Passed");
    if (out.result) return h("p", { class: "card-status failed" }, "Not yet \u00b7 ", details());
    if (out.blocked) return h("p", { class: "card-status failed" }, "Didn't start \u00b7 ", details());
    if (out.stopped) return h("p", { class: "card-status" }, "Stopped");
    return h("p", { class: "card-status failed" }, "Couldn't run \u00b7 ", details());
  };
  const rangeChips = (n: number) => {
    const s = activity.steps[n - 1];
    if (!s?.read_to) return null;
    const keys = stepPages(s, index);
    if (keys.length < 2) return null;
    return h(
      "div",
      { class: "range-chips", "aria-label": "Pages in this step" },
      keys.map((k) => {
        const [source, ...rest] = k.split("/");
        const page = rest.join("/");
        const m = index.find((x) => x.id === source)!;
        const entry = m.toc.find((t) => t.page === page);
        const read = !!learning.get().pages[k]?.read;
        return h(
          "button",
          {
            class: `range-chip${read ? " read" : ""}`,
            "data-url": courseUrl(m, page),
            title: entry ? pageLabel(m, entry) : page,
            onclick: () => showReader(courseUrl(m, page)),
          },
          entry?.number ?? entry?.title ?? page,
          read ? h("span", { class: "range-chip-mark", "aria-label": "Read" }, check(10)) : null,
        );
      }),
    );
  };

  /** Marks the chip of the page open in the reader. */
  function markChips(): void {
    const open = body === "reader" ? reader.url() : null;
    for (const chip of card.querySelectorAll<HTMLElement>(".range-chip")) {
      const now = open !== null && sameUrl(chip.dataset.url, open);
      chip.classList.toggle("current", now);
      if (now) chip.setAttribute("aria-current", "page");
      else chip.removeAttribute("aria-current");
    }
  }

  /** One line under the status: a surprise, with its action. */
  const surpriseRow = (e: ExtraDef, isFresh: boolean) => {
    const cls = `card-line card-surprise${isFresh ? " line-in" : ""}`;
    const text = (t: string) => h("span", { class: "card-line-text", title: t }, t);
    if (e.kind === "bonus") return h("p", { class: cls }, text(`Extra: ${e.title}`), h("button", { class: "btn btn-quiet card-extra-open", onclick: () => openExtra(e) }, "Open"));
    if (e.kind === "idea") return h("p", { class: cls }, text(`You can now build: ${e.title}`));
    const target = o.catalog?.activities.find((a) => a.id === e.activity);
    return h(
      "p",
      { class: cls },
      text(`${target?.title ?? e.title}: ${e.text}`),
      target ? h("button", { class: "btn btn-quiet card-extra-start", onclick: () => navigate("workbench", target.id) }, "Start") : null,
    );
  };
  /** At most two lines: the level or finish line, then the surprise or Next. */
  const feedbackLines = (n: number): HTMLElement[] => {
    if (!feedback || feedback.step !== n || completion) return [];
    const f = feedback;
    const line = (cls: string, text: string, isFresh: boolean) =>
      h("p", { class: `card-line ${cls}${isFresh ? " line-in" : ""}` }, h("span", { class: "card-line-text", title: text }, text));
    const rows: HTMLElement[] = [];
    if (f.first) rows.push(line(f.first.kind === "level" ? "card-level" : "card-finish", f.first.text, f.first.kind === "level" && fresh(f.at)));
    if (f.surprise) rows.push(surpriseRow(f.surprise, fresh(f.surpriseAt)));
    else if (f.next) rows.push(line("card-next", f.next, false));
    return rows;
  };
  const extraState = (e: ExtraDef) => mot.journal.get().extras[extraKey(activity, e.id)];
  /** Revealed bonus extras listed under step `n`. */
  const extrasAfter = (n: number) => (activity.extras ?? []).filter((e) => e.kind === "bonus" && e.after_step === n && !!extraState(e)?.revealed);
  /** Shows a bonus extra in the card, its reading through the body rules as a step with that read. */
  function openExtra(e: ExtraDef): void {
    extraOpen = e;
    closePopover();
    if (e.read) {
      const step: GuideStep = { text: e.text, command: null, new_terminal: false, read: e.read };
      apply(bodyFor(total + 1, { ...activity, steps: [...activity.steps, step] }, shownNow(), learning.get(), index));
    }
    draw();
  }
  function closeExtra(): void {
    extraOpen = null;
    apply(bodyFor(current, activity, shownNow(), learning.get(), index));
    draw();
  }
  function drawExtra(e: ExtraDef): void {
    const done = !!extraState(e)?.done;
    const label = done ? "Mark as not done" : "Mark as done";
    const toggle = () => {
      void mot
        .extraDone(id, e.id, !done)
        .then((state) => {
          const held = mot.journal.get();
          mot.journal.set({ ...held, extras: { ...held.extras, [extraKey(activity, e.id)]: state } });
          mot.journal.refreshSoon();
          if (state.done) void Promise.resolve(mot.sound.play("pass")).catch(() => {});
          draw();
        })
        .catch(fail);
    };
    const mark = h(
      "button",
      {
        class: `step-mark step-mark-toggle${done ? " done" : ""}`,
        "aria-label": label,
        title: label,
        "aria-pressed": String(done),
        onclick: toggle,
      },
      done ? check(14) : circle(12),
    );
    card.classList.remove("completion-shown", "collapsed");
    card.setAttribute("aria-label", `Extra: ${e.title}`);
    card.replaceChildren(
      h(
        "div",
        { class: "card-top" },
        mark,
        h("span", { class: "card-num card-extra-label" }, "Extra"),
        h("div", { class: "card-text" }, h("p", { class: "card-extra-title" }, e.title), h("p", { class: "card-extra-text" }, ...stepText(e.text))),
      ),
      h(
        "div",
        { class: "card-actions" },
        // Done like a step's; once done, the same quiet mark as a finished step.
        done ? h("span", { class: "card-finished card-extra-done" }, check(14), "Done") : h("button", { class: "btn btn-primary card-extra-mark", onclick: toggle }, "Done"),
        h("button", { class: "btn btn-quiet card-extra-back", onclick: closeExtra }, `Back to step ${current}`),
      ),
    );
  }

  const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
  /** One skill this activity feeds: a level reached by finishing it, else the one nearest its next level. */
  const completionSkill = (c: Completion): string | null => {
    const fed = skillsFed(activity, c.catalog);
    if (fed.length === 0) return null;
    const j = mot.journal.get();
    const l = learning.get();
    let nearest: { text: string; left: number } | null = null;
    for (const s of fed) {
      const before = skillLevel(s, skillUnits(s, c.catalog, { learning: l, view: c.before, journal: j }), j);
      const units = skillUnits(s, c.catalog, { learning: l, view: c.after, journal: j });
      const level = skillLevel(s, units, j);
      if (level > before) return `${s.title} \u00b7 level ${level}`;
      const next = s.levels[level];
      const left = next ? Math.max(1, next.at - units) : Number.POSITIVE_INFINITY;
      const distance = distanceText(s, units, level);
      if (!nearest || left < nearest.left) nearest = { text: distance ? `${s.title} \u00b7 ${distance}` : `${s.title} \u00b7 level ${level}`, left };
    }
    return nearest?.text ?? null;
  };
  /** "Built: Guessing game", with Add a photo when the catalog asks for one. */
  const builtLine = (): HTMLElement | null => {
    const title = activity.built?.title;
    if (!title || activity.built?.shelf === false) return null;
    const line = h("p", { class: "completion-built" }, `Built: ${title}`);
    if (activity.built?.ask === "photo") {
      const add = h("button", { class: "link-btn completion-photo" }, "Add a photo");
      add.addEventListener("click", () => {
        void mot
          .pickPhoto()
          .then(async (path) => {
            if (!path) return;
            await mot.builtSetPhoto(id, path);
            add.replaceWith(document.createTextNode("Photo added"));
            mot.journal.refreshSoon();
          })
          .catch(fail);
      });
      line.append(" \u00b7 ", add);
    }
    return line;
  };
  /**
   * "2 more on Coding" under the first previews, opening that section, or
   * "2 more on Coding and Homelab" when they are in two; null when none are left.
   */
  const moreOpen = (rest: Activity[], c: Completion): HTMLElement | null => {
    if (!rest.length) return null;
    const ids = [...new Set(rest.map((a) => a.section))];
    const titles = ids.map((id) => c.catalog.sections.find((x) => x.id === id)?.title ?? id);
    const where = titles.length > 1 ? `${titles.slice(0, -1).join(", ")} and ${titles[titles.length - 1]}` : titles[0];
    const text = `${rest.length} more on ${where}`;
    return h("p", { class: "completion-more" }, ids.length === 1 ? h("button", { class: "link-btn", onclick: () => navigate(ids[0]) }, text) : text);
  };
  function drawCompletion(c: Completion): void {
    const gained = c.after.points - c.before.points;
    // The part this one opens comes first (opensOnFinish's order), then catalog order.
    const opened = newlyUnlocked(c.before, c.after, c.catalog).sort((x, y) => Number(y.after === activity.id) - Number(x.after === activity.id));
    const p = courseProgress(activity, learning.get(), index);
    const did = [plural(p.stepsDone, "step"), p.pagesTotal > 0 ? plural(p.pagesRead, "page") : null].filter(Boolean).join(", ");
    const close = () => {
      completion = null;
      drawCard();
      boundsNow();
    };
    card.classList.remove("collapsed");
    // The completion is shown whole, without the step card's height cap.
    card.classList.add("completion-shown");
    card.setAttribute("aria-label", "Finished");
    const skill = completionSkill(c);
    const set = setOf(activity, c.catalog, c.after);
    const course = courseOf(activity, c.catalog);
    const parts = course ? partsOf(course, c.catalog) : [];
    // A course's last part carries the course's links; a single its own.
    const links = course ? (parts[parts.length - 1]?.id === activity.id ? (course.keep_going ?? []) : []) : (activity.keep_going ?? []);
    card.replaceChildren(
      h(
        "div",
        { class: `completion${fresh(completionAt) ? " completion-in" : ""}`, role: "status" },
        h("p", { class: "completion-title" }, check(14), `Finished: ${activity.title}`, gained > 0 ? ` \u00b7 +${gained} points (${c.after.points} total)` : null),
        builtLine(),
        skill ? h("p", { class: "completion-skill" }, skill) : null,
        set && set.total > 1 ? h("p", { class: "completion-set" }, setLine(set)) : null,
        opened.length > 0
          ? h(
              "div",
              { class: "completion-open" },
              h("p", { class: "completion-label" }, "Now open:"),
              h(
                "ul",
                { class: "completion-unlocks" },
                opened.slice(0, COMPLETION_PREVIEWS).map((a, i) =>
                  h(
                    "li",
                    { "data-id": a.id },
                    h(
                      "div",
                      { class: "completion-unlock-text" },
                      h("span", { class: "completion-unlock-title" }, a.title),
                      a.built?.summary ? h("span", { class: "completion-unlock-summary" }, `What you'll build: ${a.built.summary}`) : null,
                    ),
                    h("button", { class: `btn ${i === 0 ? "btn-primary" : "btn-quiet"} completion-start`, onclick: () => navigate("workbench", a.id) }, "Start"),
                  ),
                ),
              ),
              moreOpen(opened.slice(COMPLETION_PREVIEWS), c),
            )
          : null,
        links.length
          ? h(
              "p",
              { class: "completion-keep-going" },
              "Keep going: ",
              links.flatMap((link, i) => [i > 0 ? " \u00b7 " : null, continueButton(link, c.catalog)]),
            )
          : null,
        h("p", { class: "completion-did" }, `What you did: ${did}`),
        h(
          "div",
          { class: "card-actions" },
          h(
            "button",
            { class: "btn btn-quiet completion-back", onclick: () => (course ? navigate(course.section, course.id) : navigate(activity.section)) },
            `Back to ${course?.title ?? c.sectionTitle}`,
          ),
          h("button", { class: "btn btn-quiet completion-close", onclick: close }, "Close"),
        ),
      ),
    );
  }

  function drawCard(): void {
    cardQuiet = body === "card";
    if (completion && !o.isDone()) completion = null;
    if (completion) {
      drawCompletion(completion);
      return;
    }
    if (extraOpen) {
      drawExtra(extraOpen);
      return;
    }
    const n = current;
    const s = activity.steps[n - 1];
    if (!s) {
      card.replaceChildren();
      return;
    }
    const done = doneSteps().has(n);
    const { primary, quiet } = stepActions(n, total, !!s.check, done, o.isDone());
    card.classList.remove("completion-shown");
    card.classList.toggle("collapsed", collapsed);
    card.setAttribute("aria-label", `Step ${n}`);
    const toggle = iconButton(collapsed ? "Show the whole step" : "Fold the step to one line", collapsed ? chevronRight(14) : chevronDown(14), () => {
      collapsed = !collapsed;
      if (collapsed) localStorage.setItem(COLLAPSED_KEY, "1");
      else localStorage.removeItem(COLLAPSED_KEY);
      drawCard();
      drawSteps();
      boundsNow();
    }, "card-collapse");
    toggle.setAttribute("aria-expanded", String(!collapsed));
    card.replaceChildren(
      ...nodes(
        h("div", { class: "card-top" }, toggle, doneMark(n, done), h("span", { class: "card-num" }, String(n)), h("p", { class: "card-text" }, stepText(s.text))),
        !collapsed && s.command ? commandRow(s.command, s.new_terminal, o.run) : null,
        !collapsed ? rangeChips(n) : null,
        h("div", { class: "card-actions" }, actionButton(primary, !cardQuiet), !collapsed ? actionButton(quiet, false) : null),
        !collapsed ? statusLine(n) : null,
        ...(!collapsed ? feedbackLines(n) : []),
      ),
    );
    markChips();
  }

  function drawSteps(): void {
    if (body !== "steps") return;
    const done = doneSteps();
    stepsList.replaceChildren(
      ...activity.steps.map((s, i) => {
        const n = i + 1;
        // The open card already shows the current step whole, so its row keeps one line.
        const folded = n === current && !collapsed;
        return h(
          "li",
          {
            class: `steps-item${n === current ? " current" : ""}${folded ? " folded" : ""}${done.has(n) ? " done" : ""}`,
            "aria-current": n === current ? "step" : null,
          },
          h(
            "div",
            { class: "steps-head" },
            doneMark(n, done.has(n)),
            h("span", { class: "steps-num" }, String(n)),
            h("button", { class: "steps-text", onclick: () => go(n) }, stepText(s.text)),
          ),
          s.command && !folded ? commandRow(s.command, s.new_terminal, o.run) : null,
        );
      }),
    );
  }

  function draw(): void {
    if (disposed) return;
    drawHeader();
    drawCard();
    drawSteps();
    boundsNow();
  }
  runner.onChange(() => drawCard());

  // ---- steps ----
  function apply(plan: BodyPlan): void {
    switch (plan.kind) {
      case "reader":
        offer = null;
        showReader(plan.url);
        break;
      case "card":
        offer = null;
        showCard(plan.url);
        break;
      case "steps":
        offer = null;
        setBody("steps");
        break;
      case "keep":
        offer = plan.offer;
        break;
    }
    drawOffer();
  }
  const shownNow = (): ShownBody => ({
    body,
    url: body === "reader" ? reader.url() : body === "web" ? web.openedUrl : body === "card" ? cardUrl : null,
    liveUrl: web.liveUrl,
    hiddenWeb: web.exists && body !== "web" ? { openedUrl: web.openedUrl, liveUrl: web.liveUrl } : null,
  });
  /** Shows step `n`: the body rules see visited_steps from before, then the visit is recorded. */
  function enter(n: number): void {
    current = n;
    extraOpen = null;
    if (feedback && feedback.step !== n) feedback = null;
    apply(bodyFor(n, activity, shownNow(), learning.get(), index));
    const state = learning.activity(id);
    const patch: ActivityPatch = {};
    if (state?.current_step !== n) patch.current_step = n;
    if (!state?.visited_steps.includes(n)) patch.visited_add = [n];
    if (patch.current_step !== undefined || patch.visited_add) setActivity(patch);
    draw();
    for (const cb of stepListeners) cb();
  }
  function go(n: number): void {
    if (disposed || n < 1 || n > total) return;
    // The new step's body first, so a web view about to be covered is not shown in between.
    if (n !== current) completion = null;
    if (n !== current || !started) enter(n);
    else if (extraOpen) closeExtra();
    closePopover();
  }

  return {
    el,
    runner,
    hasChecks,
    start() {
      if (started || disposed) return;
      started = true;
      relayout();
      enter(current);
    },
    current: () => current,
    go,
    next: () => go(current + 1),
    onStepChange: (cb) => void stepListeners.push(cb),
    setVisible(v) {
      if (v === visible) return;
      visible = v;
      el.hidden = !v;
      if (!v) {
        closePopover();
        if (body === "reader") reader.hide();
      } else if (body === "reader") {
        const url = reader.url();
        if (url) void reader.show(url);
      }
      if (v) relayout();
      void syncNative();
    },
    isVisible: () => visible,
    relayout,
    refresh: draw,
    showCompletion(c) {
      completion = c;
      feedback = null;
      extraOpen = null;
      completionAt = performance.now();
      draw();
      reportHighs(levelsNow(c.after));
      mot.journal.refreshSoon();
      void Promise.resolve(mot.sound.play("finish")).catch(() => {});
    },
    setOverlay(open) {
      if (open === overlay) return;
      overlay = open;
      if (open) closePopover(false);
      void syncNative();
    },
    dispose() {
      disposed = true;
      reader.dispose();
      runner.dispose();
      clearLoadTimer();
      observer?.disconnect();
      window.removeEventListener("resize", scheduleBounds);
      document.removeEventListener("pointerdown", onDocPointer, true);
      document.removeEventListener("keydown", onKey);
      if (frame) cancelAnimationFrame(frame);
      unlisten?.();
      if (web.exists) api.webPaneClose().catch(() => {});
      mot.webVisible(false);
    },
  };
}
