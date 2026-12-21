// Side bar view for the contribution course: the pretend GitHub page of
// tinyquery with Fork, the issues and the pull request with its checks and
// Maya's review. Text is plain or sanitized markdown; nothing scrolls by itself.
import { api, type BranchStatus, type CourseCheck, type CourseComment, type CourseIssue, type CoursePr, type CourseView, type AiEvent, type PrState } from "../api";
import { errorText, h, type Child } from "../ui/dom";
import { copy } from "../ui/icons";
import { renderMarkdown } from "../ui/markdown";

export const DESCRIPTION_FILE = "PULL_REQUEST.md";
export const STATUS_LABELS: Record<BranchStatus, string> = {
  up_to_date: "Up to date with main",
  behind: "Behind main: update your branch",
  conflicts: "Has conflicts with main",
};
export const STATE_LABELS: Record<PrState, string> = {
  open: "Open",
  changes_requested: "Changes requested",
  merged: "Merged",
};

export interface ProjectView {
  el: HTMLElement;
  refresh(): Promise<void>;
  dispose(): void;
}

const markdown = (md: string, cls = "msg-body project-md") => {
  const div = h("div", { class: cls });
  div.innerHTML = renderMarkdown(md);
  return div;
};

function copyButton(text: string): HTMLElement {
  const state = h("span", { class: "copy-state", role: "status" });
  const button = h(
    "button",
    {
      class: "btn btn-quiet icon-btn copy",
      title: "Copy",
      "aria-label": "Copy",
      onclick: () => {
        navigator.clipboard
          .writeText(text)
          .then(() => (state.textContent = "Copied"))
          .catch(() => (state.textContent = "Could not copy"))
          .finally(() => window.setTimeout(() => (state.textContent = ""), 1500));
      },
    },
    copy(14),
  );
  return h("span", { class: "msg-actions" }, button, state);
}

function urlRow(label: string, url: string, cls: string): HTMLElement {
  return h("div", { class: `project-url ${cls}` }, h("span", { class: "muted" }, label), h("code", {}, url), copyButton(url));
}

function comment(c: CourseComment): HTMLElement {
  return h("li", { class: "project-comment" }, h("strong", {}, c.author), markdown(c.body));
}

export function createProjectView(opts: { openFile(path: string): void; onError(msg: string): void }): ProjectView {
  const el = h("section", { class: "project", "aria-label": "Project" });
  let view: CourseView | null = null;
  let loading = false;
  let reviewing = false;
  let run = "";
  let liveText = "";
  let disposed = false;
  // What the learner typed for a new pull request, kept across re-renders.
  let draftTitle = "";
  let draftBranch = "";
  // <details> stay open across re-renders.
  const open = new Set<string>();

  const details = (key: string, cls: string, summary: Child, ...body: Child[]) => {
    const d = h("details", { class: cls, "data-key": key, open: open.has(key) }, h("summary", {}, summary), ...body);
    d.addEventListener("toggle", () => (d.open ? open.add(key) : open.delete(key)));
    return d;
  };

  const act = async (f: () => Promise<CourseView>) => {
    try {
      const next = await f();
      if (disposed) return;
      view = next;
    } catch (e) {
      if (!disposed) opts.onError(errorText(e));
    }
    if (!disposed) render();
  };

  const onEvent = (e: AiEvent) => {
    if (e.kind !== "progress" || disposed) return;
    liveText = e.line.trim();
    const live = el.querySelector(".project-live");
    if (live) live.textContent = liveLine();
  };
  const liveLine = () => (liveText ? `Maya is reviewing: ${liveText}` : "Running the checks, then Maya reviews");

  const review = async (start: (runId: string) => Promise<CourseView>) => {
    if (reviewing) return;
    reviewing = true;
    liveText = "";
    run = crypto.randomUUID();
    render();
    let failed = false;
    try {
      const next = await start(run);
      if (!disposed) view = next;
    } catch (e) {
      failed = true;
      if (!disposed && errorText(e) !== "stopped") opts.onError(errorText(e));
    }
    reviewing = false;
    if (disposed) return;
    // A failed review may still have opened the pull request.
    if (failed) await refresh();
    else render();
  };

  const stop = () => {
    if (run) api.aiCancel(run).catch(() => {});
  };

  const repoSection = (v: CourseView) =>
    h(
      "div",
      { class: "project-repo" },
      h("h3", { class: "project-name" }, "tinyquery"),
      urlRow("Upstream", v.upstream_url, "upstream"),
      v.fork_url
        ? urlRow("Your fork", v.fork_url, "fork")
        : h("button", { class: "btn btn-primary project-fork", onclick: () => void act(api.courseFork) }, "Fork"),
      details("readme", "project-doc", "README", markdown(v.readme)),
      details("contributing", "project-doc", "CONTRIBUTING", markdown(v.contributing)),
    );

  const issue = (i: CourseIssue) => {
    const box = h("textarea", { class: "project-comment-box", rows: 3, placeholder: "Write a comment", "aria-label": `Comment on #${i.number}` });
    const send = h(
      "button",
      {
        class: "btn project-comment-send",
        onclick: () => {
          const text = box.value.trim();
          if (!text) return opts.onError("Write a comment first.");
          void act(() => api.courseComment(i.number, text));
        },
      },
      "Comment",
    );
    return details(
      `issue-${i.number}`,
      "project-issue",
      [h("span", { class: "project-issue-number" }, `#${i.number}`), " ", i.title],
      h("p", { class: "project-labels" }, ...i.labels.map((l) => h("span", { class: "project-label" }, l))),
      h("p", { class: "muted project-issue-state" }, i.state === "closed" ? "Closed" : i.assigned ? `Open · assigned to ${i.assigned}` : "Open · nobody assigned"),
      h("p", { class: "muted" }, `Opened by ${i.author}`),
      markdown(i.body),
      i.comments.length > 0 && h("ul", { class: "project-comments" }, i.comments.map(comment)),
      i.can_claim && h("div", { class: "project-comment-form" }, box, send),
    );
  };

  const descriptionRow = () =>
    h(
      "p",
      { class: "project-description" },
      `Description: ${DESCRIPTION_FILE} `,
      h("button", { class: "btn btn-quiet project-open-description", onclick: () => opts.openFile(DESCRIPTION_FILE) }, "Open"),
    );

  const live = () =>
    reviewing &&
    h(
      "div",
      { class: "project-running" },
      h("p", { class: "project-live", role: "status" }, liveLine()),
      h("button", { class: "btn project-stop", onclick: stop }, "Stop"),
    );

  const newPr = (v: CourseView) => {
    if (!v.fork_url) return [h("p", { class: "muted" }, "Fork tinyquery first.")];
    const branches = v.fork_branches;
    const preferred = branches.includes(draftBranch) ? draftBranch : (branches.find((b) => b !== "main") ?? branches[0] ?? "");
    const select = h(
      "select",
      { class: "project-branch", "aria-label": "Branch" },
      branches.map((b) => h("option", { value: b, selected: b === preferred }, b)),
    );
    select.addEventListener("change", () => (draftBranch = select.value));
    const title = h("input", { type: "text", class: "project-title", placeholder: "Title", "aria-label": "Title", value: draftTitle });
    title.addEventListener("input", () => (draftTitle = title.value));
    const submit = h(
      "button",
      {
        class: "btn btn-primary project-open-pr",
        disabled: reviewing,
        onclick: () => {
          const name = title.value.trim();
          if (!name) return opts.onError("Give the pull request a title.");
          void review((id) => api.courseOpenPr(select.value, name, id, onEvent));
        },
      },
      "Open pull request",
    );
    return [
      h("label", { class: "project-field" }, "Branch", select),
      h("label", { class: "project-field" }, "Title", title),
      descriptionRow(),
      submit,
      live(),
    ];
  };

  const checkRow = (c: CourseCheck) => {
    const out = h("pre", { class: "project-check-output", hidden: true }, c.output || "No output.");
    const toggle = h(
      "button",
      {
        class: "btn btn-quiet project-show-output",
        onclick: () => {
          out.hidden = !out.hidden;
          toggle.textContent = out.hidden ? "Show output" : "Hide output";
        },
      },
      "Show output",
    );
    return h(
      "li",
      { class: `project-check ${c.ok ? "ok" : "failed"}` },
      h("span", { class: "project-check-name" }, c.name),
      h("span", { class: "project-check-result" }, c.ok ? "Passed" : "Failed"),
      toggle,
      out,
    );
  };

  const conversation = (pr: CoursePr, v: CourseView) => {
    const items: Child[] = [h("li", { class: "project-entry" }, h("strong", {}, "you"), markdown(pr.body))];
    pr.rounds.forEach((round, i) => {
      if (round.review) {
        const r = round.review;
        items.push(
          h(
            "li",
            { class: "project-entry project-review" },
            h("strong", {}, `maya-chen · ${r.verdict === "approve" ? "Approved" : "Requested changes"}`),
            markdown(r.summary),
            r.comments.length > 0 &&
              h(
                "ul",
                { class: "project-review-comments" },
                r.comments.map((c) =>
                  h("li", {}, h("code", { class: "project-place" }, c.line ? `${c.file}:${c.line}` : c.file || "General"), markdown(c.body)),
                ),
              ),
            round.code_removed && h("p", { class: "muted" }, "Code in this review was removed."),
          ),
        );
      }
      for (const note of round.notes) items.push(h("li", { class: "project-entry project-note", "data-round": i + 1 }, h("strong", {}, "maya-chen"), h("p", {}, note)));
    });
    for (const event of v.events) items.push(h("li", { class: "project-entry project-event muted" }, event));
    return h("ol", { class: "project-conversation" }, items);
  };

  const prSection = (pr: CoursePr, v: CourseView) => {
    const last = pr.rounds[pr.rounds.length - 1];
    return [
      h("h4", { class: "project-pr-title" }, `#${pr.number} ${pr.title}`),
      h("p", { class: `project-state ${pr.state}` }, STATE_LABELS[pr.state], h("span", { class: "muted" }, ` · ${pr.branch} into main`)),
      last && h("p", { class: "project-subtitle" }, "Checks"),
      last && h("ul", { class: "project-checks" }, last.checks.map(checkRow)),
      pr.state !== "merged" && h("p", { class: `project-status ${pr.status}` }, STATUS_LABELS[pr.status]),
      h("p", { class: "project-subtitle" }, "Conversation"),
      conversation(pr, v),
      pr.state !== "merged" && descriptionRow(),
      pr.state !== "merged" &&
        h(
          "button",
          { class: "btn btn-primary project-rereview", disabled: reviewing, onclick: () => void review((id) => api.courseRequestReview(id, onEvent)) },
          "Ask for review again",
        ),
      live(),
    ];
  };

  function render(): void {
    if (disposed) return;
    if (!view) {
      el.replaceChildren(h("p", { class: "project-loading muted" }, loading ? "Loading the project" : "Could not load the project."));
      return;
    }
    const v = view;
    el.replaceChildren(
      repoSection(v),
      h("h3", { class: "sb-title" }, "Issues"),
      h("div", { class: "project-issues" }, v.issues.map(issue)),
      h("h3", { class: "sb-title" }, "Pull request"),
      h("div", { class: "project-pr" }, v.pr ? prSection(v.pr, v) : newPr(v)),
    );
  }

  async function refresh(): Promise<void> {
    if (reviewing || disposed) return;
    loading = true;
    if (!view) render();
    try {
      const next = await api.courseOpen();
      if (!disposed) view = next;
    } catch (e) {
      if (!disposed) opts.onError(errorText(e));
    }
    loading = false;
    render();
  }

  return {
    el,
    refresh,
    dispose() {
      disposed = true;
      if (reviewing) stop();
    },
  };
}
