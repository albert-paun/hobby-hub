import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SetupPlan } from "../api";
import { catalog, progressView } from "./fixtures";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({
  invoke,
  Channel: class<T> {
    onmessage: (msg: T) => void = () => {};
  },
}));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn(() => Promise.resolve()) }));

import { setupDialog, stepLabel } from "../components/setupDialog";

const plan: SetupPlan = {
  activity_id: "rust-book",
  folder: "/home/me/HobbyHub/activities/rust-book",
  steps: [
    { kind: "require_tool", tool: "cargo", description: "cargo", check: ["cargo", "--version"], argv: [], needed: false, note: null },
    {
      kind: "require_tool",
      tool: "mitmproxy",
      description: "mitmproxy",
      check: ["mitmproxy", "--version"],
      argv: ["brew", "install", "mitmproxy"],
      needed: true,
      note: null,
    },
    { kind: "scaffold", tool: null, description: "starter files (rust-hello)", check: [], argv: [], needed: true, note: null },
    { kind: "run", tool: null, description: "npm install", check: [], argv: ["npm", "install"], needed: true, note: "Download the libraries the project uses" },
  ],
};

const flush = () => new Promise((r) => setTimeout(r, 0));
const rustBook = catalog.activities.find((a) => a.id === "rust-book")!;
type Channel = { onmessage: (e: unknown) => void };

beforeEach(() => {
  invoke.mockReset();
});

const scaffoldOnly: SetupPlan = {
  activity_id: "rust-book",
  folder: plan.folder,
  steps: [
    { kind: "require_tool", tool: "cargo", description: "cargo", check: ["cargo", "--version"], argv: [], needed: false, note: null },
    { kind: "scaffold", tool: null, description: "starter files (rust-hello)", check: [], argv: [], needed: true, note: null },
  ],
};

const rows = (el: Element) =>
  [...el.querySelectorAll<HTMLElement>(".setup-step")].map((li) => [
    li.querySelector(".step-label")?.textContent,
    li.querySelector(".step-cmd")?.textContent ?? null,
    li.dataset.state,
  ]);

describe("setup screen", () => {
  it("sets up at once when only starter files are needed", async () => {
    const done = vi.fn();
    let finish: (v: unknown) => void = () => {};
    invoke.mockImplementation((cmd: string) => {
      if (cmd === "get_setup_plan") return Promise.resolve(scaffoldOnly);
      if (cmd === "run_setup") return new Promise((r) => (finish = r));
      return Promise.reject(new Error(`unexpected ${cmd}`));
    });
    const dialog = await setupDialog(rustBook, done, "Coding");
    expect(invoke).toHaveBeenCalledWith("run_setup", expect.objectContaining({ id: "rust-book" }));
    expect(dialog.querySelector(".setup-status")?.textContent).toBe("Setting up…");
    expect(dialog.querySelector<HTMLElement>(".setup-plan")!.hidden).toBe(true);
    expect(dialog.querySelector<HTMLButtonElement>(".setup-go")!.hidden).toBe(true);
    expect(dialog.querySelector("h1")?.textContent).toBe(rustBook.title);
    expect(dialog.querySelector(".back")?.textContent).toBe("Coding");
    expect(dialog.querySelector(".back svg")).not.toBeNull();
    expect(dialog.querySelector(".meta")?.textContent).toBe("Beginner · 3-4 evenings · +30 points");
    finish(progressView({ setup_done: { "rust-book": plan.folder } }));
    await flush();
    expect(done).toHaveBeenCalledOnce();
  });

  it("lists an install plan and waits for Set up and open", async () => {
    invoke.mockImplementation(async (cmd: string) => {
      if (cmd === "get_setup_plan") return plan;
      throw new Error(`unexpected ${cmd}`);
    });
    const dialog = await setupDialog(rustBook, () => {});
    expect(dialog.querySelector(".setup-lead")?.textContent).toBe("Hobby Hub will:");
    expect(rows(dialog)).toEqual([
      ["cargo is already installed", null, "done"],
      ["Install mitmproxy", "brew install mitmproxy", "pending"],
      ["Create the starter files", null, "pending"],
      ["Download the libraries the project uses", "npm install", "pending"],
    ]);
    expect(dialog.querySelector(".setup-folder-line")?.textContent).toBe(`Files go in ${plan.folder}`);
    const buttons = [...dialog.querySelectorAll("button")];
    expect(buttons.map((b) => b.textContent)).toEqual(["Set up and open"]);
    expect(dialog.querySelector(".setup-details")).not.toBeNull();
    expect(dialog.querySelector<HTMLDetailsElement>(".setup-details")!.open).toBe(false);
    expect(invoke.mock.calls.map((c) => c[0])).toEqual(["get_setup_plan"]);
  });

  it("marks rows while running, streams the log and reports done", async () => {
    const done = vi.fn();
    let states: (string | null | undefined)[][] = [];
    invoke.mockImplementation(async (cmd: string, args?: { onEvent: Channel }) => {
      if (cmd === "get_setup_plan") return plan;
      if (cmd === "run_setup") {
        args!.onEvent.onmessage({ kind: "step", description: "install mitmproxy: brew install mitmproxy" });
        args!.onEvent.onmessage({ kind: "step", description: "starter files (rust-hello)" });
        args!.onEvent.onmessage({ kind: "step", description: "npm install" });
        args!.onEvent.onmessage({ kind: "log", line: "added 3 packages" });
        states = rows(dialog).map((r) => [r[2]]);
        args!.onEvent.onmessage({ kind: "done", folder: plan.folder });
        return progressView({ setup_done: { "rust-book": plan.folder } });
      }
      throw new Error(`unexpected ${cmd}`);
    });
    const dialog = await setupDialog(rustBook, done);
    dialog.querySelector<HTMLButtonElement>(".setup-go")!.click();
    await flush();
    expect(states).toEqual([["done"], ["done"], ["done"], ["running"]]);
    expect(rows(dialog).map((r) => r[2])).toEqual(["done", "done", "done", "done"]);
    const log = dialog.querySelector(".setup-details .setup-log")!;
    expect(log.textContent).toContain("added 3 packages");
    expect(log.textContent).toContain("Ready in");
    expect(done).toHaveBeenCalledOnce();
  });

  it("shows the failed step, the work-network note and Try again", async () => {
    invoke.mockImplementation(async (cmd: string, args?: { onEvent: Channel }) => {
      if (cmd === "get_setup_plan") return plan;
      args!.onEvent.onmessage({ kind: "step", description: "install mitmproxy: brew install mitmproxy" });
      args!.onEvent.onmessage({ kind: "step", description: "npm install" });
      args!.onEvent.onmessage({ kind: "failed", step: "npm install", stderr_tail: "ECONNREFUSED" });
      throw "npm install: ECONNREFUSED";
    });
    const dialog = await setupDialog(rustBook, () => {});
    dialog.querySelector<HTMLButtonElement>(".setup-go")!.click();
    await flush();
    expect(rows(dialog).map((r) => r[2])).toEqual(["done", "done", "pending", "failed"]);
    expect(dialog.querySelector(".setup-failure")?.textContent).toBe(
      "This step failed. If it is a download, a school or work network may be blocking it; you can do this activity on another network or computer.",
    );
    expect(dialog.querySelector<HTMLElement>(".setup-failure")!.hidden).toBe(false);
    expect(dialog.querySelector(".setup-details .setup-error")?.textContent).toBe("ECONNREFUSED");
    const button = dialog.querySelector<HTMLButtonElement>(".setup-go")!;
    expect(button.textContent).toBe("Try again");
    expect(button.disabled).toBe(false);
  });

  it("shows the plan and Try again when an automatic setup fails", async () => {
    invoke.mockImplementation(async (cmd: string, args?: { onEvent: Channel }) => {
      if (cmd === "get_setup_plan") return scaffoldOnly;
      args!.onEvent.onmessage({ kind: "failed", step: "starter files", stderr_tail: "disk full" });
      throw "starter files: disk full";
    });
    const dialog = await setupDialog(rustBook, () => {});
    await flush();
    expect(dialog.querySelector<HTMLElement>(".setup-plan")!.hidden).toBe(false);
    expect(rows(dialog).map((r) => r[2])).toEqual(["done", "failed"]);
    expect(dialog.querySelector<HTMLButtonElement>(".setup-go")!.hidden).toBe(false);
    expect(dialog.querySelector(".setup-go")?.textContent).toBe("Try again");
  });

  it("labels every kind of step", () => {
    const base = { tool: null, description: "", check: [], argv: [] as string[], note: null };
    expect(stepLabel({ ...base, kind: "require_tool", tool: "cargo", needed: false })).toBe("cargo is already installed");
    expect(stepLabel({ ...base, kind: "require_tool", tool: "uv", argv: ["brew", "install", "uv"], needed: true })).toBe("Install uv");
    expect(stepLabel({ ...base, kind: "require_tool", tool: "cargo", needed: true, note: "Install Rust" })).toBe("cargo is missing");
    expect(stepLabel({ ...base, kind: "scaffold", needed: true })).toBe("Create the starter files");
    expect(stepLabel({ ...base, kind: "run", argv: ["npm", "install"], needed: true, note: "Install the libraries" })).toBe("Install the libraries");
    expect(stepLabel({ ...base, kind: "run", argv: ["npm", "install"], needed: true })).toBe("Run");
    expect(stepLabel({ ...base, kind: "run", argv: ["npm", "install"], needed: false })).toBe("Already done");
  });

  it("shows the note for a missing tool without an installer", async () => {
    invoke.mockImplementation(async (cmd: string) => {
      if (cmd === "get_setup_plan")
        return {
          ...plan,
          steps: [{ kind: "require_tool", tool: "cargo", description: "cargo", check: [], argv: [], needed: true, note: "Install Rust from rustup.rs" }],
        };
      throw new Error(`unexpected ${cmd}`);
    });
    const dialog = await setupDialog(rustBook, () => {});
    expect(dialog.querySelector(".step-label")?.textContent).toBe("cargo is missing");
    expect(dialog.querySelector(".step-note")?.textContent).toBe("Install Rust from rustup.rs");
  });
});
