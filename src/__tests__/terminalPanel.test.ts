import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.hoisted(() => vi.fn());
/** Every FitAddon.fit() call, by terminal number (1-based). */
const fits = vi.hoisted(() => [] as number[]);
const termCount = vi.hoisted(() => ({ n: 0 }));

vi.mock("@tauri-apps/api/core", () => ({
  invoke,
  Channel: class<T> {
    onmessage: (msg: T) => void = () => {};
  },
}));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));
vi.mock("@xterm/xterm", () => ({
  Terminal: class {
    cols = 80;
    rows = 24;
    number = ++termCount.n;
    buffer = { active: { getLine: () => ({ translateToString: () => "" }) } };
    textarea = document.createElement("textarea");
    attachCustomKeyEventHandler() {}
    registerLinkProvider() {}
    loadAddon(addon: { owner?: number }) {
      addon.owner = this.number;
    }
    open(el: HTMLElement) {
      el.append(Object.assign(document.createElement("div"), { className: "xterm" }));
    }
    write() {}
    onData() {}
    focus() {}
    dispose() {}
  },
}));
vi.mock("@xterm/addon-fit", () => ({
  FitAddon: class {
    owner = 0;
    fit() {
      fits.push(this.owner);
    }
  },
}));
vi.mock("@xterm/addon-search", () => ({
  SearchAddon: class {
    owner = 0;
    onDidChangeResults = () => ({ dispose() {} });
  },
}));

import { createTerminalPanel, type TerminalPanel } from "../workbench/terminalPanel";

let panel: TerminalPanel;
let host: HTMLElement;
const flush = async () => {
  for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0));
};
const writes = () => invoke.mock.calls.filter((c) => c[0] === "pty_write").map((c) => c[1] as { id: number; data: string });
const tabs = () => [...panel.el.querySelectorAll(".panel-tab")].map((b) => b.textContent);
const selectedTab = () => panel.el.querySelector('.panel-tab[aria-selected="true"]')?.textContent;
const kill = () => panel.el.querySelector<HTMLButtonElement>(".panel-kill")!;
const checkBody = () => panel.el.querySelector<HTMLElement>(".panel-fixed")!;

beforeEach(() => {
  fits.length = 0;
  termCount.n = 0;
  invoke.mockReset();
  let pty = 7;
  invoke.mockImplementation(async (cmd: string) => {
    if (cmd === "pty_spawn") return pty++;
    return undefined;
  });
  host = document.createElement("div");
  document.body.append(host);
  panel = createTerminalPanel("activities/x", host, () => {});
  host.append(panel.el);
});
afterEach(() => {
  vi.useRealTimers();
  panel.dispose();
  host.remove();
});

describe("terminal panel with a Check tab", () => {
  it("Check then Run: the command goes to Terminal 1, which is selected again", async () => {
    panel.newTerminal();
    panel.addFixedTab("Check", document.createElement("div"));
    expect(tabs()).toEqual(["Check", "Terminal 1"]);
    panel.selectFixed();
    expect(selectedTab()).toBe("Check");
    expect(checkBody().hidden).toBe(false);
    expect(panel.el.querySelector<HTMLElement>(".panel-body:not(.panel-fixed)")!.hidden).toBe(true);
    await panel.run("cargo run");
    await flush();
    expect(writes()).toEqual([{ id: 7, data: "cargo run\r" }]);
    expect(selectedTab()).toBe("Terminal 1");
    expect(checkBody().hidden).toBe(true);
    expect(tabs()).toEqual(["Check", "Terminal 1"]);
  });

  it("Kill is disabled only while Check is selected", () => {
    panel.newTerminal();
    panel.addFixedTab("Check", document.createElement("div"));
    expect(kill().disabled).toBe(false);
    panel.selectFixed();
    expect(kill().disabled).toBe(true);
    expect(kill().title).toBe("Select a terminal to close it");
    panel.el.querySelector<HTMLElement>(".panel-tab:not(.panel-tab-fixed)")!.click();
    expect(kill().disabled).toBe(false);
    expect(kill().title).toBe("Kill terminal");
  });

  it("never fits the terminal while Check is shown", () => {
    panel.newTerminal();
    panel.addFixedTab("Check", document.createElement("div"));
    panel.selectFixed();
    fits.length = 0;
    // Showing the panel and dragging its edge fit only a shown terminal.
    panel.toggle();
    panel.toggle();
    panel.el.querySelector(".panel-resize")!.dispatchEvent(Object.assign(new Event("pointerdown"), { clientY: 0 }));
    window.dispatchEvent(new Event("pointerup"));
    expect(fits).toEqual([]);
    panel.el.querySelector<HTMLElement>(".panel-tab:not(.panel-tab-fixed)")!.click();
    expect(fits).toEqual([1]);
  });

  it("Run with no terminal creates one", async () => {
    panel.addFixedTab("Check", document.createElement("div"));
    panel.selectFixed();
    await panel.run("ls");
    await flush();
    expect(tabs()).toEqual(["Check", "Terminal 1"]);
    expect(selectedTab()).toBe("Terminal 1");
    expect(writes()).toEqual([{ id: 7, data: "ls\r" }]);
  });

  it("closing the last terminal while Check is shown leaves Check shown; the next Run makes a terminal", async () => {
    panel.newTerminal();
    panel.addFixedTab("Check", document.createElement("div"));
    panel.selectFixed();
    panel.killActive();
    expect(tabs()).toEqual(["Check"]);
    expect(selectedTab()).toBe("Check");
    await panel.run("ls");
    await flush();
    expect(tabs()).toEqual(["Check", "Terminal 2"]);
    expect(selectedTab()).toBe("Terminal 2");
  });
});
