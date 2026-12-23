// Step text, command rows and check results, shared by the Lesson's step
// card and steps list (lesson.ts) and the Check tab (checkPanel.ts).
import type { CheckItem, CheckResult, StepCheck } from "../api";
import { h, type Child } from "../ui/dom";
import { check as checkIcon, play, x } from "../ui/icons";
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

/** "Line 2 is …" after a blank line at the end of What you got: the first difference, shown first. */
const LINE_SUMMARY = /\n\n(Line \d+ [^\n]*)$/;
/** What you got without its trailing line summary, and the summary. */
export function splitSummary(actual: string): { actual: string; summary: string | null } {
  const m = LINE_SUMMARY.exec(actual);
  return m ? { actual: actual.slice(0, m.index), summary: m[1] } : { actual, summary: null };
}

/**
 * One item of a check result: its label, then for a failure the first
 * differing line, what was expected (unless the label already quotes it)
 * and what the learner got, each label above its value. A check.py report
 * item has no expected value: only what is wrong, in the body font.
 */
function itemRow(item: CheckItem): HTMLElement {
  const { actual, summary } = splitSummary(item.actual);
  const quoted = !!item.expected && item.label.includes(`"${item.expected}"`);
  const rows = item.expected
    ? [
        ...(quoted ? [] : [h("dt", {}, "Expected"), h("dd", {}, slashBreaks(item.expected))]),
        h("dt", {}, "What you got"),
        h("dd", {}, slashBreaks(actual)),
      ]
    : item.actual
      ? [h("dt", {}, "What's wrong"), h("dd", { class: "check-prose" }, slashBreaks(item.actual))]
      : [];
  return h(
    "li",
    { class: `check-item ${item.passed ? "pass" : "fail"}` },
    h("span", { class: "check-item-icon", "aria-label": item.passed ? "Passed" : "Failed" }, item.passed ? checkIcon(14) : x(14)),
    h(
      "div",
      { class: "check-item-body" },
      h("span", { class: "check-item-label" }, slashBreaks(item.label)),
      !item.passed && summary && h("p", { class: "check-summary" }, summary),
      !item.passed && rows.length > 0 && h("dl", { class: "check-rows" }, rows),
    ),
  );
}

/**
 * A check's result box, laid out at the Check tab's full width, with
 * `actions` under it. "Passed" lists what passed, item by item; "Not yet"
 * puts the failed items, and so the first difference, first. The wording is
 * about the task, never praise for the person.
 */
export function renderCheckResult(result: CheckResult, check: StepCheck, actions: (HTMLElement | null)[] = []): HTMLElement {
  const buttons = actions.filter((b): b is HTMLElement => b !== null);
  const items = result.passed ? result.items : [...result.items.filter((i) => !i.passed), ...result.items.filter((i) => i.passed)];
  return h(
    "div",
    { class: `check-box ${result.passed ? "passed" : "failed"}` },
    h("p", { class: "check-heading" }, result.passed ? "Passed" : "Not yet"),
    check.label && h("p", { class: "check-label" }, check.label),
    h("ul", { class: "check-items" }, items.map(itemRow)),
    result.hint && h("p", { class: "check-hint" }, h("strong", {}, "Hint: "), result.hint),
    result.output.trim() && h("details", { class: "check-output" }, h("summary", {}, "Show output"), h("pre", {}, result.output)),
    buttons.length > 0 && h("div", { class: "check-actions" }, buttons),
  );
}

/**
 * A step's command with a Run button, or a Type button when it has a
 * placeholder: that one types the command without Enter so it can be
 * edited first.
 */
export function commandRow(
  command: string,
  newTerminal: boolean,
  run: (command: string, newTerminal: boolean, enter: boolean) => void,
  extra: Child[] = [],
): HTMLElement {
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
        onclick: () => run(command, newTerminal, !edit),
      },
      ...(edit ? ["Type"] : [play(12), "Run"]),
    ),
    extra,
  );
}
