import { FitAddon } from "@xterm/addon-fit";
import { SearchAddon } from "@xterm/addon-search";
import { Terminal } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
import { api, type PtyEvent } from "../api";
import { register } from "../editCommands";
import { errorText, h } from "../ui/dom";
import { createFindBar, xtermBackend, type FindBar } from "../ui/findBar";
import { plus, x } from "../ui/icons";
import { findFileRefs, resolveRef } from "./fileLinks";

const MIN_HEIGHT = 120;
const MAX_SHARE = 0.7;

interface Tab {
  name: string;
  /** The workspace folder its shell started in. */
  cwd: string;
  term: Terminal;
  fit: FitAddon;
  /** Resolves to the PTY id, or null when the shell could not start. */
  pty: Promise<number | null>;
  ptyId: number | null;
  exited: boolean;
  body: HTMLElement;
  button: HTMLElement;
  /** Null when the search add-on failed to load; Cmd+F then does nothing. */
  search: SearchAddon | null;
  find: FindBar | null;
  unregister: () => void;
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

export interface NoticeAction {
  label: string;
  onClick(): void;
}

export interface TerminalPanel {
  el: HTMLElement;
  /** Type `command` (+ Enter unless `enter` is false) into a terminal and show it. */
  run(command: string, options?: RunOptions): Promise<void>;
  newTerminal(): Tab;
  killActive(): void;
  /** A tab left of the terminals that cannot be closed and has no shell (the Check tab). */
  addFixedTab(name: string, body: HTMLElement): void;
  /** Shows the fixed tab; Run still goes to the last terminal and brings it back. */
  selectFixed(): void;
  show(): void;
  toggle(): void;
  isVisible(): boolean;
  /** A one-line notice at the top of the panel (Run blocked by an unsaved file). */
  showNotice(text: string, actions: NoticeAction[]): void;
  clearNotice(): void;
  /** Kill every PTY and dispose every xterm. */
  dispose(): void;
}

/**
 * Bottom panel with terminal tabs, each a login shell in `folder`. With
 * `fallback` (the activity folder, when `folder` is a project folder inside
 * it), a shell that cannot start in `folder` starts in `fallback` and says so.
 */
export function createTerminalPanel(
  folder: string,
  host: HTMLElement,
  onVisibility: (visible: boolean) => void,
  links?: FileLinkTarget,
  fallback?: string,
): TerminalPanel {
  const tabs: Tab[] = [];
  /** The folder `links.folderAbs` is on disk: the activity folder. */
  const base = fallback ?? folder;
  const absOf = (cwd: string, abs: string) => (cwd === base ? abs : `${abs.replace(/\/+$/, "")}${cwd.slice(base.length)}`);
  /** The last selected terminal: the one Run, Kill and fitting use. */
  let activeTerminal: Tab | null = null;
  /** What the panel shows: a terminal, the fixed tab, or nothing yet. */
  let selected: Tab | "fixed" | null = null;
  let fixed: { button: HTMLElement; body: HTMLElement } | null = null;
  let counter = 0;
  let disposed = false;

  const strip = h("div", { class: "panel-tabs", role: "tablist", "aria-label": "Terminals" });
  const bodies = h("div", { class: "panel-bodies" });
  const handle = h("div", { class: "panel-resize", role: "separator", "aria-orientation": "horizontal", "aria-label": "Resize terminal panel" });
  const notice = h("div", { class: "panel-notice", role: "alert", hidden: true });
  const el = h(
    "section",
    { class: "panel", "aria-label": "Terminal" },
    handle,
    notice,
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

  const killButton = () => el.querySelector<HTMLButtonElement>(".panel-kill")!;
  const fitTab = (tab: Tab) => {
    if (tab.body.hidden || el.hidden) return;
    try {
      tab.fit.fit();
    } catch {
      // Not laid out yet.
    }
    if (tab.ptyId !== null) void api.ptyResize(tab.ptyId, tab.term.cols, tab.term.rows).catch(() => {});
  };

  const resizeObserver = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => fitShown());
  resizeObserver?.observe(bodies);

  /** Only a shown terminal is fitted; the fixed tab has no terminal. */
  const fitShown = () => {
    if (selected && selected !== "fixed") fitTab(selected);
  };
  const markSelected = () => {
    for (const t of tabs) {
      const on = t === selected;
      t.body.hidden = !on;
      t.button.classList.toggle("active", on);
      t.button.setAttribute("aria-selected", String(on));
    }
    if (fixed) {
      const on = selected === "fixed";
      fixed.body.hidden = !on;
      fixed.button.classList.toggle("active", on);
      fixed.button.setAttribute("aria-selected", String(on));
    }
    const kill = killButton();
    kill.disabled = selected === "fixed";
    kill.title = selected === "fixed" ? "Select a terminal to close it" : "Kill terminal";
  };

  function select(tab: Tab): void {
    activeTerminal = tab;
    selected = tab;
    markSelected();
    fitTab(tab);
  }

  function selectFixed(): void {
    if (!fixed) return;
    selected = "fixed";
    markSelected();
  }

  function newTerminal(): Tab {
    counter += 1;
    const term = new Terminal({
      // The search add-on's highlights and result count use the decoration API.
      allowProposedApi: true,
      fontFamily: 'ui-monospace, "SF Mono", Menlo, monospace',
      fontSize: 13,
      cursorBlink: true,
      theme: { background: "#141414", foreground: "#ededed", cursor: "#ffd23f", selectionBackground: "#3a3a3a" },
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    let search: SearchAddon | null;
    try {
      search = new SearchAddon();
      term.loadAddon(search);
    } catch (e) {
      search = null;
      console.error("Terminal search is not available:", e);
    }
    // src/main.rs:4:5 and File "main.py", line 12 open the file at that line.
    if (links) {
      term.registerLinkProvider({
        provideLinks(y, callback) {
          const text = term.buffer.active.getLine(y - 1)?.translateToString(true) ?? "";
          const found = findFileRefs(text).flatMap((ref) => {
            const path = resolveRef(ref.path, tab.cwd, absOf(tab.cwd, links.folderAbs));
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
      cwd: folder,
      term,
      fit,
      pty: Promise.resolve(null),
      ptyId: null,
      exited: false,
      body,
      button: h("button", { class: "panel-tab", role: "tab", "aria-selected": "false", onclick: () => select(tab) }, name),
      search,
      find: null,
      // Select All selects the terminal's text; shells have no undo, so Undo and
      // Redo do nothing rather than editing xterm's hidden textarea.
      unregister: register({
        name: "terminal",
        owns: () => !!term.textarea && term.textarea === document.activeElement,
        run: (cmd) => {
          if (cmd === "selectAll") term.selectAll();
          return true;
        },
      }),
    };
    tabs.push(tab);
    strip.append(tab.button);
    bodies.append(body);
    term.open(body);
    // Cmd+F opens the find bar over this terminal instead of reaching the shell.
    term.attachCustomKeyEventHandler((ev) => {
      if (ev.type !== "keydown" || !ev.metaKey || ev.shiftKey || ev.altKey || ev.key.toLowerCase() !== "f") return true;
      openFind(tab);
      return false;
    });
    term.onData((data) => {
      if (tab.ptyId !== null) void api.ptyWrite(tab.ptyId, data).catch(() => {});
    });
    const onEvent = (e: PtyEvent) => {
      if (e.kind === "data") term.write(e.data);
      else {
        tab.exited = true;
        tab.ptyId = null;
        term.write(`\r\n[shell exited${e.code === null ? "" : ` with ${e.code}`}]\r\n`);
      }
    };
    tab.pty = api
      .ptySpawn(folder, term.cols, term.rows, onEvent)
      .catch((e) => {
        if (!fallback) throw e;
        // The project folder is missing (deleted, or setup never made it): start in the activity folder.
        tab.cwd = fallback;
        term.write(`\x1b[2m${folder.slice(fallback.length + 1)}/ is missing, so this terminal starts in the activity folder.\x1b[0m\r\n`);
        return api.ptySpawn(fallback, term.cols, term.rows, onEvent);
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

  function openFind(tab: Tab): void {
    if (!tab.search) return;
    if (tab.find) return tab.find.focus();
    tab.find = createFindBar(tab.body, xtermBackend(tab.term, tab.search), () => {
      tab.find = null;
    });
  }
  const closeTab = (tab: Tab) => {
    tab.unregister();
    if (tab.ptyId !== null) void api.ptyKill(tab.ptyId).catch(() => {});
    tab.ptyId = null;
    tab.term.dispose();
    tab.body.remove();
    tab.button.remove();
    tabs.splice(tabs.indexOf(tab), 1);
  };

  function killActive(): void {
    if (!activeTerminal) return;
    const index = tabs.indexOf(activeTerminal);
    const wasShown = selected === activeTerminal;
    closeTab(activeTerminal);
    activeTerminal = null;
    const next = tabs[Math.min(index, tabs.length - 1)];
    if (!wasShown) {
      // The Check tab stays shown; the next terminal is the one Run uses.
      activeTerminal = next ?? null;
      return;
    }
    selected = null;
    if (next) select(next);
    else markSelected();
  }

  const setVisible = (visible: boolean) => {
    el.hidden = !visible;
    onVisibility(visible);
    if (visible) fitShown();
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
      fitShown();
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  });

  return {
    el,
    async run(command, options = {}) {
      const tab = options.newTerminal || !activeTerminal || activeTerminal.exited ? newTerminal() : activeTerminal;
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
    addFixedTab(name, body) {
      if (fixed) return;
      const button = h("button", { class: "panel-tab panel-tab-fixed", role: "tab", "aria-selected": "false", onclick: () => selectFixed() }, name);
      body.classList.add("panel-body", "panel-fixed");
      body.setAttribute("role", "tabpanel");
      fixed = { button, body };
      strip.prepend(button);
      bodies.prepend(body);
      markSelected();
    },
    selectFixed,
    show: () => setVisible(true),
    toggle: () => setVisible(!!el.hidden),
    isVisible: () => !el.hidden,
    showNotice(text, actions) {
      notice.replaceChildren(
        h("span", { class: "panel-notice-text" }, text),
        ...actions.map((a) => h("button", { class: "btn btn-quiet panel-notice-action", onclick: () => a.onClick() }, a.label)),
      );
      notice.hidden = false;
      setVisible(true);
    },
    clearNotice() {
      notice.hidden = true;
      notice.replaceChildren();
    },
    dispose() {
      disposed = true;
      resizeObserver?.disconnect();
      for (const tab of [...tabs]) closeTab(tab);
      activeTerminal = null;
      selected = null;
    },
  };
}
