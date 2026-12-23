import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.hoisted(() => vi.fn());
const listeners = vi.hoisted(() => new Map<string, (e: { payload: unknown }) => void>());
const terms = vi.hoisted(() => [] as { textarea: HTMLTextAreaElement; selectAll: ReturnType<typeof vi.fn>; written: string[] }[]);

vi.mock("@tauri-apps/api/core", () => ({
  invoke,
  Channel: class<T> {
    onmessage: (msg: T) => void = () => {};
  },
}));
vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async (name: string, cb: (e: { payload: unknown }) => void) => {
    listeners.set(name, cb);
    return () => {};
  }),
}));
// Enough of xterm for a terminal tab: its hidden textarea and selectAll.
vi.mock("@xterm/xterm", () => ({
  Terminal: class {
    cols = 80;
    rows = 24;
    textarea = document.createElement("textarea");
    selectAll = vi.fn();
    written: string[] = [];
    constructor() {
      terms.push(this);
    }
    loadAddon() {}
    registerLinkProvider() {}
    attachCustomKeyEventHandler() {}
    open(el: HTMLElement) {
      el.append(this.textarea);
    }
    onData() {}
    write(data: string) {
      this.written.push(data);
    }
    focus() {}
    dispose() {}
  },
}));
vi.mock("@xterm/addon-fit", () => ({ FitAddon: class { fit() {} } }));
vi.mock("@xterm/addon-search", () => ({ SearchAddon: class {} }));

import { dispatch, recent, register, start } from "../editCommands";
import { createTerminalPanel } from "../workbench/terminalPanel";

const nativeCalls = () => invoke.mock.calls.filter(([cmd]) => cmd === "edit_native").map(([, args]) => (args as { cmd: string }).cmd);
const last = () => recent()[recent().length - 1];
const unregisters: (() => void)[] = [];
const surface = (name: string, owns: () => boolean, result = true) => {
  const run = vi.fn(() => result);
  unregisters.push(register({ name, owns, run }));
  return run;
};

beforeAll(() => start());

beforeEach(() => {
  invoke.mockReset();
  invoke.mockImplementation(async (cmd: string) => (cmd === "pty_spawn" ? 1 : true));
  vi.spyOn(document, "hasFocus").mockReturnValue(true);
});

afterEach(() => {
  for (const u of unregisters.splice(0)) u();
  vi.restoreAllMocks();
  document.body.replaceChildren();
  window.getSelection()?.removeAllRanges();
});

describe("edit command router", () => {
  it("gives the command to the first surface that owns focus", () => {
    const off = surface("off", () => false);
    const first = surface("first", () => true);
    const second = surface("second", () => true);
    expect(dispatch("undo")).toEqual({ cmd: "undo", branch: "surface", surface: "first" });
    expect(off).not.toHaveBeenCalled();
    expect(first).toHaveBeenCalledWith("undo");
    expect(second).not.toHaveBeenCalled();
    expect(nativeCalls()).toEqual([]);
    // Once removed, the next owner gets it.
    unregisters[1]();
    dispatch("redo");
    expect(second).toHaveBeenCalledWith("redo");
  });

  it("falls back to the native responder when the owner declines", () => {
    surface("declines", () => true, false);
    expect(dispatch("redo").branch).toBe("native");
    expect(nativeCalls()).toEqual(["redo"]);
  });

  it("sends input and textarea commands to the native responder", () => {
    const input = document.body.appendChild(document.createElement("input"));
    input.focus();
    expect(dispatch("undo").branch).toBe("native");
    const textarea = document.body.appendChild(document.createElement("textarea"));
    textarea.focus();
    expect(dispatch("selectAll").branch).toBe("native");
    expect(nativeCalls()).toEqual(["undo", "selectAll"]);
  });

  it("goes native when the main page has no focus, even with an owning surface", () => {
    const run = surface("editor", () => true);
    vi.spyOn(document, "hasFocus").mockReturnValue(false);
    expect(dispatch("selectAll")).toEqual({ cmd: "selectAll", branch: "native-unfocused" });
    expect(run).not.toHaveBeenCalled();
    expect(nativeCalls()).toEqual(["selectAll"]);
  });

  it("selects the reader article after a click in it", () => {
    const article = document.body.appendChild(document.createElement("article"));
    article.className = "course-text";
    const para = article.appendChild(document.createElement("p"));
    para.textContent = "Ownership rules.";
    document.body.appendChild(document.createElement("nav")).textContent = "Chrome";
    para.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    expect(dispatch("selectAll").branch).toBe("reader");
    const range = window.getSelection()!.getRangeAt(0);
    expect(range.startContainer).toBe(article);
    expect(range.endContainer).toBe(article);
    expect(nativeCalls()).toEqual([]);
    // Undo is not the reader's.
    expect(dispatch("undo").branch).toBe("native");
    // A focused field wins over the reader.
    const input = document.body.appendChild(document.createElement("input"));
    input.focus();
    expect(dispatch("selectAll").branch).toBe("native");
    expect(nativeCalls()).toEqual(["undo", "selectAll"]);
  });

  it("does not select the reader after a click elsewhere", () => {
    const article = document.body.appendChild(document.createElement("article"));
    article.className = "course-text";
    document.body.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    expect(dispatch("selectAll").branch).toBe("native");
  });

  it("ignores a failing native call", async () => {
    invoke.mockImplementation(async () => {
      throw new Error("no window");
    });
    expect(dispatch("undo").branch).toBe("native");
    await new Promise((r) => setTimeout(r, 0));
  });

  it("acts only on the three menu payloads", () => {
    const listener = listeners.get("edit-command")!;
    expect(listener).toBeDefined();
    const before = recent().length;
    for (const payload of ["find", "copy", "selectall", 42, null]) listener({ payload });
    expect(recent().length).toBe(before);
    expect(nativeCalls()).toEqual([]);
    listener({ payload: "redo" });
    expect(last()).toEqual({ cmd: "redo", branch: "native" });
  });

  it("keeps the last 20 decisions", () => {
    for (let i = 0; i < 25; i++) dispatch(i % 2 ? "undo" : "redo");
    const log = recent();
    expect(log).toHaveLength(20);
    expect(log[19]).toEqual({ cmd: "redo", branch: "native" });
    // A copy, not the live buffer.
    log.length = 0;
    expect(recent()).toHaveLength(20);
  });
});

describe("terminal surface", () => {
  it("selects the terminal's text and swallows undo and redo", async () => {
    terms.length = 0;
    const host = document.body.appendChild(document.createElement("div"));
    const panel = createTerminalPanel("proj", host, () => {});
    host.append(panel.el);
    panel.newTerminal();
    const term = terms[0];
    term.textarea.focus();
    expect(dispatch("undo")).toEqual({ cmd: "undo", branch: "surface", surface: "terminal" });
    expect(dispatch("redo").branch).toBe("surface");
    expect(dispatch("selectAll").branch).toBe("surface");
    expect(term.selectAll).toHaveBeenCalledTimes(1);
    expect(nativeCalls()).toEqual([]);
    // Without focus in the terminal, the command is not the terminal's.
    term.textarea.blur();
    expect(dispatch("undo").branch).toBe("native");
    // Closing the tab removes its surface (the textarea is kept focused outside the tab).
    document.body.append(term.textarea);
    term.textarea.focus();
    panel.killActive();
    expect(dispatch("undo").branch).toBe("native");
    panel.dispose();
  });
});
