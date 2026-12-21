import { FitAddon } from "@xterm/addon-fit";
import { Terminal } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
import { api } from "../api";
import { errorText, h } from "../ui/dom";
import { plus, x } from "../ui/icons";
import { findFileRefs, resolveRef } from "./fileLinks";

const MIN_HEIGHT = 120;
const MAX_SHARE = 0.7;

interface Tab {
  name: string;
  term: Terminal;
  fit: FitAddon;
  /** Resolves to the PTY id, or null when the shell could not start. */
  pty: Promise<number | null>;
  ptyId: number | null;
  exited: boolean;
  body: HTMLElement;
  button: HTMLElement;
}

export interface RunOptions {
  newTerminal?: boolean;
  /** Send Ctrl+C first and wait 150 ms, so a running program stops. */
  interrupt?: boolean;
  /** False types the command without Enter, so it can be edited first. */
  enter?: boolean;
}
export interface FileLinkTarget {
  /** The activity folder on disk, for absolute paths in tracebacks. */
  folderAbs: string;
  /** Open a workspace path at a line and column. */
  open(path: string, line: number, col: number): void;
}

export interface TerminalPanel {
  el: HTMLElement;
  /** Type `command` (+ Enter unless `enter` is false) into a terminal and show it. */
  run(command: string, options?: RunOptions): Promise<void>;
  newTerminal(): Tab;
  killActive(): void;
  show(): void;
  toggle(): void;
  isVisible(): boolean;
  /** Kill every PTY and dispose every xterm. */
  dispose(): void;
}

/** Bottom panel with terminal tabs, each a login shell in `folder`. */
export function createTerminalPanel(
  folder: string,
  host: HTMLElement,
  onVisibility: (visible: boolean) => void,
  links?: FileLinkTarget,
): TerminalPanel {
  const tabs: Tab[] = [];
  let active: Tab | null = null;
  let counter = 0;
  let disposed = false;

  const strip = h("div", { class: "panel-tabs", role: "tablist", "aria-label": "Terminals" });
  const bodies = h("div", { class: "panel-bodies" });
  const handle = h("div", { class: "panel-resize", role: "separator", "aria-orientation": "horizontal", "aria-label": "Resize terminal panel" });
  const el = h(
    "section",
    { class: "panel", "aria-label": "Terminal" },
    handle,
    h(
      "div",
      { class: "panel-header" },
      strip,
      h("span", { class: "panel-spacer" }),
      h("button", { class: "icon-btn panel-new", "aria-label": "New terminal", title: "New terminal", onclick: () => select(newTerminal()) }, plus(14)),
      h("button", { class: "icon-btn panel-kill", "aria-label": "Kill terminal", title: "Kill terminal", onclick: () => killActive() }, x(14)),
    ),
    bodies,
  );

  const fitTab = (tab: Tab) => {
    if (tab.body.hidden || el.hidden) return;
    try {
      tab.fit.fit();
    } catch {
      // Not laid out yet.
    }
    if (tab.ptyId !== null) void api.ptyResize(tab.ptyId, tab.term.cols, tab.term.rows).catch(() => {});
  };

  const resizeObserver = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => active && fitTab(active));
  resizeObserver?.observe(bodies);

  function select(tab: Tab): void {
    active = tab;
    for (const t of tabs) {
      const on = t === tab;
      t.body.hidden = !on;
      t.button.classList.toggle("active", on);
      t.button.setAttribute("aria-selected", String(on));
    }
    fitTab(tab);
  }

  function newTerminal(): Tab {
    counter += 1;
    const term = new Terminal({
      fontFamily: 'ui-monospace, "SF Mono", Menlo, monospace',
      fontSize: 13,
      cursorBlink: true,
      theme: { background: "#141414", foreground: "#ededed", cursor: "#ffd23f", selectionBackground: "#3a3a3a" },
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    // src/main.rs:4:5 and File "main.py", line 12 open the file at that line.
    if (links) {
      term.registerLinkProvider({
        provideLinks(y, callback) {
          const text = term.buffer.active.getLine(y - 1)?.translateToString(true) ?? "";
          const found = findFileRefs(text).flatMap((ref) => {
            const path = resolveRef(ref.path, folder, links.folderAbs);
            if (!path) return [];
            return [
              {
                range: { start: { x: ref.start + 1, y }, end: { x: ref.end, y } },
                text: text.slice(ref.start, ref.end),
                activate: () => links.open(path, ref.line, ref.col),
              },
            ];
          });
          callback(found.length > 0 ? found : undefined);
        },
      });
    }
    const body = h("div", { class: "panel-body", role: "tabpanel" });
    const name = `Terminal ${counter}`;
    const tab: Tab = {
      name,
      term,
      fit,
      pty: Promise.resolve(null),
      ptyId: null,
      exited: false,
      body,
      button: h("button", { class: "panel-tab", role: "tab", "aria-selected": "false", onclick: () => select(tab) }, name),
    };
    tabs.push(tab);
    strip.append(tab.button);
    bodies.append(body);
    term.open(body);
    term.onData((data) => {
      if (tab.ptyId !== null) void api.ptyWrite(tab.ptyId, data).catch(() => {});
    });
    tab.pty = api
      .ptySpawn(folder, term.cols, term.rows, (e) => {
        if (e.kind === "data") term.write(e.data);
        else {
          tab.exited = true;
          tab.ptyId = null;
          term.write(`\r\n[shell exited${e.code === null ? "" : ` with ${e.code}`}]\r\n`);
        }
      })
      .then((id) => {
        if (disposed || !tabs.includes(tab)) {
          void api.ptyKill(id).catch(() => {});
          return null;
        }
        if (!tab.exited) tab.ptyId = id;
        return tab.ptyId;
      })
      .catch((e) => {
        tab.exited = true;
        term.write(`Could not start the terminal: ${errorText(e)}\r\n`);
        return null;
      });
    select(tab);
    return tab;
  }

  const closeTab = (tab: Tab) => {
    if (tab.ptyId !== null) void api.ptyKill(tab.ptyId).catch(() => {});
    tab.ptyId = null;
    tab.term.dispose();
    tab.body.remove();
    tab.button.remove();
    tabs.splice(tabs.indexOf(tab), 1);
  };

  function killActive(): void {
    if (!active) return;
    const index = tabs.indexOf(active);
    closeTab(active);
    active = null;
    const next = tabs[Math.min(index, tabs.length - 1)];
    if (next) select(next);
  }

  const setVisible = (visible: boolean) => {
    el.hidden = !visible;
    onVisibility(visible);
    if (visible && active) fitTab(active);
  };

  // Drag the top edge to resize: 120px up to 70% of the workbench.
  handle.addEventListener("pointerdown", (down: PointerEvent) => {
    down.preventDefault();
    const startY = down.clientY;
    const startHeight = el.getBoundingClientRect().height;
    const move = (ev: PointerEvent) => {
      const max = Math.max(MIN_HEIGHT, host.clientHeight * MAX_SHARE);
      const height = Math.min(max, Math.max(MIN_HEIGHT, startHeight + startY - ev.clientY));
      el.style.height = `${height}px`;
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      if (active) fitTab(active);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  });

  return {
    el,
    async run(command, options = {}) {
      const tab = options.newTerminal || !active || active.exited ? newTerminal() : active;
      select(tab);
      setVisible(true);
      const id = await tab.pty;
      if (id === null || disposed) return;
      if (options.interrupt) {
        await api.ptyWrite(id, "\x03").catch(() => {});
        await new Promise((r) => setTimeout(r, 150));
        if (disposed || tab.ptyId === null) return;
      }
      await api.ptyWrite(id, options.enter === false ? command : `${command}\r`).catch(() => {});
      tab.term.focus();
    },
    newTerminal,
    killActive,
    show: () => setVisible(true),
    toggle: () => setVisible(!!el.hidden),
    isVisible: () => !el.hidden,
    dispose() {
      disposed = true;
      resizeObserver?.disconnect();
      for (const tab of [...tabs]) closeTab(tab);
      active = null;
    },
  };
}
