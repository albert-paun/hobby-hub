import { api, type Activity, type AiEvent, type CheckItem, type CheckResult, type CourseManifest, type StepCheck } from "../api";
import { metaLine } from "../components/activityCard";
import { errorText, h, type Child } from "../ui/dom";
import { book, check as checkIcon, circle, externalLink, play, x } from "../ui/icons";
import { renderMarkdown } from "../ui/markdown";
import { opensInBrowser, readLabel } from "./coursePane";
/** Inline code longer than this goes on its own line instead of breaking mid-token. */
const LONG_CODE = 24;
/** Long code with a line-break chance after each opening bracket, so it wraps between tokens. */
function breakable(code: string): Child[] {
  const out: Child[] = [];
  let piece = "";
  for (const c of code) {
    piece += c;
    if ("([{".includes(c)) {
      out.push(piece, h("wbr"));
      piece = "";
    }
  }
  if (piece) out.push(piece);
  return out;
}
/**
 * Step text as plain text, with `backtick` spans as <code>. Never parsed as
 * HTML. Long code goes on its own line; punctuation right after it is
 * dropped, since the line break already ends the clause.
 */
export function stepText(text: string): Child[] {
  const parts = text.split("`");
  return parts.map((part, i) => {
    if (i % 2 === 1) return part.length > LONG_CODE ? h("code", { class: "code-line" }, breakable(part)) : h("code", {}, part);
    return i > 0 && parts[i - 1].length > LONG_CODE ? part.replace(/^[.,;:]\s*/, "") : part;
  });
}
/** A `<your-server>`-style part the user must replace before the command can run. */
const PLACEHOLDER = /<[^<>\s]+>/;
export function hasPlaceholder(command: string): boolean {
  return PLACEHOLDER.test(command);
}
/** How the Guide opens pages: in the Course pane, which knows the bundled courses. */
export interface GuideCourse {
  open: (url: string) => void;
  index: CourseManifest[];
}
/** What the Guide's Check buttons need from the workbench. */
export interface GuideChecks {
  /** Saves every open file first, as Run does. */
  saveAll: () => Promise<void>;
  isDone: () => boolean;
  /** The title bar's Mark done. */
  markDone: () => Promise<void>;
  /** Whether Claude Code is installed, asked once per workbench. */
  claudeInstalled: Promise<boolean>;
}

export interface Guide {
  el: HTMLElement;
  /** Stops a check or Claude run that is still going. */
  dispose: () => void;
}

const STOPPED = "stopped";
const PASSED_STORE = "hh.checks.";

/**
 * Text with a line-break chance after each "/", so URLs and paths wrap
 * between parts. A flag such as --no-edit never breaks at its hyphens.
 */
export function slashBreaks(text: string): Child[] {
  const out: Child[] = [];
  for (const [i, part] of text.split("/").entries()) {
    if (i > 0) out.push("/", h("wbr"));
    for (const piece of part.split(/(?<=^|\s)(-[^\s]+)/)) {
      if (!piece) continue;
      out.push(piece.startsWith("-") && !/\s/.test(piece) ? h("span", { class: "nowrap" }, piece) : piece);
    }
  }
  return out;
}

/**
 * One item of a check result: its label, then for a failure what was
 * expected and what the learner got, each label above its value. A check.py report
 * item has no expected value: only what is wrong, when check.py said.
 */
function itemRow(item: CheckItem): HTMLElement {
  const rows = item.expected
    ? [h("dt", {}, "Expected"), h("dd", {}, slashBreaks(item.expected)), h("dt", {}, "What you got"), h("dd", {}, slashBreaks(item.actual))]
    : item.actual
      ? [h("dt", {}, "What's wrong"), h("dd", {}, slashBreaks(item.actual))]
      : [];
  return h(
    "li",
    { class: `check-item ${item.passed ? "pass" : "fail"}` },
    h("span", { class: "check-item-icon", "aria-label": item.passed ? "Passed" : "Failed" }, item.passed ? checkIcon(14) : x(14)),
    h(
      "div",
      { class: "check-item-body" },
      h("span", { class: "check-item-label" }, slashBreaks(item.label)),
      !item.passed && rows.length > 0 && h("dl", { class: "check-rows" }, rows),
    ),
  );
}

/** The steps whose check last passed, kept per activity. */
function passedSteps(activityId: string): Set<number> {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(PASSED_STORE + activityId) ?? "[]");
    return new Set(Array.isArray(saved) ? saved.filter((n): n is number => typeof n === "number") : []);
  } catch {
    return new Set();
  }
}

/**
 * Side bar view: what to do, step by step. A step command gets a Run button,
 * or a Type button when it has a placeholder: that one types the command
 * without Enter so it can be edited first. A step with `read` gets a button
 * that opens that page in the Course pane, and Docs links open there too.
 * A step with `check` gets a Check button that runs it and shows Passed or
 * Not yet under the step, with Claude's feedback on request.
 */
export function createGuide(
  activity: Activity,
  runInTerminal: (command: string, newTerminal: boolean, enter: boolean) => void,
  course: GuideCourse,
  checks: GuideChecks,
): Guide {
  let disposed = false;
  let installed = false;
  void checks.claudeInstalled.then((yes) => (installed = yes)).catch(() => {});
  // One check or Claude run at a time in this workbench.
  let running: string | null = null;
  const checkButtons: HTMLButtonElement[] = [];
  const setBusy = (runId: string | null) => {
    running = runId;
    for (const b of checkButtons) b.disabled = runId !== null;
  };
  const lastChecked = activity.steps.reduce((last, s, i) => (s.check ? i + 1 : last), 0);
  const passed = passedSteps(activity.id);
  const stepMarks = new Map<number, { li: HTMLElement; mark: HTMLElement }>();
  /** Marks a step passed or not, and remembers it for next time. */
  const markStep = (step: number, ok: boolean) => {
    if (ok) passed.add(step);
    else passed.delete(step);
    localStorage.setItem(PASSED_STORE + activity.id, JSON.stringify([...passed].sort((a, b) => a - b)));
    const m = stepMarks.get(step);
    if (!m) return;
    m.li.classList.toggle("step-passed", ok);
    m.mark.hidden = !ok;
  };

  const aiSection = (step: number, result: CheckResult, ask: HTMLElement) => {
    const live = h("p", { class: "check-ai-live", role: "status" }, "Claude is reading your files");
    const stop = h("button", { class: "btn btn-quiet check-ai-stop", onclick: () => running && void api.aiCancel(running).catch(() => {}) }, "Stop");
    const body = h("div", { class: "check-ai-body" });
    const box = h("div", { class: "check-ai" }, h("p", { class: "check-ai-name" }, "Claude"), h("div", { class: "check-ai-running" }, live, stop), body);
    const runId = crypto.randomUUID();
    setBusy(runId);
    const onEvent = (e: AiEvent) => {
      if (e.kind === "progress" && !disposed) live.textContent = e.line.trim();
    };
    void api
      .aiCheck(activity.id, step, result, runId, onEvent)
      .then((feedback) => {
        body.innerHTML = renderMarkdown(feedback.text);
        if (feedback.code_removed) body.append(h("p", { class: "muted check-ai-note" }, "Code in the reply was removed."));
      })
      .catch((e: unknown) => {
        const msg = errorText(e);
        if (msg === STOPPED) {
          box.remove();
          ask.hidden = false;
        } else {
          body.replaceChildren(h("p", { class: "check-error" }, msg));
        }
      })
      .finally(() => {
        box.querySelector(".check-ai-running")?.remove();
        if (running === runId) setBusy(null);
      });
    return box;
  };

  const resultBox = (step: number, result: CheckResult, check: StepCheck) => {
    const ask = installed
      ? h("button", { class: "btn btn-quiet check-ai-ask", title: "Claude reads your files and gives a hint. It never writes the code for you." }, "Ask Claude for feedback")
      : null;
    const done =
      result.passed && step === lastChecked && !checks.isDone()
        ? h("button", { class: "btn btn-primary check-done" }, "Mark done")
        : null;
    done?.addEventListener("click", () => {
      void checks.markDone().then(() => {
        if (checks.isDone()) done.remove();
      });
    });
    const box = h(
      "div",
      { class: `check-box ${result.passed ? "passed" : "failed"}` },
      h("p", { class: "check-heading" }, result.passed ? "Passed" : "Not yet"),
      check.label && h("p", { class: "check-label" }, check.label),
      h("ul", { class: "check-items" }, result.items.map(itemRow)),
      result.hint && h("p", { class: "check-hint" }, h("strong", {}, "Hint: "), result.hint),
      result.output.trim() && h("details", { class: "check-output" }, h("summary", {}, "Show output"), h("pre", {}, result.output)),
      (done || ask) && h("div", { class: "check-actions" }, done, ask),
    );
    ask?.addEventListener("click", () => {
      if (running) return;
      ask.hidden = true;
      box.append(aiSection(step, result, ask));
    });
    return box;
  };

  const checkControls = (step: number, check: StepCheck) => {
    const out = h("div", { class: "check-result", role: "status", "aria-live": "polite" });
    const label = h("span", {}, "Check");
    const button = h(
      "button",
      { class: "btn btn-quiet step-check", title: check.label ? `Check: ${check.label}` : "Check this step's result" },
      circle(12),
      label,
    );
    const mark = h("span", { class: "step-passed-mark", hidden: !passed.has(step) }, checkIcon(12), "Passed");
    const stop = h("button", { class: "btn btn-quiet step-check-stop", hidden: true, onclick: () => running && void api.aiCancel(running).catch(() => {}) }, "Stop");
    checkButtons.push(button);
    button.addEventListener("click", async () => {
      if (running) return;
      const runId = crypto.randomUUID();
      setBusy(runId);
      label.textContent = "Checking…";
      stop.hidden = false;
      out.replaceChildren();
      try {
        await checks.saveAll();
        const result = await api.runCheck(activity.id, step, runId);
        if (!disposed) {
          markStep(step, result.passed);
          out.replaceChildren(resultBox(step, result, check));
        }
      } catch (e) {
        const msg = errorText(e);
        if (!disposed) out.replaceChildren(h("p", { class: msg === STOPPED ? "check-stopped" : "check-error" }, msg === STOPPED ? "Stopped." : msg));
      } finally {
        label.textContent = "Check";
        stop.hidden = true;
        if (running === runId) setBusy(null);
      }
    });
    return { button, stop, mark, out };
  };

  const stepItem = (step: (typeof activity.steps)[number], n: number) => {
    const controls = step.check ? checkControls(n, step.check) : null;
    const buttons = controls ? [controls.button, controls.stop, controls.mark] : [];
    const li = h(
      "li",
      { class: controls && passed.has(n) ? "step-passed" : null },
      h("p", {}, stepText(step.text)),
      step.read && readButton(step.read),
      step.command ? commandRow(step.command, step.new_terminal, buttons) : controls && h("div", { class: "step-command step-check-row" }, buttons),
      controls?.out,
    );
    if (controls) stepMarks.set(n, { li, mark: controls.mark });
    return li;
  };

  const readButton = (url: string) => {
    const { text, title } = readLabel(course.index, activity, url);
    return h(
      "button",
      { class: "btn btn-quiet step-read", title, "data-url": url, onclick: () => course.open(url) },
      opensInBrowser(url) ? externalLink(12) : book(12),
      text,
    );
  };
  const commandRow = (command: string, newTerminal: boolean, extra: HTMLElement[]) => {
    const edit = hasPlaceholder(command);
    return h(
      "div",
      { class: "step-command" },
      h("code", { title: command }, command),
      h(
        "button",
        {
          class: `btn btn-quiet step-run${edit ? " step-type" : ""}`,
          title: edit
            ? "Type into the terminal without running it. Replace the part in <...>, then press Enter."
            : newTerminal
              ? "Run in a new terminal"
              : "Run in the terminal",
          onclick: () => runInTerminal(command, newTerminal, !edit),
        },
        ...(edit ? ["Type"] : [play(12), "Run"]),
      ),
      extra,
    );
  };
  const el = h(
    "section",
    { class: "sb-view guide", "aria-label": "Guide" },
    h("h2", { class: "sb-title" }, "Guide"),
    h("div", { class: "guide-body" },
      h("h3", { class: "guide-title" }, activity.title),
      h("p", { class: "meta" }, metaLine(activity)),
      activity.links.length > 0 && [
        h("h3", { class: "guide-docs-title" }, "Docs"),
        h(
          "ul",
          { class: "guide-docs" },
          activity.links.map((l) =>
            h(
              "li",
              {},
              h(
                "a",
                {
                  href: l.url,
                  title: readLabel(course.index, activity, l.url).title,
                  onclick: (ev: Event) => {
                    ev.preventDefault();
                    course.open(l.url);
                  },
                },
                l.label,
              ),
            ),
          ),
        ),
        h("h3", { class: "guide-steps-title" }, "Steps"),
      ],
      h(
        "ol",
        { class: "guide-steps" },
        activity.steps.map((step, i) => stepItem(step, i + 1)),
      ),
    ),
  );
  return {
    el,
    dispose: () => {
      disposed = true;
      if (running) void api.aiCancel(running).catch(() => {});
    },
  };
}
