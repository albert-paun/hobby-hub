// The CHECK tab of the bottom panel: the current step's last check result
// at the editor's full width, right under the code it is about. It renders
// what the Lesson's check runner holds and keeps no check state itself.
import type { Activity } from "../api";
import { h } from "../ui/dom";
import { renderMarkdown } from "../ui/markdown";
import { renderCheckResult } from "./guide";
import type { CheckOutcome, CheckRunner } from "./lesson";

export interface CheckPanelOptions {
  activity: Activity;
  runner: CheckRunner;
  /** The Lesson's current step, 1-based. */
  current: () => number;
  /** The card's Next step. */
  onNext: () => void;
  /** Whether Claude Code is installed, asked once per workbench. */
  claudeInstalled: Promise<boolean>;
}

export interface CheckPanel {
  el: HTMLElement;
  /** Redraws for the current step. */
  render(): void;
  dispose(): void;
}

export function createCheckPanel(o: CheckPanelOptions): CheckPanel {
  let installed = false;
  const el = h("div", { class: "check-panel", role: "status", "aria-live": "polite" });

  const aiSection = (step: number, out: CheckOutcome) => {
    const ai = out.ai;
    if (!ai) return null;
    const body = h("div", { class: "check-ai-body" });
    if (ai.text !== null) {
      body.innerHTML = renderMarkdown(ai.text);
      if (ai.codeRemoved) body.append(h("p", { class: "muted check-ai-note" }, "Code in the reply was removed."));
    } else if (ai.error) body.append(h("p", { class: "check-error" }, ai.error));
    return h(
      "div",
      { class: "check-ai", "data-step": String(step) },
      h("p", { class: "check-ai-name" }, "Claude"),
      ai.running &&
        h(
          "div",
          { class: "check-ai-running" },
          h("p", { class: "check-ai-live" }, ai.live),
          h("button", { class: "btn btn-quiet check-ai-stop", onclick: () => o.runner.stop() }, "Stop"),
        ),
      body,
    );
  };

  function render(): void {
    const n = o.current();
    const check = o.activity.steps[n - 1]?.check;
    const running = o.runner.running();
    const heading = h("h3", { class: "check-panel-heading" }, check?.label ? `Step ${n} \u00b7 ${check.label}` : `Step ${n}`);
    if (!check) {
      el.replaceChildren(heading, h("p", { class: "check-empty" }, `Step ${n} has no check.`));
      return;
    }
    if (running?.step === n && running.kind === "check") {
      el.replaceChildren(
        heading,
        h("p", { class: "check-running" }, "Checking\u2026 ", h("button", { class: "btn btn-quiet check-stop", onclick: () => o.runner.stop() }, "Stop")),
      );
      return;
    }
    const out = o.runner.outcome(n);
    if (!out) {
      el.replaceChildren(heading, h("p", { class: "check-empty" }, `Press Check on step ${n} to see its result here.`));
      return;
    }
    if (out.blocked) {
      el.replaceChildren(
        heading,
        h(
          "p",
          { class: "check-error check-blocked" },
          out.blocked,
          " ",
          h("button", { class: "btn btn-quiet check-retry", disabled: running !== null, onclick: () => void o.runner.run(n) }, "Retry"),
        ),
      );
      return;
    }
    if (!out.result) {
      el.replaceChildren(heading, out.stopped ? h("p", { class: "check-stopped" }, "Stopped.") : h("p", { class: "check-error" }, out.error ?? ""));
      return;
    }
    const next =
      out.result.passed && n < o.activity.steps.length ? h("button", { class: "btn btn-quiet check-next", onclick: () => o.onNext() }, "Next step") : null;
    const ask =
      installed && !out.ai
        ? h(
            "button",
            {
              class: "btn btn-quiet check-ai-ask",
              title: "Claude reads your files and gives a hint. It never writes the code for you.",
              disabled: running !== null,
              onclick: () => void o.runner.askClaude(n),
            },
            "Ask Claude for feedback",
          )
        : null;
    el.replaceChildren(heading, renderCheckResult(out.result, check, [next, ask]), aiSection(n, out) ?? "");
  }

  const off = o.runner.onChange(render);
  void o.claudeInstalled
    .then((yes) => {
      installed = yes;
      render();
    })
    .catch(() => {});
  render();
  return { el, render, dispose: off };
}
