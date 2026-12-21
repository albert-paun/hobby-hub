import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CoursePr, CourseView } from "../api";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({
  invoke,
  Channel: class<T> {
    onmessage: (msg: T) => void = () => {};
  },
}));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn(() => Promise.resolve()) }));

import { createProjectView } from "../workbench/project";

type Channel = { onmessage: (e: unknown) => void };
const flush = async () => {
  for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 0));
};

const course = (over: Partial<CourseView> = {}): CourseView => ({
  upstream_url: "/home/me/HobbyHub/activities/contribution-course/.hobbyhub/upstream.git",
  fork_url: null,
  readme: "# tinyquery\n\nQuick SQL reports.",
  contributing: "# Contributing to tinyquery",
  issues: [
    { number: 1, title: "Add JSON output", labels: ["enhancement"], author: "priya-n", body: "A flag.", state: "open", assigned: null, comments: [{ author: "maya-chen", body: "Let's agree on the format here before anyone starts." }], can_claim: false },
    { number: 2, title: "Crash on an empty CSV", labels: ["bug"], author: "maya-chen", body: "It crashes.", state: "open", assigned: "sam-k", comments: [], can_claim: false },
    { number: 3, title: "top shows one more customer than asked for", labels: ["bug", "good first issue"], author: "priya-n", body: "4 rows.", state: "open", assigned: null, comments: [], can_claim: true },
  ],
  fork_branches: [],
  pr: null,
  events: [],
  ...over,
});

const pr = (over: Partial<CoursePr> = {}): CoursePr => ({
  number: 5,
  branch: "fix-top-customers",
  title: "Fix top returning one extra customer",
  body: "Fixes #3",
  state: "changes_requested",
  status: "conflicts",
  rounds: [
    {
      head: "abc",
      checks: [
        { name: "Tests", ok: true, output: "OK" },
        { name: "Lint", ok: false, output: "queries/top_customers.sql:5: keyword limit should be upper case" },
      ],
      status: "up_to_date",
      review: { verdict: "request_changes", summary: "Nearly there.", comments: [{ file: "tests/test_report.py", line: 30, body: "Add a test for the count." }] },
      notes: ["While you were working I merged #4."],
      code_removed: false,
    },
  ],
  ...over,
});

let el: HTMLElement;
const calls = (cmd: string) => invoke.mock.calls.filter((c) => c[0] === cmd);
const text = (selector: string) => el.querySelector(selector)?.textContent ?? null;
const texts = (selector: string) => [...el.querySelectorAll(selector)].map((e) => e.textContent);

async function mount(views: Record<string, CourseView | (() => CourseView | Promise<CourseView>)>) {
  invoke.mockImplementation(async (cmd: string) => {
    const v = views[cmd];
    if (v === undefined) throw new Error(`unexpected command ${cmd}`);
    return typeof v === "function" ? v() : v;
  });
  const opened: string[] = [];
  const errors: string[] = [];
  const project = createProjectView({ openFile: (p) => opened.push(p), onError: (m) => errors.push(m) });
  el = project.el;
  document.body.append(el);
  await project.refresh();
  return { project, opened, errors };
}

beforeEach(() => {
  invoke.mockReset();
  document.body.replaceChildren();
});

describe("project view", () => {
  it("shows the repository, issues and Fork, and Fork calls course_fork", async () => {
    await mount({ course_open: course(), course_fork: course({ fork_url: "/x/.hobbyhub/fork.git", fork_branches: ["main"] }) });
    expect(text(".project-name")).toBe("tinyquery");
    expect(text(".project-url.upstream code")).toContain(".hobbyhub/upstream.git");
    expect(texts(".project-doc > summary")).toEqual(["README", "CONTRIBUTING"]);
    expect(texts(".project-issue > summary")).toEqual(["#1 Add JSON output", "#2 Crash on an empty CSV", "#3 top shows one more customer than asked for"]);
    expect(text(".project-pr")).toBe("Fork tinyquery first.");
    el.querySelector<HTMLButtonElement>(".project-fork")!.click();
    await flush();
    expect(calls("course_fork")).toHaveLength(1);
    expect(text(".project-url.fork code")).toBe("/x/.hobbyhub/fork.git");
    expect(el.querySelector(".project-fork")).toBeNull();
  });

  it("offers a comment box only where the issue can be claimed", async () => {
    const claimed = course();
    claimed.issues[2] = { ...claimed.issues[2], assigned: "you", can_claim: false, comments: [{ author: "you", body: "Can I?" }, { author: "maya-chen", body: "It's yours." }] };
    await mount({ course_open: course(), course_comment: claimed });
    const forms = [...el.querySelectorAll(".project-issue")].map((d) => !!d.querySelector(".project-comment-form"));
    expect(forms).toEqual([false, false, true]);
    el.querySelector<HTMLTextAreaElement>(".project-comment-box")!.value = "I can reproduce it. Can I work on it?";
    el.querySelector<HTMLButtonElement>(".project-comment-send")!.click();
    await flush();
    expect(calls("course_comment")[0][1]).toEqual({ issue: 3, text: "I can reproduce it. Can I work on it?" });
    expect(el.querySelector(".project-comment-form")).toBeNull();
    expect(text(".project-issue[data-key='issue-3'] .project-issue-state")).toBe("Open · assigned to you");
  });

  it("Open pull request sends branch and title and shows Maya at work", async () => {
    let finish: (v: CourseView) => void = () => {};
    const forked = course({ fork_url: "/x/fork.git", fork_branches: ["fix-top-customers", "main"] });
    const { opened } = await mount({
      course_open: forked,
      course_open_pr: () => new Promise<CourseView>((r) => (finish = r)),
    });
    expect((el.querySelector<HTMLSelectElement>(".project-branch")!).value).toBe("fix-top-customers");
    el.querySelector<HTMLButtonElement>(".project-open-description")!.click();
    expect(opened).toEqual(["PULL_REQUEST.md"]);
    const title = el.querySelector<HTMLInputElement>(".project-title")!;
    title.value = "Fix top returning one extra customer";
    title.dispatchEvent(new Event("input"));
    el.querySelector<HTMLButtonElement>(".project-open-pr")!.click();
    await flush();
    const [, args] = calls("course_open_pr")[0];
    expect(args).toMatchObject({ branch: "fix-top-customers", title: "Fix top returning one extra customer" });
    expect(typeof args.runId).toBe("string");
    expect(text(".project-live")).toBe("Running the checks, then Maya reviews");
    (args.onEvent as Channel).onmessage({ kind: "progress", line: "Reading queries/top_customers.sql" });
    expect(text(".project-live")).toBe("Maya is reviewing: Reading queries/top_customers.sql");
    invoke.mockImplementationOnce(async () => undefined);
    el.querySelector<HTMLButtonElement>(".project-stop")!.click();
    expect(calls("ai_cancel")[0][1]).toEqual({ runId: args.runId });
    finish(course({ fork_url: "/x/fork.git", pr: pr() }));
    await flush();
    expect(el.querySelector(".project-live")).toBeNull();
    expect(text(".project-pr-title")).toBe("#5 Fix top returning one extra customer");
  });

  it("an open pull request shows its checks, conflicts and the review", async () => {
    await mount({ course_open: course({ fork_url: "/x/fork.git", pr: pr(), events: ["Maya merged #4: Round totals and sort ties by customer"] }) });
    expect(text(".project-state")).toBe("Changes requested · fix-top-customers into main");
    expect(texts(".project-check .project-check-name")).toEqual(["Tests", "Lint"]);
    expect(texts(".project-check-result")).toEqual(["Passed", "Failed"]);
    const output = el.querySelectorAll<HTMLElement>(".project-check-output")[1];
    expect(output.hidden).toBe(true);
    el.querySelectorAll<HTMLButtonElement>(".project-show-output")[1].click();
    expect(output.hidden).toBe(false);
    expect(output.textContent).toContain("keyword limit");
    expect(text(".project-status")).toBe("Has conflicts with main");
    expect(text(".project-review strong")).toBe("maya-chen · Requested changes");
    expect(text(".project-place")).toBe("tests/test_report.py:30");
    expect(text(".project-note p")).toBe("While you were working I merged #4.");
    expect(text(".project-event")).toBe("Maya merged #4: Round totals and sort ties by customer");
    expect(text(".project-rereview")).toBe("Ask for review again");
  });

  it("a merged pull request shows Merged and no review button", async () => {
    await mount({ course_open: course({ fork_url: "/x/fork.git", pr: pr({ state: "merged", status: "up_to_date" }) }) });
    expect(el.querySelector(".project-state")?.classList.contains("merged")).toBe(true);
    expect(text(".project-state")).toContain("Merged");
    expect(el.querySelector(".project-rereview")).toBeNull();
    expect(el.querySelector(".project-status")).toBeNull();
  });

  it("Ask for review again calls course_request_review", async () => {
    await mount({ course_open: course({ fork_url: "/x/fork.git", pr: pr({ status: "up_to_date" }) }), course_request_review: course({ fork_url: "/x/fork.git", pr: pr({ state: "merged", status: "up_to_date" }) }) });
    expect(text(".project-status")).toBe("Up to date with main");
    el.querySelector<HTMLButtonElement>(".project-rereview")!.click();
    await flush();
    expect(calls("course_request_review")).toHaveLength(1);
    expect(text(".project-state")).toContain("Merged");
  });
});
