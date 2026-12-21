import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Catalog, CheckResult } from "../api";
import { catalog, courseIndex, coursePages, progressView } from "./fixtures";

const invoke = vi.hoisted(() => vi.fn());
interface LinkStub {
  range: { start: { x: number; y: number }; end: { x: number; y: number } };
  text: string;
  activate(): void;
}
interface TermState {
  written: string[];
  disposed: boolean;
  onDataCb?: (d: string) => void;
  /** Lines the terminal shows, for the link provider. */
  lines: string[];
  provideLinks?: (y: number, cb: (links: LinkStub[] | undefined) => void) => void;
}
const terms = vi.hoisted(() => [] as TermState[]);
const recorder = vi.hoisted(() => {
  interface Handlers {
    onDirtyChange(path: string, dirty: boolean): void;
    onCursor(line: number, col: number): void;
    onSave(): void;
  }
  // Stands in for the Monaco CodeEditor and records what the workbench does with it.
  function makeRecorder(handlers: Handlers) {
    const docs = new Map<string, { text: string; dirty: boolean }>();
    let active: string | null = null;
    const rec = {
      handlers,
      opened: [] as string[],
      saved: [] as string[],
      revealed: [] as [number, number][],
      disposed: false,
      openDocument(path: string, text: string) {
        if (!docs.has(path)) docs.set(path, { text, dirty: false });
        active = path;
        rec.opened.push(path);
        handlers.onCursor(1, 1);
      },
      closeDocument(path: string) {
        docs.delete(path);
        if (active === path) active = null;
      },
      activePath: () => active,
      getText: (path: string) => docs.get(path)?.text ?? "",
      markSaved(path: string) {
        rec.saved.push(path);
        const d = docs.get(path);
        if (d?.dirty) {
          d.dirty = false;
          handlers.onDirtyChange(path, false);
        }
      },
      isDirty: (path: string) => docs.get(path)?.dirty ?? false,
      dirtyPaths: () => [...docs].filter(([, d]) => d.dirty).map(([p]) => p),
      layout() {},
      focus() {},
      reveal(line: number, col: number) {
        rec.revealed.push([line, col]);
      },
      dispose() {
        rec.disposed = true;
      },
      /** Simulate typing into a document. */
      edit(path: string, text: string) {
        const d = docs.get(path)!;
        d.text = text;
        d.dirty = true;
        handlers.onDirtyChange(path, true);
      },
    };
    return rec;
  }
  return { editors: [] as ReturnType<typeof makeRecorder>[], makeRecorder };
});

vi.mock("@tauri-apps/api/core", () => ({
  invoke,
  Channel: class<T> {
    onmessage: (msg: T) => void = () => {};
  },
}));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn(() => Promise.resolve()) }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));
// jsdom has no canvas or matchMedia, so xterm is replaced by a recorder.
vi.mock("@xterm/xterm", () => ({
  Terminal: class {
    cols = 80;
    rows = 24;
    state: TermState = { written: [], disposed: false, lines: [] };
    buffer = { active: { getLine: (i: number) => ({ translateToString: () => this.state.lines[i] ?? "" }) } };
    constructor() {
      terms.push(this.state);
    }
    registerLinkProvider(provider: { provideLinks: TermState["provideLinks"] }) {
      this.state.provideLinks = provider.provideLinks;
    }
    loadAddon() {}
    open(el: HTMLElement) {
      el.append(Object.assign(document.createElement("div"), { className: "xterm" }));
    }
    write(data: string) {
      this.state.written.push(data);
    }
    onData(cb: (d: string) => void) {
      this.state.onDataCb = cb;
    }
    focus() {}
    dispose() {
      this.state.disposed = true;
    }
  },
}));
vi.mock("@xterm/addon-fit", () => ({ FitAddon: class { fit() {} } }));
vi.mock("../workbench/monaco", () => ({
  createCodeEditor: (_parent: HTMLElement, handlers: Parameters<typeof recorder.makeRecorder>[0]) => {
    const rec = recorder.makeRecorder(handlers);
    recorder.editors.push(rec);
    return rec;
  },
}));

import { openUrl } from "@tauri-apps/plugin-opener";
import { disposeWorkbench, renderWorkbench } from "../workbench";
import { checkNewFileName } from "../workbench/explorer";
import { languageFor, languageLabel } from "../workbench/languages";

const folder = "/home/me/HobbyHub/activities/rust-book";
const MAIN = "activities/rust-book/src/main.rs";
const README = "activities/rust-book/README.md";
let root: HTMLElement;

const flush = async () => {
  for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 0));
};

type Channel = { onmessage: (e: unknown) => void };

function backend(setUp: boolean, missing: string[] = []) {
  let nextPty = 7;
  invoke.mockImplementation(async (cmd: string, args?: Record<string, unknown>) => {
    switch (cmd) {
      case "get_catalog":
        return catalog;
      case "get_progress":
        return progressView(setUp ? { setup_done: { "rust-book": folder } } : {});
      case "get_setup_plan":
        return {
          activity_id: "rust-book",
          folder,
          steps: [
            { kind: "require_tool", tool: "mitmproxy", description: "mitmproxy", check: [], argv: ["brew", "install", "mitmproxy"], needed: true, note: null },
            { kind: "scaffold", tool: null, description: "starter files (rust-hello)", check: [], argv: [], needed: true, note: null },
          ],
        };
      case "ws_list_dir":
        return args?.path === "activities/rust-book"
          ? [
              { name: "src", path: "activities/rust-book/src", is_dir: true },
              { name: "Cargo.toml", path: "activities/rust-book/Cargo.toml", is_dir: false },
              { name: "README.md", path: README, is_dir: false },
            ]
          : [{ name: "main.rs", path: MAIN, is_dir: false }];
      case "ws_read_file":
        if (missing.includes(String(args?.path))) throw new Error("No such file");
        return `// ${String(args?.path)}\n`;
      case "pty_spawn":
        (args!.onEvent as Channel).onmessage({ kind: "data", data: "$ " });
        return nextPty++;
      case "pty_write":
      case "pty_resize":
      case "pty_kill":
      case "ws_write_file":
        return undefined;
      default:
        return course(cmd, args);
    }
  });
}
/** The Course pane's commands, shared by every backend below. */
function course(cmd: string, args?: Record<string, unknown>): unknown {
  switch (cmd) {
    case "content_index":
      return courseIndex;
    case "content_page":
      return coursePages[String(args?.page)];
    case "web_pane_open":
      return "pane";
    case "web_pane_bounds":
    case "web_pane_hide":
    case "web_pane_close":
      return undefined;
    default:
      throw new Error(`unexpected command ${cmd}`);
  }
}
/** Opens another set-up activity with an empty folder. */
async function openOther(id: string) {
  invoke.mockImplementation(async (cmd: string, args?: Record<string, unknown>) => {
    switch (cmd) {
      case "get_catalog":
        return catalog;
      case "get_progress":
        return progressView({ setup_done: { [id]: `/home/me/HobbyHub/activities/${id}` } });
      case "ws_list_dir":
        return [];
      case "ws_read_file":
        throw new Error("No such file");
      case "pty_spawn":
        return 9;
      case "pty_resize":
      case "pty_kill":
        return undefined;
      default:
        return course(cmd, args);
    }
  });
  await renderWorkbench(root, id);
  await flush();
}

const calls = (cmd: string) => invoke.mock.calls.filter((c) => c[0] === cmd);
const texts = (selector: string) => [...root.querySelectorAll(selector)].map((e) => e.textContent);
const click = (selector: string) => root.querySelector<HTMLElement>(selector)!.click();

async function open(missing: string[] = []) {
  backend(true, missing);
  await renderWorkbench(root, "rust-book");
  await flush();
}

beforeEach(() => {
  root = document.createElement("main");
  document.body.append(root);
  invoke.mockReset();
  vi.mocked(openUrl).mockClear();
  localStorage.clear();
  Element.prototype.scrollIntoView = vi.fn();
  terms.length = 0;
  recorder.editors.length = 0;
});

afterEach(() => {
  vi.useRealTimers();
  disposeWorkbench();
  root.remove();
});

describe("workbench", () => {
  it("shows the setup screen first when the activity is not set up", async () => {
    backend(false);
    await renderWorkbench(root, "rust-book");
    expect(root.querySelector(".setup-dialog")).not.toBeNull();
    expect(root.querySelector(".setup-dialog .back")?.textContent).toBe("Coding");
    expect(root.querySelector(".setup-go")?.textContent).toBe("Set up and open");
    expect(root.querySelector(".workbench")).toBeNull();
    expect(calls("run_setup")).toHaveLength(0);
    expect(calls("pty_spawn")).toHaveLength(0);
    expect(recorder.editors).toHaveLength(0);
  });

  it("lays out title bar, activity bar, guide, editor, terminal and status bar", async () => {
    await open();
    expect(root.querySelector(".titlebar .wb-back")?.textContent).toBe("Coding");
    expect(root.querySelector(".titlebar .wb-title")?.textContent).toBe("The Rust Book, chapters 1-3");
    const run = root.querySelector<HTMLButtonElement>(".titlebar .wb-run")!;
    expect(run.textContent).toBe("Run");
    expect(run.title).toBe("Run: cargo run (F5)");
    expect(texts(".activitybar .ab-item").length).toBe(2);
    expect([...root.querySelectorAll(".ab-item")].map((b) => b.getAttribute("aria-label"))).toEqual(["Explorer", "Guide"]);
    // Guide is selected on open.
    expect(root.querySelector<HTMLElement>(".guide")!.hidden).toBe(false);
    expect(root.querySelector<HTMLElement>(".explorer")!.hidden).toBe(true);
    expect(root.querySelector(".panel .xterm")).not.toBeNull();
    expect(texts(".panel-tab")).toEqual(["Terminal 1"]);
    expect(calls("pty_spawn")[0][1]).toMatchObject({ cwd: "activities/rust-book", cols: 80, rows: 24 });
    expect(terms[0].written).toContain("$ ");
    expect(root.querySelector(".sb-folder")?.textContent).toBe(folder);
    expect(root.querySelector(".sb-cursor")?.textContent).toBe("Ln 1, Col 1");
    expect(root.querySelector(".sb-save")?.textContent).toBe("Saved");
  });

  it("opens a course step in its shared folder with the terminal hidden when it has nothing to run", async () => {
    const repairFolder = "/home/me/HobbyHub/activities/repair";
    invoke.mockImplementation(async (cmd: string) => {
      switch (cmd) {
        case "get_catalog":
          return catalog;
        case "get_progress":
          return progressView({ setup_done: { "repair-01-safety": repairFolder } });
        case "ws_list_dir":
          return [{ name: "safety.md", path: "activities/repair/safety.md", is_dir: false }];
        case "ws_read_file":
          return "# Before you open anything\n";
        case "pty_spawn":
          return 9;
        case "pty_resize":
        case "pty_kill":
          return undefined;
        default:
          throw new Error(`unexpected command ${cmd}`);
      }
    });
    await renderWorkbench(root, "repair-01-safety");
    await flush();
    expect(root.querySelector(".titlebar .wb-back")?.textContent).toBe("Electronics repair");
    expect(root.querySelector(".titlebar .wb-run")).toBeNull();
    expect(calls("ws_list_dir")[0][1]).toEqual({ path: "activities/repair" });
    expect(calls("ws_read_file")[0][1]).toEqual({ path: "activities/repair/safety.md" });
    // A terminal is ready behind the Terminal toggle, but the panel starts hidden.
    expect(calls("pty_spawn")[0][1]).toMatchObject({ cwd: "activities/repair" });
    expect(root.querySelector<HTMLElement>(".panel")!.hidden).toBe(true);
    expect(root.querySelector(".sb-terminal")?.getAttribute("aria-pressed")).toBe("false");
    click(".sb-terminal");
    expect(root.querySelector<HTMLElement>(".panel")!.hidden).toBe(false);
  });
  it("the Project view is there only for a project_panel activity", async () => {
    const courseFolder = "/home/me/HobbyHub/activities/contribution-course";
    const fork = { ...catalog.activities[0], id: "course-01-fork", section: "opensource" as const, folder: "contribution-course", project_panel: true };
    const view = {
      upstream_url: `${courseFolder}/.hobbyhub/upstream.git`,
      fork_url: `${courseFolder}/.hobbyhub/fork.git`,
      readme: "# tinyquery",
      contributing: "# Contributing",
      issues: [],
      fork_branches: ["main"],
      pr: null,
      events: [],
    };
    invoke.mockImplementation(async (cmd: string) => {
      switch (cmd) {
        case "get_catalog":
          return { ...catalog, activities: [...catalog.activities, fork] };
        case "get_progress":
          return { ...progressView({ setup_done: { "course-01-fork": courseFolder } }), unlocked: ["course-01-fork"] };
        case "ws_list_dir":
          return [];
        case "ws_read_file":
          return "# Practice contribution\n";
        case "course_open":
          return view;
        case "pty_spawn":
          return 9;
        case "pty_write":
        case "pty_resize":
        case "pty_kill":
          return undefined;
        default:
          throw new Error(`unexpected command ${cmd}`);
      }
    });
    await renderWorkbench(root, "course-01-fork");
    await flush();
    expect([...root.querySelectorAll(".ab-item")].map((b) => b.getAttribute("aria-label"))).toEqual(["Explorer", "Guide", "Project"]);
    expect(root.querySelector<HTMLElement>(".project")!.hidden).toBe(true);
    expect(calls("course_open")).toHaveLength(0);
    click('.ab-item[data-view="project"]');
    await flush();
    expect(calls("course_open")).toHaveLength(1);
    expect(root.querySelector<HTMLElement>(".project")!.hidden).toBe(false);
    expect(root.querySelector<HTMLElement>(".guide")!.hidden).toBe(true);
    expect(root.querySelector(".project-name")?.textContent).toBe("tinyquery");
    // The Open button next to the description opens PULL_REQUEST.md in the editor.
    click(".project-open-description");
    await flush();
    expect(calls("ws_read_file").map((c) => c[1])).toContainEqual({ path: "activities/contribution-course/PULL_REQUEST.md" });
  });
  it("a locked course step says which step to finish first", async () => {
    invoke.mockImplementation(async (cmd: string) => {
      if (cmd === "get_catalog") return catalog;
      if (cmd === "get_progress") return progressView();
      throw new Error(`unexpected command ${cmd}`);
    });
    await renderWorkbench(root, "repair-02-find");
    expect(root.querySelector(".wb-message .lock")?.textContent).toBe("Unlocks when you finish Safety and a basic toolkit");
  });
  it("clicking the selected view again hides the side bar", async () => {
    await open();
    const sidebar = root.querySelector<HTMLElement>(".wb-sidebar")!;
    click('.ab-item[data-view="guide"]');
    expect(sidebar.hidden).toBe(true);
    click('.ab-item[data-view="explorer"]');
    expect(sidebar.hidden).toBe(false);
    expect(root.querySelector<HTMLElement>(".explorer")!.hidden).toBe(false);
    expect(root.querySelector<HTMLElement>(".guide")!.hidden).toBe(true);
  });

  it("opens open_file first", async () => {
    await open();
    expect(recorder.editors[0].opened[0]).toBe(MAIN);
    expect(texts(".editor-tab .tab-label")).toEqual(["main.rs"]);
    expect(root.querySelector(".sb-language")?.textContent).toBe("Rust");
    expect(root.querySelector<HTMLElement>(".editor-empty")!.hidden).toBe(true);
  });

  it("opens README.md when open_file does not exist", async () => {
    await open([MAIN]);
    expect(recorder.editors[0].opened[0]).toBe(README);
    expect(texts(".editor-tab .tab-label")).toEqual(["README.md"]);
    expect(root.querySelector(".sb-language")?.textContent).toBe("Markdown");
  });

  it("shows the empty state when nothing can be opened", async () => {
    await open([MAIN, README]);
    expect(recorder.editors[0].opened).toEqual([]);
    expect(root.querySelector<HTMLElement>(".editor-empty")!.hidden).toBe(false);
    expect(root.querySelector(".editor-empty")?.textContent).toBe("Open a file from the Explorer");
  });

  it("explorer lists the folder and opens subfolders lazily", async () => {
    await open();
    click('.ab-item[data-view="explorer"]');
    expect(root.querySelector(".explorer-folder")?.textContent).toBe("rust-book");
    expect(texts(".explorer-tree > ul > li > .tree-item")).toEqual(["src", "Cargo.toml", "README.md"]);
    expect(calls("ws_list_dir").map((c) => c[1])).toEqual([{ path: "activities/rust-book" }]);
    click('.tree-item.folder[data-path="activities/rust-book/src"]');
    await flush();
    expect(calls("ws_list_dir").map((c) => c[1])).toEqual([{ path: "activities/rust-book" }, { path: "activities/rust-book/src" }]);
    // The open file is highlighted once its folder is shown.
    expect(root.querySelector(`.tree-item.file[data-path="${MAIN}"]`)?.classList.contains("active")).toBe(true);
    click(`.tree-item.file[data-path="${README}"]`);
    await flush();
    expect(texts(".editor-tab .tab-label")).toEqual(["main.rs", "README.md"]);
    expect(recorder.editors[0].activePath()).toBe(README);
    expect(root.querySelector(".editor-tab.active")?.getAttribute("data-path")).toBe(README);
  });

  it("guide shows numbered steps and runs step commands in the terminal", async () => {
    await open();
    expect(root.querySelector(".guide-steps")?.tagName).toBe("OL");
    expect(texts(".guide-steps > li > p")).toEqual(["Press Run.", "List the files.", "Second terminal.", "Log in.", "Finished: it runs."]);
    expect(texts(".guide-steps .step-command code")).toEqual(["ls", "nc 127.0.0.1 7878", "ssh <your-server>"]);
    expect(texts(".guide-docs a")).toEqual(["The Rust Book"]);
    // Docs come before the steps that refer to them.
    expect(texts(".guide-body > h3")).toEqual(["The Rust Book, chapters 1-3", "Docs", "Steps"]);
    expect(texts(".guide-steps .step-run")).toEqual(["Run", "Run", "Type"]);
    const [ls, nc] = [...root.querySelectorAll<HTMLButtonElement>(".guide-steps .step-run")];
    ls.click();
    await flush();
    expect(calls("pty_write")).toEqual([["pty_write", { id: 7, data: "ls\r" }]]);
    expect(calls("pty_spawn")).toHaveLength(1);
    // A new_terminal step opens a second terminal and types there.
    nc.click();
    await flush();
    expect(calls("pty_spawn")).toHaveLength(2);
    expect(calls("pty_write")[1]).toEqual(["pty_write", { id: 8, data: "nc 127.0.0.1 7878\r" }]);
    expect(texts(".panel-tab")).toEqual(["Terminal 1", "Terminal 2"]);
    expect(root.querySelector(".panel-tab.active")?.textContent).toBe("Terminal 2");
    // Typing in the terminal goes to its PTY.
    terms[0].onDataCb!("pwd\r");
    expect(calls("pty_write")[2]).toEqual(["pty_write", { id: 7, data: "pwd\r" }]);
  });

  it("types placeholder commands without Enter so they can be edited", async () => {
    await open();
    const type = root.querySelector<HTMLButtonElement>(".guide-steps .step-type")!;
    expect(type.textContent).toBe("Type");
    expect(type.title).toContain("Replace the part in <...>");
    type.click();
    await flush();
    expect(calls("pty_write")).toEqual([["pty_write", { id: 7, data: "ssh <your-server>" }]]);
  });
  it("every catalog command with <...> gets the Type button", async () => {
    const { hasPlaceholder } = await import("../workbench/guide");
    const json = (await import("../../src-tauri/catalog/activities.json")).default as { activities: { steps: { command?: string }[] }[] };
    const commands = json.activities.flatMap((a) =>
      a.steps.flatMap((s) => (s.command ? [s.command] : [])),
    );
    const withAngle = commands.filter((c) => c.includes("<"));
    expect(withAngle).toEqual(expect.arrayContaining(["ssh <your-server>", "dig @<your-server-ip> example.com", "nmap -sn <your-subnet>"]));
    for (const c of withAngle) expect(hasPlaceholder(c), c).toBe(true);
    expect(hasPlaceholder("wg genkey | tee laptop.key | wg pubkey > laptop.pub")).toBe(false);
    expect(hasPlaceholder("ls")).toBe(false);
  });
  it("file:line in terminal output opens the file at that line", async () => {
    await open();
    const term = terms[0];
    term.lines = ["error[E0425]: cannot find value `x`", "  --> src/main.rs:4:5", "see https://example.com:443/x"];
    const linksAt = (y: number) => {
      let out: LinkStub[] | undefined;
      term.provideLinks!(y, (l) => (out = l));
      return out;
    };
    expect(linksAt(1)).toBeUndefined();
    expect(linksAt(3)).toBeUndefined();
    const [link] = linksAt(2)!;
    expect(link.text).toBe("src/main.rs:4:5");
    expect(link.range).toEqual({ start: { x: 7, y: 2 }, end: { x: 21, y: 2 } });
    link.activate();
    await flush();
    expect(recorder.editors[0].activePath()).toBe(MAIN);
    expect(recorder.editors[0].revealed).toEqual([[4, 5]]);
  });
  it("finds Rust and Python references and keeps them inside the activity", async () => {
    const { findFileRefs, resolveRef } = await import("../workbench/fileLinks");
    expect(findFileRefs('  File "/home/me/HobbyHub/activities/rust-book/main.py", line 12, in <module>')).toEqual([
      { start: 2, end: 64, path: "/home/me/HobbyHub/activities/rust-book/main.py", line: 12, col: 1 },
    ]);
    expect(findFileRefs("main.py:3: error and ./src/lib.rs:10:2").map((r) => [r.path, r.line, r.col])).toEqual([
      ["main.py", 3, 1],
      ["./src/lib.rs", 10, 2],
    ]);
    expect(findFileRefs("Running on http://127.0.0.1:5000 and example.com:80")).toEqual([]);
    const base = "activities/rust-book";
    expect(resolveRef("src/main.rs", base, folder)).toBe(`${base}/src/main.rs`);
    expect(resolveRef("./main.py", base, folder)).toBe(`${base}/main.py`);
    expect(resolveRef(`${folder}/main.py`, base, folder)).toBe(`${base}/main.py`);
    expect(resolveRef("/usr/lib/python3/os.py", base, folder)).toBeNull();
    expect(resolveRef("../other/x.rs", base, folder)).toBeNull();
  });
  it("the side bar can be dragged wider", async () => {
    await open();
    const sidebar = root.querySelector<HTMLElement>(".wb-sidebar")!;
    const handle = sidebar.querySelector<HTMLElement>(".sidebar-resize")!;
    expect(handle.getAttribute("role")).toBe("separator");
    Object.defineProperty(root.querySelector(".workbench")!, "clientWidth", { value: 1200 });
    handle.dispatchEvent(Object.assign(new Event("pointerdown"), { clientX: 300 }));
    window.dispatchEvent(Object.assign(new Event("pointermove"), { clientX: 400 }));
    window.dispatchEvent(new Event("pointerup"));
    // jsdom has no layout, so the start width is 0 and the clamp sets 200..600.
    expect(sidebar.style.width).toBe("200px");
    handle.dispatchEvent(Object.assign(new Event("pointerdown"), { clientX: 0 }));
    window.dispatchEvent(Object.assign(new Event("pointermove"), { clientX: 2000 }));
    window.dispatchEvent(new Event("pointerup"));
    expect(sidebar.style.width).toBe("600px");
  });
  it("step text turns backtick spans into code without parsing HTML", async () => {
    const { stepText } = await import("../workbench/guide");
    const p = document.createElement("p");
    p.append(...(stepText("Change `let x` to <b>mut</b>") as Node[]).map((c) => (typeof c === "string" ? document.createTextNode(c) : c)));
    expect(p.querySelector("code")?.textContent).toBe("let x");
    expect(p.querySelector("b")).toBeNull();
    expect(p.textContent).toBe("Change let x to <b>mut</b>");
    const long = document.createElement("p");
    long.append(...(stepText("Add `sock = socket.create_connection((host, 80))`. A socket is a connection.") as Node[]).map((c) => (typeof c === "string" ? document.createTextNode(c) : c)));
    expect(long.querySelector("code")?.className).toBe("code-line");
    expect(long.textContent).toBe("Add sock = socket.create_connection((host, 80))A socket is a connection.");
  });

  it("Run saves dirty documents, interrupts, then types run_command", async () => {
    await open();
    const editor = recorder.editors[0];
    editor.edit(MAIN, "fn main() {}\n");
    expect(root.querySelector(".editor-tab.dirty .tab-dirty")).not.toBeNull();
    expect(root.querySelector(".sb-save")?.textContent).toBe("Unsaved changes");
    vi.useFakeTimers();
    click(".wb-run");
    await vi.advanceTimersByTimeAsync(0);
    expect(calls("ws_write_file")).toEqual([["ws_write_file", { path: MAIN, contents: "fn main() {}\n" }]]);
    expect(editor.saved).toEqual([MAIN]);
    expect(root.querySelector(".sb-save")?.textContent).toBe("Saved");
    expect(calls("pty_write")).toEqual([["pty_write", { id: 7, data: "\x03" }]]);
    await vi.advanceTimersByTimeAsync(149);
    expect(calls("pty_write")).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(calls("pty_write")[1]).toEqual(["pty_write", { id: 7, data: "cargo run\r" }]);
    const order = invoke.mock.calls.map((c) => c[0]);
    expect(order.indexOf("ws_write_file")).toBeLessThan(order.indexOf("pty_write"));
  });

  it("F5 runs too", async () => {
    await open();
    vi.useFakeTimers();
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "F5" }));
    await vi.advanceTimersByTimeAsync(200);
    expect(calls("pty_write").map((c) => c[1])).toEqual([
      { id: 7, data: "\x03" },
      { id: 7, data: "cargo run\r" },
    ]);
  });

  it("Cmd+` and the status bar button toggle the terminal panel", async () => {
    await open();
    const panel = root.querySelector<HTMLElement>(".panel")!;
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "`", metaKey: true }));
    expect(panel.hidden).toBe(true);
    expect(root.querySelector(".sb-terminal")?.getAttribute("aria-pressed")).toBe("false");
    click(".sb-terminal");
    expect(panel.hidden).toBe(false);
  });

  it("closing a dirty tab saves it first", async () => {
    await open();
    recorder.editors[0].edit(MAIN, "changed\n");
    click(".editor-tab .tab-close");
    await flush();
    expect(calls("ws_write_file")).toEqual([["ws_write_file", { path: MAIN, contents: "changed\n" }]]);
    expect(texts(".editor-tab")).toEqual([]);
    expect(root.querySelector<HTMLElement>(".editor-empty")!.hidden).toBe(false);
  });

  it("'+' spawns another terminal and 'x' kills the active one", async () => {
    await open();
    click(".panel-new");
    await flush();
    expect(calls("pty_spawn")).toHaveLength(2);
    expect(texts(".panel-tab")).toEqual(["Terminal 1", "Terminal 2"]);
    // Hidden tabs stay alive.
    expect(root.querySelectorAll<HTMLElement>(".panel-body")[0].hidden).toBe(true);
    click(".panel-kill");
    expect(calls("pty_kill")).toEqual([["pty_kill", { id: 8 }]]);
    expect(terms[1].disposed).toBe(true);
    expect(terms[0].disposed).toBe(false);
    expect(texts(".panel-tab")).toEqual(["Terminal 1"]);
    expect(root.querySelector(".panel-tab.active")?.textContent).toBe("Terminal 1");
  });

  it("leaving kills every terminal, saves and disposes the editor", async () => {
    await open();
    click(".panel-new");
    await flush();
    recorder.editors[0].edit(MAIN, "unsaved\n");
    disposeWorkbench();
    expect(calls("pty_kill").map((c) => c[1])).toEqual([{ id: 7 }, { id: 8 }]);
    expect(terms.every((t) => t.disposed)).toBe(true);
    expect(recorder.editors[0].disposed).toBe(true);
    expect(calls("ws_write_file")).toEqual([["ws_write_file", { path: MAIN, contents: "unsaved\n" }]]);
    // Shortcuts are removed with it.
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "F5" }));
    await flush();
    expect(calls("pty_write")).toHaveLength(0);
  });

  it("new file names stay inside the activity folder", () => {
    expect(checkNewFileName("notes.md")).toBeNull();
    expect(checkNewFileName("src/lib.rs")).toBeNull();
    expect(checkNewFileName("")).not.toBeNull();
    expect(checkNewFileName("../x")).not.toBeNull();
    expect(checkNewFileName("a/../../x")).not.toBeNull();
    expect(checkNewFileName("/etc/hosts")).not.toBeNull();
  });

  it("maps file extensions to Monaco languages", () => {
    const table: [string, string][] = [
      ["main.rs", "rust"],
      ["a.py", "python"],
      ["a.js", "javascript"],
      ["a.mjs", "javascript"],
      ["a.cjs", "javascript"],
      ["a.jsx", "javascript"],
      ["a.ts", "typescript"],
      ["a.tsx", "typescript"],
      ["README.md", "markdown"],
      ["index.html", "html"],
      ["a.css", "css"],
      ["package.json", "json"],
      ["run.sh", "shell"],
      ["a.zsh", "shell"],
      ["a.yaml", "yaml"],
      ["a.yml", "yaml"],
      ["Cargo.toml", "ini"],
      ["q.sql", "sql"],
      ["Makefile", "plaintext"],
      ["notes.txt", "plaintext"],
      ["dir.v1/Makefile", "plaintext"],
      ["SRC/MAIN.RS", "rust"],
    ];
    for (const [path, id] of table) expect(languageFor(path), path).toBe(id);
    expect(languageLabel("rust")).toBe("Rust");
    expect(languageLabel("python")).toBe("Python");
    expect(languageLabel("plaintext")).toBe("Plain Text");
    expect(languageLabel("unknown")).toBe("Plain Text");
  });
  it("the Course pane opens at the first step's page, with the attribution, right of the editor", async () => {
    await open();
    const pane = root.querySelector<HTMLElement>(".course-pane")!;
    expect(pane.hidden).toBe(false);
    // Grid order: activity bar, side bar, editor, Course pane.
    const kids = [...root.querySelector(".workbench")!.children].map((e) => e.className.split(" ")[0]);
    expect(kids).toEqual(["titlebar", "activitybar", "wb-sidebar", "wb-main", "course-pane", "statusbar"]);
    expect(calls("content_page").map((c) => c[1])).toEqual([{ source: "rust-book", page: "ch01-03-hello-cargo" }]);
    expect(pane.querySelector(".cp-page")?.textContent).toBe("1.3 Hello, Cargo!");
    expect(pane.querySelector(".course-text h2")?.textContent).toBe("Hello, Cargo!");
    expect(pane.querySelector(".cp-attrib")?.textContent).toContain("Steve Klabnik, Carol Nichols and Chris Krycho");
    expect(pane.querySelector(".cp-licence")?.textContent).toBe("Licence");
    const read = root.querySelector<HTMLElement>(".titlebar .wb-read")!;
    expect(read.textContent).toBe("Read");
    expect(read.getAttribute("aria-pressed")).toBe("true");
    // Read hides it again and remembers that.
    read.click();
    expect(pane.hidden).toBe(true);
    expect(read.getAttribute("aria-pressed")).toBe("false");
    expect(localStorage.getItem("hh.course.rust-book")).toBe("");
  });
  it("the Course pane reopens at the page last read", async () => {
    localStorage.setItem("hh.course.rust-book", "https://doc.rust-lang.org/book/ch03-01-variables-and-mutability.html#shadowing");
    await open();
    expect(calls("content_page").map((c) => c[1])).toEqual([{ source: "rust-book", page: "ch03-01-variables-and-mutability" }]);
    expect(root.querySelector(".cp-page")?.textContent).toBe("3.1 Variables and Mutability");
  });
  it("a closed pane stays closed, and a step's Read button opens its page", async () => {
    localStorage.setItem("hh.course.rust-book", "");
    await open();
    expect(root.querySelector<HTMLElement>(".course-pane")!.hidden).toBe(true);
    expect(calls("content_page")).toHaveLength(0);
    const readStep = root.querySelector<HTMLElement>(".guide-steps .step-read")!;
    expect(readStep.textContent).toBe("Read 1.3 Hello, Cargo!");
    readStep.click();
    await flush();
    expect(root.querySelector<HTMLElement>(".course-pane")!.hidden).toBe(false);
    expect(root.querySelector(".cp-page")?.textContent).toBe("1.3 Hello, Cargo!");
  });
  it("Docs links open in the Course pane, not straight in the browser", async () => {
    await open();
    click(".guide-docs a");
    await flush();
    expect(calls("content_page").at(-1)![1]).toEqual({ source: "rust-book", page: "title-page" });
    expect(openUrl).not.toHaveBeenCalled();
    // A site that is not bundled shows in the embedded browser view.
    await openOther("repair-01-safety");
    expect(root.querySelector<HTMLElement>(".course-pane")!.hidden).toBe(true);
    expect(calls("web_pane_open")).toHaveLength(0);
    expect(root.querySelector(".titlebar .wb-read")).not.toBeNull();
    click(".guide-docs a");
    await flush();
    expect(calls("web_pane_open")[0][1]).toMatchObject({ url: "https://www.ifixit.com/Guide" });
    expect(root.querySelector<HTMLElement>(".cp-web-host")!.hidden).toBe(false);
    expect(openUrl).not.toHaveBeenCalled();
    disposeWorkbench();
    expect(calls("web_pane_close")).toHaveLength(1);
  });
  it("an activity with no links or reads has no Read button and no pane", async () => {
    await openOther("pihole-by-hand");
    expect(root.querySelector(".titlebar .wb-read")).toBeNull();
    expect(root.querySelector<HTMLElement>(".course-pane")!.hidden).toBe(true);
    expect(calls("content_page")).toHaveLength(0);
  });
});

describe("step checks", () => {
  const SIGNED_OUT = "Claude Code is not signed in. Open Terminal, run claude, sign in, then try again.";
  const passed: CheckResult = {
    passed: true,
    items: [{ label: "Prints \"Hello from Hobby Hub!\"", passed: true, expected: "Hello from Hobby Hub!", actual: "\"Hello from Hobby Hub!\"" }],
    hint: null,
    output: "Hello from Hobby Hub!",
    exit_code: 0,
    timed_out: false,
  };
  const failed: CheckResult = {
    passed: false,
    items: [
      { label: "Runs without errors", passed: true, expected: "exit code 0", actual: "exit code 0" },
      { label: "Prints exactly these lines", passed: false, expected: "1\n4\n9", actual: "1\n2\n3\n\nLine 2 is \"2\", expected \"4\"" },
    ],
    hint: "Use a for loop over a range, as in chapter 3.5.",
    output: "1\n2\n3",
    exit_code: 0,
    timed_out: false,
  };
  interface Opts {
    installed?: boolean;
    done?: boolean;
    runCheck?: (args: Record<string, unknown>) => Promise<CheckResult>;
    aiCheck?: (args: Record<string, unknown>) => Promise<unknown>;
  }
  /** rust-book with a check on step 1 (no command) and step 2 (the last checked step, with a command). */
  async function openChecked(opts: Opts = {}) {
    const checked: Catalog = structuredClone(catalog);
    const rust = checked.activities.find((a) => a.id === "rust-book")!;
    const check = (label: string | null) => ({ argv: ["cargo", "run", "--quiet"], expect: { exit: "success" as const }, hint: "Read the error.", label });
    rust.steps[0].check = check(null);
    rust.steps[1].check = check("The program runs");
    backend(true);
    const base = invoke.getMockImplementation()!;
    invoke.mockImplementation(async (cmd: string, args?: Record<string, unknown>) => {
      switch (cmd) {
        case "get_catalog":
          return checked;
        case "get_progress":
          return progressView({ setup_done: { "rust-book": folder }, completed: opts.done ? ["rust-book"] : [] });
        case "claude_status":
          return { installed: !!opts.installed, signed_in: null, message: "" };
        case "run_check":
          return (opts.runCheck ?? (async () => passed))(args!);
        case "ai_check":
          return opts.aiCheck!(args!);
        case "ai_cancel":
          return undefined;
        case "set_activity_done":
          return progressView({ setup_done: { "rust-book": folder }, completed: ["rust-book"] });
        default:
          return base(cmd, args);
      }
    });
    await renderWorkbench(root, "rust-book");
    await flush();
  }
  const stepEl = (n: number) => root.querySelectorAll<HTMLElement>(".guide-steps > li")[n - 1];
  const pressCheck = async (n: number) => {
    stepEl(n).querySelector<HTMLElement>(".step-check")!.click();
    await flush();
  };

  it("a Check button sits in the command row, or in its own row without a command", async () => {
    await openChecked();
    expect(stepEl(1).querySelector(".step-check-row .step-check")?.textContent).toBe("Check");
    expect(stepEl(2).querySelector(".step-command .step-run + .step-check")?.textContent).toBe("Check");
    expect(stepEl(2).querySelector<HTMLElement>(".step-check")!.title).toBe("Check: The program runs");
    expect(stepEl(3).querySelector(".step-check")).toBeNull();
    expect(stepEl(1).querySelector(".check-result")?.getAttribute("aria-live")).toBe("polite");
    // claude_status is asked once, when the workbench opens.
    expect(calls("claude_status")).toHaveLength(1);
  });

  it("a passing check shows Passed and no hint", async () => {
    await openChecked();
    await pressCheck(1);
    expect(calls("run_check")[0][1]).toMatchObject({ activityId: "rust-book", step: 1 });
    const box = stepEl(1).querySelector(".check-box.passed")!;
    expect(box.querySelector(".check-heading")?.textContent).toBe("Passed");
    expect(box.querySelector(".check-hint")).toBeNull();
    expect(box.querySelector(".check-rows")).toBeNull();
    expect(texts(".check-item-label")).toEqual(["Prints \"Hello from Hobby Hub!\""]);
    // Step 1 is not the last checked step, so it does not offer Mark done.
    expect(box.querySelector(".check-done")).toBeNull();
    expect(box.querySelector(".check-ai-ask")).toBeNull();
  });

  it("a failing check shows Expected, What you got, the hint and the output", async () => {
    await openChecked({ runCheck: async () => failed });
    await pressCheck(2);
    const box = stepEl(2).querySelector(".check-box.failed")!;
    expect(box.querySelector(".check-heading")?.textContent).toBe("Not yet");
    expect(box.querySelector(".check-label")?.textContent).toBe("The program runs");
    expect([...box.querySelectorAll(".check-item")].map((li) => li.className)).toEqual(["check-item pass", "check-item fail"]);
    expect([...box.querySelectorAll(".check-rows dt")].map((e) => e.textContent)).toEqual(["Expected", "What you got"]);
    expect([...box.querySelectorAll(".check-rows dd")].map((e) => e.textContent)).toEqual([
      "1\n4\n9",
      "1\n2\n3\n\nLine 2 is \"2\", expected \"4\"",
    ]);
    expect(box.querySelector(".check-hint")?.textContent).toBe("Hint: Use a for loop over a range, as in chapter 3.5.");
    expect(box.querySelector(".check-output summary")?.textContent).toBe("Show output");
    expect(box.querySelector(".check-output pre")?.textContent).toBe("1\n2\n3");
    expect(box.querySelector(".check-done")).toBeNull();
  });

  it("check.py report items say What's wrong, and values wrap after a slash", async () => {
    const report: CheckResult = {
      passed: false,
      items: [
        { label: "main has the commit", passed: true, expected: "", actual: "" },
        { label: "order-by-total is merged into main", passed: false, expected: "", actual: "on main, run git merge --no-edit order-by-total" },
        { label: "No conflict markers left", passed: false, expected: "", actual: "" },
        { label: "Prints \"GET 200 https://example.com/about\"", passed: false, expected: "GET 200 https://example.com/about", actual: "not printed" },
      ],
      hint: "Start with the first item marked with a cross.",
      output: "",
      exit_code: 1,
      timed_out: false,
    };
    await openChecked({ runCheck: async () => report });
    await pressCheck(2);
    const box = stepEl(2).querySelector(".check-box.failed")!;
    const rows = [...box.querySelectorAll(".check-item")].map((li) => [...li.querySelectorAll("dt")].map((e) => e.textContent));
    expect(rows).toEqual([[], ["What's wrong"], [], ["Expected", "What you got"]]);
    expect(box.textContent).not.toContain("PASS");
    const dd = box.querySelector(".check-item:nth-child(4) dd")!;
    expect(dd.textContent).toBe("GET 200 https://example.com/about");
    expect(dd.querySelectorAll("wbr")).toHaveLength(3);
    expect(box.querySelector(".check-hint")?.textContent).toBe("Hint: Start with the first item marked with a cross.");
    const flag = box.querySelector(".check-item:nth-child(2) dd .nowrap");
    expect(flag?.textContent).toBe("--no-edit");
    expect(box.querySelector(".check-item:nth-child(2) dd")?.textContent).toBe("on main, run git merge --no-edit order-by-total");
  });
  it("a passed step keeps its mark after the workbench reopens, until a check fails", async () => {
    await openChecked();
    const mark = () => stepEl(1).querySelector<HTMLElement>(".step-passed-mark")!;
    expect(mark().hidden).toBe(true);
    expect(stepEl(1).classList.contains("step-passed")).toBe(false);
    // The Check button's icon is not a tick before anything ran.
    expect(stepEl(1).querySelector(".step-check circle")).not.toBeNull();
    await pressCheck(1);
    expect(mark().hidden).toBe(false);
    expect(mark().textContent).toBe("Passed");
    expect(stepEl(1).classList.contains("step-passed")).toBe(true);
    expect(localStorage.getItem("hh.checks.rust-book")).toBe("[1]");
    disposeWorkbench();
    await openChecked({ runCheck: async () => failed });
    expect(mark().hidden).toBe(false);
    expect(stepEl(1).classList.contains("step-passed")).toBe(true);
    expect(stepEl(2).querySelector<HTMLElement>(".step-passed-mark")!.hidden).toBe(true);
    await pressCheck(1);
    expect(mark().hidden).toBe(true);
    expect(localStorage.getItem("hh.checks.rust-book")).toBe("[]");
  });
  it("saves dirty files before running the check", async () => {
    await openChecked();
    recorder.editors[0].edit(MAIN, "fn main() {}\n");
    await pressCheck(1);
    const order = invoke.mock.calls.map((c) => c[0]);
    expect(calls("ws_write_file")).toEqual([["ws_write_file", { path: MAIN, contents: "fn main() {}\n" }]]);
    expect(order.indexOf("ws_write_file")).toBeLessThan(order.indexOf("run_check"));
  });

  it("shows Checking… and Stop while it runs; Stop calls ai_cancel", async () => {
    let reject: (e: Error) => void = () => {};
    await openChecked({ runCheck: () => new Promise<CheckResult>((_, r) => (reject = r)) });
    await pressCheck(1);
    const button = stepEl(1).querySelector<HTMLButtonElement>(".step-check")!;
    expect(button.textContent).toBe("Checking…");
    // One check at a time.
    expect(stepEl(2).querySelector<HTMLButtonElement>(".step-check")!.disabled).toBe(true);
    const stop = stepEl(1).querySelector<HTMLElement>(".step-check-stop")!;
    expect(stop.hidden).toBe(false);
    stop.click();
    await flush();
    const runId = calls("run_check")[0][1].runId;
    expect(calls("ai_cancel")).toEqual([["ai_cancel", { runId }]]);
    reject(new Error("stopped"));
    await flush();
    expect(button.textContent).toBe("Check");
    expect(stop.hidden).toBe(true);
    expect(stepEl(2).querySelector<HTMLButtonElement>(".step-check")!.disabled).toBe(false);
    expect(stepEl(1).querySelector(".check-stopped")?.textContent).toBe("Stopped.");
  });

  it("offers Mark done only when the last checked step passes and the activity is not done", async () => {
    await openChecked();
    await pressCheck(2);
    const done = stepEl(2).querySelector<HTMLElement>(".check-done")!;
    expect(done.textContent).toBe("Mark done");
    done.click();
    await flush();
    expect(calls("set_activity_done")).toEqual([["set_activity_done", { id: "rust-book", done: true }]]);
    expect(stepEl(2).querySelector(".check-done")).toBeNull();
    expect(root.querySelector(".titlebar .done-toggle")?.textContent).toBe("Done");
    disposeWorkbench();
    await openChecked({ done: true });
    await pressCheck(2);
    expect(stepEl(2).querySelector(".check-box.passed")).not.toBeNull();
    expect(stepEl(2).querySelector(".check-done")).toBeNull();
  });

  it("Ask Claude for feedback is there only when Claude is installed, and its reply renders", async () => {
    await openChecked({ runCheck: async () => failed });
    await pressCheck(2);
    expect(root.querySelector(".check-ai-ask")).toBeNull();
    disposeWorkbench();
    let finish: (v: unknown) => void = () => {};
    await openChecked({
      installed: true,
      runCheck: async () => failed,
      aiCheck: (args) => {
        (args.onEvent as Channel).onmessage({ kind: "progress", line: "Reading src/main.rs" });
        return new Promise((r) => (finish = r));
      },
    });
    await pressCheck(2);
    const ask = stepEl(2).querySelector<HTMLElement>(".check-ai-ask")!;
    expect(ask.textContent).toBe("Ask Claude for feedback");
    ask.click();
    await flush();
    expect(calls("ai_check")[0][1]).toMatchObject({ activityId: "rust-book", step: 2, result: failed });
    expect(ask.hidden).toBe(true);
    const ai = stepEl(2).querySelector(".check-ai")!;
    expect(ai.querySelector(".check-ai-name")?.textContent).toBe("Claude");
    expect(ai.querySelector(".check-ai-live")?.textContent).toBe("Reading src/main.rs");
    ai.querySelector<HTMLElement>(".check-ai-stop")!.click();
    expect(calls("ai_cancel")[0][1]).toEqual({ runId: calls("ai_check")[0][1].runId });
    finish({ text: "Line 3 prints **n**. What should it print?", code_removed: false });
    await flush();
    expect(ai.querySelector(".check-ai-running")).toBeNull();
    expect(ai.querySelector(".check-ai-body strong")?.textContent).toBe("n");
    expect(ai.querySelector(".check-ai-body")?.textContent).toContain("What should it print?");
  });

  it("a signed-out Claude shows how to sign in", async () => {
    await openChecked({ installed: true, runCheck: async () => failed, aiCheck: async () => Promise.reject(SIGNED_OUT) });
    await pressCheck(2);
    stepEl(2).querySelector<HTMLElement>(".check-ai-ask")!.click();
    await flush();
    expect(stepEl(2).querySelector(".check-ai .check-error")?.textContent).toBe(SIGNED_OUT);
    // The check itself still works.
    expect(stepEl(2).querySelector<HTMLButtonElement>(".step-check")!.disabled).toBe(false);
  });
});
