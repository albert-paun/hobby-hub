import { api, type Activity, type PlannedStep, type ProgressView, type SetupEvent } from "../api";
import { href } from "../router";
import { errorText, h } from "../ui/dom";
import { arrowLeft, check, circle, play, x } from "../ui/icons";
import { metaLine } from "./activityCard";

export const NETWORK_NOTE =
  "This step failed. If it is a download, a school or work network may be blocking it; you can do this activity on another network or computer.";

/** What a planned step does, in plain words. */
export function stepLabel(step: PlannedStep): string {
  switch (step.kind) {
    case "require_tool":
      if (!step.needed) return `${step.tool} is already installed`;
      if (step.argv.length > 0) return `Install ${step.tool}`;
      return `${step.tool} is missing`;
    case "scaffold":
      return step.needed ? "Create the starter files" : "Already done";
    case "run":
      return step.needed ? (step.note ?? "Run") : "Already done";
  }
}

type RowState = "pending" | "running" | "done" | "failed";

const STATE_ICON: Record<RowState, () => SVGSVGElement> = { pending: circle, running: play, done: check, failed: x };

/** Does a backend step description (from a step or failed event) belong to this planned step? */
function matches(step: PlannedStep, description: string): boolean {
  switch (step.kind) {
    case "require_tool":
      return description.startsWith(`install ${step.tool}:`) || description === `${step.tool} is missing`;
    case "scaffold":
      return description.startsWith("starter files");
    case "run":
      return description === step.description;
  }
}

/**
 * The setup screen. When only starter files are needed it sets up at once;
 * otherwise it lists every step and waits for "Set up and open". `backHref`
 * replaces the section link (a part goes back to its course); `note` shows
 * above the plan.
 */
export async function setupDialog(
  activity: Activity,
  onDone: (view: ProgressView) => void,
  sectionTitle: string = activity.section,
  opts: { backHref?: string; note?: string | null } = {},
): Promise<HTMLElement> {
  const plan = await api.getSetupPlan(activity.id);
  const auto = plan.steps.filter((s) => s.needed).every((s) => s.kind === "scaffold");
  const rows = plan.steps.map((step) => {
    const icon = h("span", { class: "step-icon" });
    const command = step.argv.join(" ");
    const li = h(
      "li",
      { class: "setup-step", "data-kind": step.kind },
      icon,
      h(
        "div",
        { class: "step-body" },
        h("span", { class: "step-label" }, stepLabel(step)),
        step.kind === "require_tool" && step.needed && !command && step.note ? h("p", { class: "step-note" }, step.note) : null,
        command && (step.kind === "run" || (step.kind === "require_tool" && step.needed))
          ? h("code", { class: "step-cmd" }, command)
          : null,
      ),
    );
    const set = (state: RowState) => {
      li.dataset.state = state;
      icon.replaceChildren(STATE_ICON[state]());
    };
    set(step.needed ? "pending" : "done");
    return { step, li, set };
  });
  const log = h("pre", { class: "setup-log" });
  const details = h("details", { class: "setup-details", hidden: true }, h("summary", {}, "Show details"), log);
  const status = h("p", { class: "setup-status", role: "status" });
  const failure = h("p", { class: "setup-failure", role: "alert", hidden: true }, NETWORK_NOTE);
  const planEl = h(
    "div",
    { class: "setup-plan", hidden: auto },
    h("p", { class: "setup-lead" }, "Hobby Hub will:"),
    h(
      "ul",
      { class: "setup-steps" },
      rows.map((r) => r.li),
    ),
    h("p", { class: "setup-folder-line" }, "Files go in ", h("code", { class: "setup-folder" }, plan.folder)),
  );
  const append = (line: string) => {
    log.textContent += `${line}\n`;
    log.scrollTop = log.scrollHeight;
  };
  let current: (typeof rows)[number] | undefined;
  const onEvent = (e: SetupEvent) => {
    switch (e.kind) {
      case "step":
        if (current?.li.dataset.state === "running") current.set("done");
        current = rows.find((r) => r.step.needed && matches(r.step, e.description));
        current?.set("running");
        append(`> ${e.description}`);
        break;
      case "log":
        append(e.line);
        break;
      case "failed":
        (rows.find((r) => matches(r.step, e.step)) ?? current)?.set("failed");
        failure.hidden = false;
        details.append(h("pre", { class: "setup-error" }, e.stderr_tail));
        break;
      case "done":
        for (const r of rows) r.set("done");
        append(`Ready in ${e.folder}`);
        break;
    }
  };
  const button = h("button", { class: "btn btn-primary setup-go", hidden: auto }, "Set up and open");
  const start = async () => {
    button.disabled = true;
    current = undefined;
    failure.hidden = true;
    details.querySelector(".setup-error")?.remove();
    for (const r of rows) if (r.step.needed) r.set("pending");
    details.hidden = false;
    status.replaceChildren("Setting up…");
    try {
      const view = await api.runSetup(activity.id, onEvent);
      status.replaceChildren();
      onDone(view);
    } catch (e) {
      // A failed step has already explained itself via the "failed" event.
      status.replaceChildren(failure.hidden ? errorText(e) : "");
      planEl.hidden = false;
      button.hidden = false;
      button.disabled = false;
      button.textContent = "Try again";
    }
  };
  button.addEventListener("click", () => void start());
  if (auto) void start();
  return h(
    "section",
    { class: "setup-dialog" },
    h("a", { class: "back", href: opts.backHref ?? href(activity.section) }, arrowLeft(), sectionTitle),
    h("h1", {}, activity.title),
    h("p", { class: "meta" }, metaLine(activity)),
    // Why the quiet setup did not run, when it was tried.
    opts.note ? h("p", { class: "setup-note", role: "status" }, opts.note) : null,
    planEl,
    failure,
    button,
    status,
    details,
  );
}
