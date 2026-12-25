// The Tonight card at the top of Home: one activity, the exact step to
// resume, how long it takes and the one primary button. Below it, the week
// row or, on the first days of a month, last month's line.
import { api, type Activity, type ActivityState, type Catalog, type CourseManifest, type Journal, type Learning, type Motivation, type ProgressView, type Session } from "../api";
import { courseFraction, courseLabel, SETUP_DONE, stepsLabel } from "../components/activityCard";
import { fillBar } from "../components/progressBar";
import { journal } from "../journal";
import { courseProgress, learning, pageKey, rangeResume, stepPages } from "../learning";
import { resolveCourseUrl } from "../courseUrls";
import { navigate } from "../router";
import { clear, errorText, h } from "../ui/dom";
import { check, x } from "../ui/icons";
import { partOf, partShort } from "../courses";
import { continueList, continueOrder, cutText, tryNextList } from "../views/home";
import { dayLabel, eveningDate, goalFor, monthKey, monthName, previousMonth, weekDots, weekEvenings, weekKey, weekLabel } from "./calendar";
import { openEveningSetting } from "./links";
import { inSentence, isNear, milestoneText, nextMilestone } from "./milestone";
import { monthStats, type MonthStats } from "./months";
import { buildRecapFor, recapLine, recapView, unseenRecap } from "./recap";

/** Words per minute for the reading part of an estimate. */
export const READING_WPM = 230;
/** Minutes per step until 5 steps are logged. */
export const DEFAULT_STEP_MIN = 10;

export interface TonightPick {
  activity: Activity;
  /**
   * resume: set up, carry on; next-part: the current part of a started
   * course, not set up yet (the workbench sets it up quietly); new: from Try next.
   */
  kind: "resume" | "next-part" | "new";
  /** kind === "resume". */
  setUp: boolean;
}
/**
 * The newest of: each course in progress's current part (when unlocked) and
 * every set-up unfinished single; else the first of Try next; else none.
 * Newest by the activity's learning `updated`, or for a current part with no
 * learning state yet, its course's, so a chapter that just opened carries on
 * from the one just finished.
 */
export function tonightPick(catalog: Catalog, view: ProgressView, l: Learning): TonightPick | null {
  const going = continueOrder(continueList(catalog, view, l), l, catalog, view)[0];
  if (going) {
    const setUp = going.id in view.progress.setup_done;
    return { activity: going, kind: setUp ? "resume" : "next-part", setUp };
  }
  const next = tryNextList(catalog, view, l)[0];
  return next ? { activity: next, kind: "new", setUp: false } : null;
}
/** "start chapter 4 of The Rust Book", or null for a single. */
export function startPartText(a: Activity, catalog: Catalog): string | null {
  const p = partOf(a, catalog);
  const short = partShort(a, catalog);
  return p && short ? `start ${short} of ${p.course.title}` : null;
}
/** "Start chapter 4" for a part never opened, else null (a single, or a part with learning state). */
function startPart(a: Activity, catalog: Catalog, l: Learning): string | null {
  const short = partShort(a, catalog);
  return short && !l.activities[a.id] ? `Start ${short}` : null;
}
/**
 * Tonight's button: resume "Continue step 2" (or "Finish …"), but "Start
 * chapter 4" for a part with no learning state yet; next-part "Start
 * chapter 4"; new "Start {title}".
 */
export function pickButtonText(pick: TonightPick, at: ResumeAt, catalog: Catalog, l: Learning): string {
  const a = pick.activity;
  if (pick.kind === "new") return `Start ${inSentence(a.title)}`;
  if (pick.kind === "next-part") return `Start ${partShort(a, catalog) ?? inSentence(a.title)}`;
  return startPart(a, catalog, l) ?? (at.finish ? `Finish ${inSentence(a.title)}` : `Continue step ${at.step}`);
}
export interface ResumeAt {
  /** 1-based. */
  step: number;
  /** Every step is done but the activity is not finished. */
  finish: boolean;
}
/**
 * The stored step when it is not done; if it is done, the next one after it
 * that is not; otherwise the first not done; all done: the last, to finish.
 */
export function resumeStep(a: Activity, state: ActivityState | undefined): ResumeAt {
  const total = a.steps.length;
  const done = new Set(state?.done_steps ?? []);
  const stored = state?.current_step ?? 0;
  if (stored >= 1 && stored <= total) {
    if (!done.has(stored)) return { step: stored, finish: false };
    for (let n = stored + 1; n <= total; n++) if (!done.has(n)) return { step: n, finish: false };
  }
  for (let n = 1; n <= total; n++) if (!done.has(n)) return { step: n, finish: false };
  return { step: Math.max(1, total), finish: true };
}
/**
 * The learner's own minutes per step over the last 10 sessions that
 * completed a step, once 5 steps are logged; before that 10. Only minutes
 * with an activity count, so Writing time never changes it.
 */
export function minutesPerStep(sessions: Session[]): number {
  const recent = sessions.filter((s) => Object.values(s.steps).some((n) => n > 0)).slice(-10);
  const steps = recent.reduce((n, s) => n + Object.values(s.steps).reduce((m, v) => m + v, 0), 0);
  if (steps < 5) return DEFAULT_STEP_MIN;
  const minutes = recent.reduce((n, s) => n + Object.values(s.active_by).reduce((m, v) => m + v, 0), 0);
  return minutes / steps;
}
const words = (index: CourseManifest[], key: string) => {
  for (const m of index) for (const t of m.toc) if (pageKey(m.id, t.page) === key) return t.words ?? 0;
  return 0;
};
/**
 * Minutes for step `n`: the unread words of its bundled pages at 230 a
 * minute, plus the learner's minutes per step (none for a "Finished:"
 * step); to the nearest 5, from 5 to 90.
 */
export function estimateMinutes(n: number, a: Activity, l: Learning, index: CourseManifest[], j: Journal): number {
  const step = a.steps[n - 1];
  if (!step) return DEFAULT_STEP_MIN;
  const reading = stepPages(step, index).reduce((sum, key) => {
    const p = l.pages[key];
    const reached = p?.read ? 1 : (p?.max ?? 0);
    return sum + (words(index, key) * (1 - reached)) / READING_WPM;
  }, 0);
  const doing = /^Finished:/.test(step.text.trim()) ? 0 : minutesPerStep(j.sessions);
  return Math.min(90, Math.max(5, Math.round((reading + doing) / 5) * 5));
}
/** "about 15 min", "about 1 h 30 min". */
export function minutesText(min: number): string {
  if (min <= 60) return `about ${min} min`;
  const rest = min % 60;
  return rest ? `about ${Math.floor(min / 60)} h ${rest} min` : `about ${min / 60} h`;
}
/** The title of the page a step opens on, if it is bundled. */
function pageTitle(a: Activity, n: number, l: Learning, index: CourseManifest[]): string | null {
  const step = a.steps[n - 1];
  const url = step ? rangeResume(step, l.activities[a.id], l, index) : null;
  const ref = url ? resolveCourseUrl(index, url) : null;
  if (!ref) return null;
  const t = index.find((m) => m.id === ref.source)?.toc.find((e) => e.page === ref.page);
  return t ? (t.number ? `${t.number} ${t.title}` : t.title) : null;
}
/** "Opens 2 Programming a Guessing Game and src/main.rs at line 14", or null. */
export function opensTitle(page: string | null, at: { path: string; line: number } | null | undefined): string | null {
  const file = at ? `${at.path} at line ${at.line}` : null;
  if (page && file) return `Opens ${page} and ${file}`;
  if (page || file) return `Opens ${page ?? file}`;
  return null;
}

export interface TonightCtx {
  catalog: Catalog;
  view: ProgressView;
  learning: Learning;
  index: CourseManifest[];
  journal: Journal;
  motivation: Motivation;
  now: number;
  sectionTitle: (a: Activity) => string;
}

/** Last month's line, during the first 7 days of a month while its summary is unseen. */
export function monthDue(j: Journal, now: number): MonthStats | null {
  const today = eveningDate(now);
  if (Number(today.slice(8, 10)) > 7) return null;
  const key = previousMonth(monthKey(today));
  if (j.seen.months.includes(key)) return null;
  const stats = monthStats(j, key);
  return stats.evenings > 0 ? stats : null;
}
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
/** "Your November: 14 evenings · 3 things built" */
export function monthLineText(m: MonthStats): string {
  const parts = [plural(m.evenings, "evening", "evenings"), m.built > 0 ? `${plural(m.built, "thing", "things")} built` : null].filter(Boolean);
  return `Your ${monthName(m.key)}: ${parts.join(" \u00b7 ")}`;
}

/** A small popover inside the card, closed by Escape or a click outside it. */
function popover(card: HTMLElement, anchor: HTMLElement, content: HTMLElement, label: string): () => void {
  card.querySelector(".tonight-popover")?.dispatchEvent(new Event("hh-close"));
  const el = h("div", { class: "tonight-popover", role: "dialog", "aria-label": label }, content);
  el.style.top = `${anchor.offsetTop + anchor.offsetHeight + 6}px`;
  // Under its anchor's side of the card.
  if (anchor.offsetLeft > card.clientWidth / 2) Object.assign(el.style, { left: "auto", right: "12px" });
  const close = () => {
    el.remove();
    document.removeEventListener("pointerdown", outside, true);
    document.removeEventListener("keydown", onKey, true);
    anchor.setAttribute("aria-expanded", "false");
  };
  const outside = (ev: Event) => {
    if (!el.contains(ev.target as Node) && !anchor.contains(ev.target as Node)) close();
  };
  const onKey = (ev: KeyboardEvent) => {
    if (ev.key === "Escape") {
      ev.stopPropagation();
      close();
      anchor.focus();
    }
  };
  el.addEventListener("hh-close", close);
  document.addEventListener("pointerdown", outside, true);
  document.addEventListener("keydown", onKey, true);
  anchor.setAttribute("aria-expanded", "true");
  card.append(el);
  return close;
}

/** The week row: "This week", seven dots, the count and the goal. */
function weekRow(ctx: TonightCtx, card: HTMLElement, update: (j: Journal) => void): HTMLElement {
  const j = ctx.journal;
  const week = weekKey(eveningDate(ctx.now));
  const goal = goalFor(j.goals, week);
  const count = weekEvenings(j.sessions, week);
  const dots = weekDots(j.sessions, ctx.now);
  const met = goal > 0 && count >= goal;
  const countText = goal > 0 ? `${count} of ${plural(goal, "evening", "evenings")}` : count > 0 ? plural(count, "evening", "evenings") : "";
  const goalButton = h(
    "button",
    { class: `btn btn-quiet week-goal${met ? " is-met" : ""}`, "aria-haspopup": "dialog", "aria-expanded": "false", title: "Weekly goal" },
    goal > 0 ? [countText, met ? check(14) : null] : "Set a goal",
  );
  goalButton.addEventListener("click", () => {
    const status = h("p", { class: "goal-status", role: "status" });
    const choose = async (n: number) => {
      try {
        const next = await api.journalSetGoal(week, n);
        close();
        update(next);
      } catch (e) {
        status.textContent = errorText(e);
      }
    };
    const content = h(
      "div",
      { class: "goal-popover" },
      h("p", { class: "goal-title" }, "Evenings this week"),
      h(
        "div",
        { class: "segmented goal-choice", role: "group", "aria-label": "Evenings this week" },
        Array.from({ length: 7 }, (_, i) =>
          h("button", { class: "segment", "aria-pressed": String(goal === i + 1), onclick: () => void choose(i + 1) }, String(i + 1)),
        ),
      ),
      h("button", { class: "btn btn-quiet goal-none", "aria-pressed": String(goal === 0), onclick: () => void choose(0) }, "No goal"),
      status,
    );
    const close = popover(card, goalButton, content, "Weekly goal");
  });
  return h(
    "div",
    { class: "tonight-row tonight-week" },
    h("span", { class: "week-label" }, weekLabel(j.sessions, ctx.now)),
    h(
      "span",
      { class: "week-dots", role: "img", "aria-label": `${plural(count, "evening", "evenings")} this week` },
      dots.map((d) => h("span", { class: `week-dot${d.evening ? " evening" : ""}${d.today ? " today" : ""}`, title: d.date })),
    ),
    goal > 0 ? null : countText ? h("span", { class: "week-count" }, countText) : null,
    goalButton,
  );
}

/**
 * The card, or null when nothing is unlocked and unfinished. It redraws
 * itself after the goal changes or a line is closed.
 */
export function tonightCard(ctx: TonightCtx): HTMLElement | null {
  const pick = tonightPick(ctx.catalog, ctx.view, ctx.learning);
  if (!pick) return null;
  const card = h("section", { class: "card tonight", "aria-label": dayLabel(ctx.now) });
  // Once the recap row was shown on this visit, the month line waits for the next.
  let recapShown = false;
  let held = ctx.journal;
  /** Keeps `next` (also in the journal client) and draws again. */
  const update = (next: Journal) => {
    held = journal.set(next);
    draw();
  };
  /** Marks a line seen: drawn without it at once, saved in the background. */
  const seen = (kind: "recap" | "month", key: string, next: Journal) => {
    void api
      .journalSeen(kind, key)
      .then((j) => (held = journal.set(j)))
      .catch(() => {});
    update(next);
  };
  const draw = () => {
    const c: TonightCtx = { ...ctx, journal: held };
    clear(card);
    const a = pick.activity;
    const state = c.learning.activities[a.id];
    const at = resumeStep(a, state);
    const total = a.steps.length;
    const step = a.steps[at.step - 1];
    const minutes = minutesText(estimateMinutes(at.step, a, c.learning, c.index, c.journal));
    const rows: HTMLElement[] = [h("p", { class: "tonight-row tonight-label" }, dayLabel(c.now))];
    const session = unseenRecap(c.journal, c.now);
    if (session) {
      recapShown = true;
      const recap = buildRecapFor(session, c);
      const line = recapLine(recap);
      // The text sits in its own span: WebKit paints no find highlight on text that is a button's direct child.
      const open = h("button", { class: "tonight-recap-line", "aria-haspopup": "dialog", "aria-expanded": "false", title: line }, h("span", { class: "tonight-recap-text" }, line));
      open.addEventListener("click", () => {
        const offer = !c.motivation.evening && !held.seen.evening_offer && !!recap.next;
        if (offer) {
          held = { ...held, seen: { ...held.seen, evening_offer: true } };
          void api
            .journalSeen("evening_offer", "")
            .then((j) => (held = journal.set(j)))
            .catch(() => {});
        }
        popover(card, open, recapView(recap, { offer: offer ? openEveningSetting : null }), "Last session");
      });
      const close = h("button", {
        class: "icon-btn tonight-recap-close",
        "aria-label": "Close",
        title: "Close",
        onclick: () => seen("recap", String(session.start), { ...held, seen: { ...held.seen, recap_session: session.start } }),
      });
      close.append(x(14));
      rows.push(h("div", { class: "tonight-row tonight-recap" }, open, close));
    }
    rows.push(h("p", { class: "tonight-row tonight-head" }, h("span", { class: "tonight-title" }, a.title), h("span", { class: "muted" }, c.sectionTitle(a))));
    const where = state?.editor ? `${state.editor.path}:${state.editor.line}` : null;
    const stepLine = [`Step ${at.step} of ${total}`, step ? cutText(step.text, 400) : null, where].filter(Boolean).join(" \u00b7 ");
    rows.push(h("p", { class: "tonight-row tonight-step", title: stepLine }, stepLine));
    if (pick.setUp) {
      const p = courseProgress(a, c.learning, c.index);
      const m = nextMilestone(a, c.catalog, { learning: c.learning, view: c.view, journal: c.journal });
      // Design row 5: the activity is in row 3 and pages are on the bar's own
      // label, so the finish line is short and is never the part cut off.
      const lead = [SETUP_DONE, stepsLabel(p), minutes].join(" \u00b7 ");
      const finish = isNear(m) ? milestoneText(m, { inCard: true }) : null;
      const label = finish ? `${lead} \u00b7 ${finish}` : lead;
      rows.push(
        h(
          "div",
          { class: "tonight-row tonight-progress" },
          fillBar(courseFraction(p, true), courseLabel(p, true)),
          h(
            "p",
            { class: "tonight-bar-label", title: label },
            h("span", { class: "tonight-bar-lead" }, lead),
            finish ? h("span", { class: "tonight-bar-finish" }, ` \u00b7 ${finish}`) : null,
          ),
        ),
      );
    } else {
      const label = `${plural(total, "step", "steps")} \u00b7 ${minutes}`;
      rows.push(h("div", { class: "tonight-row tonight-progress" }, h("p", { class: "tonight-bar-label", title: label }, label)));
    }
    const buttonText = pickButtonText(pick, at, c.catalog, c.learning);
    const tip = pick.setUp ? opensTitle(pageTitle(a, at.step, c.learning, c.index), state?.editor) : null;
    const go = h("button", { class: "btn btn-primary tonight-go", title: tip }, buttonText);
    go.addEventListener("click", async () => {
      if (pick.setUp) {
        learning.setActivity(a.id, { current_step: at.step });
        await learning.flush();
      }
      navigate("workbench", a.id);
    });
    const below: HTMLElement[] = [];
    const month = recapShown ? null : monthDue(c.journal, c.now);
    if (month) {
      const name = monthName(month.key);
      const close = h("button", {
        class: "icon-btn tonight-month-close",
        "aria-label": "Close",
        title: "Close",
        onclick: () => seen("month", month.key, { ...held, seen: { ...held.seen, months: [...held.seen.months, month.key] } }),
      });
      close.append(x(14));
      below.push(
        h(
          "div",
          { class: "tonight-row tonight-month" },
          h("span", { class: "tonight-month-text" }, monthLineText(month)),
          h("button", { class: "btn btn-quiet", onclick: () => navigate("progress", month.key) }, `See ${name}`),
          close,
        ),
      );
    } else if (c.motivation.weekly) {
      below.push(weekRow(c, card, update));
    }
    card.append(...rows, h("div", { class: "tonight-actions" }, go), ...below);
  };
  draw();
  return card;
}
