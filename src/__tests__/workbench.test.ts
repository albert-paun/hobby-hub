import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Catalog, CheckResult, ProgressView } from "../api";
import { afterChapter3, catalog, courseCatalog, courseIndex, coursePages, courseProgressView, progressView } from "./fixtures";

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
  keyHandler?: (ev: KeyboardEvent) => boolean;
  addons: unknown[];
  options?: { allowProposedApi?: boolean };
}
const terms = vi.hoisted(() => [] as TermState[]);
const recorder = vi.hoisted(() => {
  interface Handlers {
    onDirtyChange(path: string, dirty: boolean): void;
    onChange(path: string): void;
    onCursor(line: number, col: number): void;
    onSave(): void;
    onBlur(): void;
  }
  // Stands in for the Monaco CodeEditor and records what the workbench does with it.
  function makeRecorder(handlers: Handlers) {
    const docs = new Map<string, { text: string; dirty: boolean; version: number }>();
    let active: string | null = null;
    const rec = {
      handlers,
      opened: [] as string[],
      saved: [] as string[],
      revealed: [] as [number, number][],
      disposed: false,
      openDocument(path: string, text: string) {
        if (!docs.has(path)) docs.set(path, { text, dirty: false, version: 1 });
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
      versionId: (path: string) => docs.get(path)?.version ?? -1,
      applyDiskText(path: string, text: string) {
        const d = docs.get(path)!;
        d.text = text;
        d.version += 1;
        rec.markSaved(path);
      },
      markUnsaved(path: string) {
        const d = docs.get(path);
        if (d && !d.dirty) {
          d.dirty = true;
          handlers.onDirtyChange(path, true);
        }
      },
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
        d.version += 1;
        if (!d.dirty) {
          d.dirty = true;
          handlers.onDirtyChange(path, true);
        }
        handlers.onChange(path);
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
    state: TermState = { written: [], disposed: false, lines: [], addons: [] };
    buffer = { active: { getLine: (i: number) => ({ translateToString: () => this.state.lines[i] ?? "" }) } };
    textarea = document.createElement("textarea");
    constructor(options?: TermState["options"]) {
      this.state.options = options;
      terms.push(this.state);
    }
    attachCustomKeyEventHandler(handler: (ev: KeyboardEvent) => boolean) {
      this.state.keyHandler = handler;
    }
    getSelection() {
      return "";
    }
    selectAll() {}
    registerLinkProvider(provider: { provideLinks: TermState["provideLinks"] }) {
      this.state.provideLinks = provider.provideLinks;
    }
    loadAddon(addon: unknown) {
      this.state.addons.push(addon);
    }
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
vi.mock("@xterm/addon-search", () => ({
  SearchAddon: class {
    findNext = vi.fn(() => true);
    findPrevious = vi.fn(() => true);
    clearDecorations = vi.fn();
    onDidChangeResults = () => ({ dispose() {} });
  },
}));
vi.mock("../workbench/monaco", () => ({
  createCodeEditor: (_parent: HTMLElement, handlers: Parameters<typeof recorder.makeRecorder>[0]) => {
    const rec = recorder.makeRecorder(handlers);
    recorder.editors.push(rec);
    return rec;
  },
}));

import { openUrl } from "@tauri-apps/plugin-opener";
import type { ActivityPatch, Learning, PagePatch } from "../api";
import { applyActivityPatch, applyPagePatch, learning, resetLearningForTests } from "../learning";
import { disposeWorkbench, renderWorkbench } from "../workbench";
import { sha256Hex } from "../workbench/autosave";
import { checkNewFileName } from "../workbench/explorer";
import { clearKept } from "../workbench/lifecycle";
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
/** learning.json as the fake backend keeps it. */
let stored: Learning = { version: 1, pages: {}, activities: {} };
/** The Course pane's and the learning data's commands, shared by every backend below. */
function course(cmd: string, args?: Record<string, unknown>): unknown {
  switch (cmd) {
    case "learning_get":
    case "learning_import":
      return structuredClone(stored);
    case "learning_set_activity": {
      const id = String(args?.id);
      stored.activities[id] = applyActivityPatch(stored.activities[id], args?.patch as ActivityPatch, 1);
      return stored.activities[id];
    }
    case "learning_set_page": {
      const key = String(args?.key);
      stored.pages[key] = applyPagePatch(stored.pages[key], args?.patch as PagePatch, 1);
      return stored.pages[key];
    }
    case "content_index":
      return courseIndex;
    case "content_page":
      return coursePages[String(args?.page)];
    case "display_path":
      return String(args?.path).replace(/^\/home\/me(?=\/)/, "~");
    case "web_pane_open":
      return "pane";
    case "web_pane_show":
      return true;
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
  stored = { version: 1, pages: {}, activities: {} };
  resetLearningForTests();
  Element.prototype.scrollIntoView = vi.fn();
  terms.length = 0;
  recorder.editors.length = 0;
  clearKept();
});
/** The hash autosave sends as `base` for a file the backend served unchanged. */
const diskHash = (path: string) => sha256Hex(`// ${path}\n`);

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

  it("lays out title bar, activity bar, Lesson, editor, terminal and status bar", async () => {
    await open();
    expect(root.querySelector(".titlebar .wb-back")?.textContent).toBe("Coding");
    expect(root.querySelector(".titlebar .wb-title")?.textContent).toBe("The Rust Book, chapters 1-3");
    const run = root.querySelector<HTMLButtonElement>(".titlebar .wb-run")!;
    expect(run.textContent).toBe("Run");
    expect(run.title).toBe("Run: cargo run (F5)");
    // The Lesson replaces the title bar's Read button.
    expect(root.querySelector(".titlebar .wb-read")).toBeNull();
    expect([...root.querySelectorAll(".ab-item")].map((b) => b.getAttribute("aria-label"))).toEqual(["Lesson", "Explorer"]);
    // The Lesson is open and the file column closed when a workbench opens.
    expect(root.querySelector<HTMLElement>(".lesson")!.hidden).toBe(false);
    expect(root.querySelector('.ab-item[data-view="lesson"]')?.getAttribute("aria-pressed")).toBe("true");
    expect(root.querySelector<HTMLElement>(".wb-files")!.hidden).toBe(true);
    expect(root.querySelector(".lesson-step")?.textContent).toBe("Step 1 of 5");
    expect(root.querySelector(".panel .xterm")).not.toBeNull();
    // No step has a check, so there is no Check tab.
    expect(texts(".panel-tab")).toEqual(["Terminal 1"]);
    expect(calls("pty_spawn")[0][1]).toMatchObject({ cwd: "activities/rust-book", cols: 80, rows: 24 });
    expect(terms[0].written).toContain("$ ");
    // The home folder shows as ~, the full path in the tooltip.
    expect(root.querySelector(".sb-folder")?.textContent).toBe("~/HobbyHub/activities/rust-book");
    expect(root.querySelector<HTMLElement>(".sb-folder")?.title).toBe(folder);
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
    expect([...root.querySelectorAll(".ab-item")].map((b) => b.getAttribute("aria-label"))).toEqual(["Lesson", "Explorer", "Project"]);
    expect(root.querySelector<HTMLElement>(".project")!.hidden).toBe(true);
    expect(calls("course_open")).toHaveLength(0);
    Object.defineProperty(root.querySelector(".workbench")!, "clientWidth", { value: 1280 });
    click('.ab-item[data-view="project"]');
    await flush();
    expect(calls("course_open")).toHaveLength(1);
    expect(root.querySelector<HTMLElement>(".project")!.hidden).toBe(false);
    // The Project view opens the file column at 280 px, next to the Lesson.
    expect(root.querySelector<HTMLElement>(".wb-files")!.style.width).toBe("280px");
    expect(root.querySelector<HTMLElement>(".lesson")!.hidden).toBe(false);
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
  it("the file column and the Lesson have their own icons", async () => {
    await open();
    Object.defineProperty(root.querySelector(".workbench")!, "clientWidth", { value: 1280 });
    const files = root.querySelector<HTMLElement>(".wb-files")!;
    const lesson = root.querySelector<HTMLElement>(".lesson")!;
    click('.ab-item[data-view="explorer"]');
    expect(files.hidden).toBe(false);
    // The Explorer opens at 240 px and the Lesson stays next to it.
    expect(files.style.width).toBe("240px");
    expect(root.querySelector<HTMLElement>(".explorer")!.hidden).toBe(false);
    expect(lesson.hidden).toBe(false);
    // The Lesson keeps 360 px for the editor: 1280 - 48 - 240 - 360 at most.
    expect(parseFloat(lesson.style.width)).toBeLessThanOrEqual(632);
    click('.ab-item[data-view="explorer"]');
    expect(files.hidden).toBe(true);
    click('.ab-item[data-view="lesson"]');
    expect(lesson.hidden).toBe(true);
    expect(root.querySelector('.ab-item[data-view="lesson"]')?.getAttribute("aria-pressed")).toBe("false");
    click('.ab-item[data-view="lesson"]');
    expect(lesson.hidden).toBe(false);
  });

  it("on a narrow workbench the Explorer replaces the Lesson while it is open", async () => {
    await open();
    const wb = root.querySelector<HTMLElement>(".workbench")!;
    let width = 1000;
    Object.defineProperty(wb, "clientWidth", { get: () => width });
    const lesson = root.querySelector<HTMLElement>(".lesson")!;
    click('.ab-item[data-view="explorer"]');
    expect(lesson.hidden).toBe(true);
    expect(root.querySelector('.ab-item[data-view="lesson"]')?.getAttribute("aria-pressed")).toBe("false");
    click('.ab-item[data-view="explorer"]');
    expect(lesson.hidden).toBe(false);
    // Pressing the Lesson icon brings it back and closes the file column.
    click('.ab-item[data-view="explorer"]');
    expect(lesson.hidden).toBe(true);
    click('.ab-item[data-view="lesson"]');
    expect(lesson.hidden).toBe(false);
    expect(root.querySelector<HTMLElement>(".wb-files")!.hidden).toBe(true);
    // Growing the window past 48 + 240 + 720 brings the Lesson back next to the Explorer.
    click('.ab-item[data-view="explorer"]');
    expect(lesson.hidden).toBe(true);
    width = 1280;
    window.dispatchEvent(new Event("resize"));
    expect(lesson.hidden).toBe(false);
    expect(root.querySelector<HTMLElement>(".wb-files")!.hidden).toBe(false);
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

  it("the step card runs its command in the terminal", async () => {
    await open();
    expect(root.querySelector(".step-card .card-text")?.textContent).toBe("Press Run.");
    expect(root.querySelector(".step-card .step-command")).toBeNull();
    click(".lesson-next");
    await flush();
    expect(root.querySelector(".step-card .card-text")?.textContent).toBe("List the files.");
    expect(texts(".step-card .step-command code")).toEqual(["ls"]);
    click(".step-card .step-run");
    await flush();
    expect(calls("pty_write")).toEqual([["pty_write", { id: 7, data: "ls\r" }]]);
    expect(calls("pty_spawn")).toHaveLength(1);
    // A new_terminal step opens a second terminal and types there.
    click(".lesson-next");
    await flush();
    click(".step-card .step-run");
    await flush();
    expect(calls("pty_spawn")).toHaveLength(2);
    expect(calls("pty_write")[1]).toEqual(["pty_write", { id: 8, data: "nc 127.0.0.1 7878\r" }]);
    expect(texts(".panel-tab")).toEqual(["Terminal 1", "Terminal 2"]);
    expect(root.querySelector(".panel-tab.active")?.textContent).toBe("Terminal 2");
    // Typing in the terminal goes to its PTY.
    terms[0].onDataCb!("pwd\r");
    expect(calls("pty_write")[2]).toEqual(["pty_write", { id: 7, data: "pwd\r" }]);
    // Docs list the activity's links.
    click(".lesson-docs");
    expect(texts(".docs-link")).toEqual(["The Rust Book"]);
  });
  it("types placeholder commands without Enter so they can be edited", async () => {
    await open();
    click('.seg[data-step="4"]');
    await flush();
    const type = root.querySelector<HTMLButtonElement>(".step-card .step-type")!;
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
  it("reopens the stored file at its line, and saves the position only after a real move", async () => {
    stored.activities["rust-book"] = { current_step: 1, done_steps: [], visited_steps: [1], last_url: null, updated: 1, editor: { path: "README.md", line: 2, col: 1 } };
    await open();
    const editor = recorder.editors[0];
    expect(editor.activePath()).toBe(README);
    expect(editor.revealed).toEqual([[2, 1]]);
    const editorPatches = () => calls("learning_set_activity").filter((c) => (c[1] as { patch: ActivityPatch }).patch.editor);
    vi.useFakeTimers();
    await vi.advanceTimersByTimeAsync(2000);
    // Opening and restoring wrote nothing, so looking does not make the activity the newest.
    expect(editorPatches()).toEqual([]);
    editor.handlers.onCursor(1, 3);
    await vi.advanceTimersByTimeAsync(2000);
    expect(editorPatches().map((c) => (c[1] as { patch: ActivityPatch }).patch.editor)).toEqual([{ path: "README.md", line: 1, col: 3 }]);
  });
  it("a stored file that is gone falls back to open_file", async () => {
    stored.activities["rust-book"] = { current_step: 1, done_steps: [], visited_steps: [1], last_url: null, updated: 1, editor: { path: "src/gone.rs", line: 9, col: 1 } };
    await open(["activities/rust-book/src/gone.rs"]);
    expect(recorder.editors[0].activePath()).toBe(MAIN);
    expect(recorder.editors[0].revealed).toEqual([]);
    expect(root.querySelector(".sb-message")?.textContent).toBe("");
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
  it("the file column can be dragged wider", async () => {
    await open();
    click('.ab-item[data-view="explorer"]');
    const files = root.querySelector<HTMLElement>(".wb-files")!;
    const handle = files.querySelector<HTMLElement>(".sidebar-resize")!;
    expect(handle.getAttribute("role")).toBe("separator");
    Object.defineProperty(root.querySelector(".workbench")!, "clientWidth", { value: 1200 });
    handle.dispatchEvent(Object.assign(new Event("pointerdown"), { clientX: 300 }));
    window.dispatchEvent(Object.assign(new Event("pointermove"), { clientX: 200 }));
    window.dispatchEvent(new Event("pointerup"));
    // jsdom has no layout, so the start width is the style's 240 px; the clamp is 200..600.
    expect(files.style.width).toBe("200px");
    handle.dispatchEvent(Object.assign(new Event("pointerdown"), { clientX: 0 }));
    window.dispatchEvent(Object.assign(new Event("pointermove"), { clientX: 2000 }));
    window.dispatchEvent(new Event("pointerup"));
    expect(files.style.width).toBe("600px");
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
    expect(root.querySelector(".sb-save")?.textContent).toBe("Saving\u2026");
    click(".wb-run");
    await vi.waitFor(() => expect(calls("pty_write")).toHaveLength(1));
    expect(calls("ws_write_file")).toEqual([["ws_write_file", { path: MAIN, contents: "fn main() {}\n", base: await diskHash(MAIN) }]]);
    expect(editor.saved).toEqual([MAIN]);
    expect(root.querySelector(".sb-save")?.textContent).toBe("Saved");
    expect(calls("pty_write")).toEqual([["pty_write", { id: 7, data: "\x03" }]]);
    await vi.waitFor(() => expect(calls("pty_write")).toHaveLength(2));
    expect(calls("pty_write")[1]).toEqual(["pty_write", { id: 7, data: "cargo run\r" }]);
    const order = invoke.mock.calls.map((c) => c[0]);
    expect(order.indexOf("ws_write_file")).toBeLessThan(order.indexOf("pty_write"));
  });

  it("Run and step commands do not start while a file is not saved; Retry runs them once it saves", async () => {
    await open();
    const base = invoke.getMockImplementation()!;
    let full = true;
    invoke.mockImplementation(async (cmd: string, args?: Record<string, unknown>) => {
      if (cmd === "ws_write_file" && full) throw "disk full";
      return base(cmd, args);
    });
    recorder.editors[0].edit(MAIN, "fn main() {}\n");
    click(".wb-run");
    await vi.waitFor(() => expect(root.querySelector<HTMLElement>(".panel-notice")!.hidden).toBe(false));
    expect(root.querySelector(".panel-notice-text")?.textContent).toBe("main.rs isn't saved (disk full), so Run didn't start.");
    expect(texts(".panel-notice-action")).toEqual(["Retry", "Close"]);
    expect(calls("pty_write")).toHaveLength(0);
    expect(root.querySelector(".sb-save.error")?.textContent).toBe("Couldn't save main.rs: disk full");
    // A step command is blocked the same way.
    click(".lesson-next");
    await flush();
    root.querySelector<HTMLElement>(".step-card .step-run")!.click();
    await flush();
    expect(calls("pty_write")).toHaveLength(0);
    full = false;
    // Retry saves, then runs the blocked step command.
    root.querySelector<HTMLElement>(".panel-notice-action")!.click();
    await vi.waitFor(() => expect(calls("pty_write")).toHaveLength(1));
    expect(calls("pty_write")[0]).toEqual(["pty_write", { id: 7, data: "ls\r" }]);
    expect(root.querySelector<HTMLElement>(".panel-notice")!.hidden).toBe(true);
    expect(root.querySelector(".sb-save")?.textContent).toBe("Saved");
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
    await vi.waitFor(() => expect(texts(".editor-tab")).toEqual([]));
    expect(calls("ws_write_file")).toEqual([["ws_write_file", { path: MAIN, contents: "changed\n", base: await diskHash(MAIN) }]]);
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

  it("Cmd+F in a terminal opens its find bar instead of reaching the shell", async () => {
    await open();
    const term = terms[0];
    expect(term.options?.allowProposedApi).toBe(true);
    expect(term.addons).toHaveLength(2);
    const handler = term.keyHandler!;
    const ev = (key: string, init: KeyboardEventInit = {}, type = "keydown") => new KeyboardEvent(type, { key, ...init });
    // Other keys pass through to xterm.
    expect(handler(ev("f"))).toBe(true);
    expect(handler(ev("c", { metaKey: true }))).toBe(true);
    expect(handler(ev("f", { metaKey: true, shiftKey: true }))).toBe(true);
    expect(handler(ev("f", { metaKey: true, altKey: true }))).toBe(true);
    expect(handler(ev("f", { metaKey: true }, "keyup"))).toBe(true);
    expect(root.querySelector(".find-bar")).toBeNull();
    expect(handler(ev("f", { metaKey: true }))).toBe(false);
    const body = root.querySelector<HTMLElement>(".panel-body")!;
    expect(body.querySelector(".find-bar")).not.toBeNull();
    expect(document.activeElement).toBe(body.querySelector(".find-input"));
    // A second Cmd+F reuses the open bar.
    expect(handler(ev("f", { metaKey: true }))).toBe(false);
    expect(root.querySelectorAll(".find-bar")).toHaveLength(1);
    body.querySelector<HTMLElement>(".find-close")!.click();
    expect(root.querySelector(".find-bar")).toBeNull();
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
    // The kept map writes it in the background, with base.
    await vi.waitFor(() => expect(calls("ws_write_file")).toHaveLength(1));
    expect(calls("ws_write_file")).toEqual([["ws_write_file", { path: MAIN, contents: "unsaved\n", base: await diskHash(MAIN) }]]);
    // Shortcuts are removed with it.
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "F5" }));
    await flush();
    expect(calls("pty_write")).toHaveLength(0);
  });

  it("New File never overwrites an existing file", async () => {
    await open();
    const base = invoke.getMockImplementation()!;
    invoke.mockImplementation(async (cmd: string, args?: Record<string, unknown>) => {
      if (cmd === "ws_write_file") throw "main.rs already exists";
      return base(cmd, args);
    });
    click('.ab-item[data-view="explorer"]');
    click(".new-file");
    const input = root.querySelector<HTMLInputElement>(".new-file-input")!;
    input.value = "src/main.rs";
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
    await flush();
    expect(calls("ws_write_file")).toEqual([["ws_write_file", { path: MAIN, contents: "", createNew: true }]]);
    expect(root.querySelector(".explorer-message")?.textContent).toBe("main.rs already exists");
    expect(input.hidden).toBe(false);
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
  it("the Lesson shows the step's page under the card, with the attribution", async () => {
    await open();
    const lesson = root.querySelector<HTMLElement>(".lesson")!;
    // Grid order: activity bar, file column, Lesson, editor.
    const kids = [...root.querySelector(".workbench")!.children].map((e) => e.className.split(" ")[0]);
    expect(kids).toEqual(["titlebar", "activitybar", "wb-files", "lesson", "wb-main", "statusbar"]);
    expect(calls("content_page").map((c) => c[1])).toEqual([{ source: "rust-book", page: "ch01-03-hello-cargo" }]);
    expect(lesson.querySelector(".cp-page")?.textContent).toBe("1.3 Hello, Cargo!");
    expect(lesson.querySelector(".course-text h2")?.textContent).toBe("Hello, Cargo!");
    expect(lesson.querySelector(".cp-attrib")?.textContent).toContain("Steve Klabnik, Carol Nichols and Chris Krycho");
    expect(lesson.querySelector(".cp-licence")?.textContent).toBe("Licence");
    // Nothing writes the old Course pane key any more.
    expect(localStorage.getItem("hh.course.rust-book")).toBeNull();
  });
  it("a step without reading opens the page last shown", async () => {
    stored.activities["rust-book"] = {
      current_step: 2,
      done_steps: [],
      visited_steps: [1],
      last_url: "https://doc.rust-lang.org/book/ch03-01-variables-and-mutability.html#shadowing",
      updated: 1,
    };
    await open();
    expect(root.querySelector(".lesson-step")?.textContent).toBe("Step 2 of 5");
    expect(calls("content_page").map((c) => c[1])).toEqual([{ source: "rust-book", page: "ch03-01-variables-and-mutability" }]);
    expect(root.querySelector(".lesson .cp-page")?.textContent).toBe("3.1 Variables and Mutability");
  });
  it("Docs links open in the Lesson, not straight in the browser", async () => {
    await open();
    click(".lesson-docs");
    click(".docs-link");
    await flush();
    expect(calls("content_page").at(-1)![1]).toEqual({ source: "rust-book", page: "title-page" });
    expect(openUrl).not.toHaveBeenCalled();
    // A site that is not bundled shows in the embedded browser view.
    await openOther("repair-01-safety");
    // Nothing to read in its steps, so the Lesson lists them.
    expect(root.querySelector<HTMLElement>(".steps-list")!.hidden).toBe(false);
    expect(calls("web_pane_open")).toHaveLength(0);
    click(".lesson-docs");
    click(".docs-link");
    await flush();
    expect(calls("web_pane_open")[0][1]).toMatchObject({ url: "https://www.ifixit.com/Guide" });
    expect(root.querySelector<HTMLElement>(".lesson .cp-web-host")!.hidden).toBe(false);
    expect(openUrl).not.toHaveBeenCalled();
    disposeWorkbench();
    expect(calls("web_pane_close")).toHaveLength(1);
  });
  it("an activity with no links or reads lists its steps and has no Docs", async () => {
    await openOther("pihole-by-hand");
    expect(root.querySelector(".lesson-docs")).toBeNull();
    expect(texts(".steps-list .steps-text")).toEqual(["Read the page.", "Write it down.", "Finished: it is written down."]);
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
  /** The Lesson's step `n`, and its Check button pressed. */
  const goTo = async (n: number) => {
    click(`.seg[data-step="${n}"]`);
    await flush();
  };
  const pressCheck = async (n: number) => {
    await goTo(n);
    click(".step-card .card-check");
    await flush();
  };
  const tab = () => root.querySelector<HTMLElement>(".check-panel")!;

  it("a Check tab sits left of the terminals, and Check selects it", async () => {
    await openChecked();
    expect(texts(".panel-tab")).toEqual(["Check", "Terminal 1"]);
    expect(root.querySelector(".panel-tab.active")?.textContent).toBe("Terminal 1");
    expect(root.querySelector<HTMLButtonElement>(".step-card .card-check")!.title).toBe("Check this step's result");
    await goTo(2);
    expect(root.querySelector<HTMLButtonElement>(".step-card .card-check")!.title).toBe("Check: The program runs");
    await goTo(3);
    expect(root.querySelector(".step-card .card-check")).toBeNull();
    expect(tab().textContent).toBe("Step 3Step 3 has no check.");
    await pressCheck(1);
    expect(root.querySelector(".panel-tab.active")?.textContent).toBe("Check");
    expect(root.querySelector<HTMLButtonElement>(".panel-kill")!.disabled).toBe(true);
    expect(tab().getAttribute("aria-live")).toBe("polite");
    // Run writes to Terminal 1 and brings it back.
    click(".wb-run");
    await vi.waitFor(() => expect(calls("pty_write").length).toBeGreaterThan(0));
    expect(root.querySelector(".panel-tab.active")?.textContent).toBe("Terminal 1");
    // claude_status is asked once, when the workbench opens.
    expect(calls("claude_status")).toHaveLength(1);
  });

  it("a passing check shows Passed and no hint", async () => {
    await openChecked();
    await pressCheck(1);
    expect(calls("run_check")[0][1]).toMatchObject({ activityId: "rust-book", step: 1 });
    const box = tab().querySelector(".check-box.passed")!;
    expect(box.querySelector(".check-heading")?.textContent).toBe("Passed");
    expect(box.querySelector(".check-hint")).toBeNull();
    expect(box.querySelector(".check-rows")).toBeNull();
    expect(texts(".check-item-label")).toEqual(["Prints \"Hello from Hobby Hub!\""]);
    expect(root.querySelector(".step-card .card-status")?.textContent).toBe("Passed");
    // Next step goes on; Claude is not installed, so there is no Ask button.
    expect(box.querySelector(".check-next")?.textContent).toBe("Next step");
    expect(box.querySelector(".check-ai-ask")).toBeNull();
  });

  it("a failing check shows the first difference, Expected, What you got, the hint and the output", async () => {
    await openChecked({ runCheck: async () => failed });
    await pressCheck(2);
    const box = tab().querySelector(".check-box.failed")!;
    expect(tab().querySelector(".check-panel-heading")?.textContent).toBe("Step 2 \u00b7 The program runs");
    expect(box.querySelector(".check-heading")?.textContent).toBe("Not yet");
    expect(box.querySelector(".check-label")?.textContent).toBe("The program runs");
    // The failed item, and so the first difference, comes first.
    expect([...box.querySelectorAll(".check-item")].map((li) => li.className)).toEqual(["check-item fail", "check-item pass"]);
    expect(box.querySelector(".check-summary")?.textContent).toBe("Line 2 is \"2\", expected \"4\"");
    expect([...box.querySelectorAll(".check-rows dt")].map((e) => e.textContent)).toEqual(["Expected", "What you got"]);
    expect([...box.querySelectorAll(".check-rows dd")].map((e) => e.textContent)).toEqual(["1\n4\n9", "1\n2\n3"]);
    expect(box.querySelector(".check-hint")?.textContent).toBe("Hint: Use a for loop over a range, as in chapter 3.5.");
    expect(box.querySelector(".check-output summary")?.textContent).toBe("Show output");
    expect(box.querySelector(".check-output pre")?.textContent).toBe("1\n2\n3");
    expect(box.querySelector(".check-next")).toBeNull();
    expect(root.querySelector(".step-card .card-status")?.textContent).toBe("Not yet \u00b7 Show details");
  });

  it("check.py report items say What's wrong in the body font; a label that quotes the value drops Expected", async () => {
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
    const box = tab().querySelector(".check-box.failed")!;
    const rows = [...box.querySelectorAll(".check-item")].map((li) => [...li.querySelectorAll("dt")].map((e) => e.textContent));
    // Failed items first, in their order, then what passed.
    expect(rows).toEqual([["What's wrong"], [], ["What you got"], []]);
    expect(box.textContent).not.toContain("PASS");
    const label = box.querySelector(".check-item:nth-child(3) .check-item-label")!;
    expect(label.textContent).toBe("Prints \"GET 200 https://example.com/about\"");
    expect(label.querySelectorAll("wbr")).toHaveLength(3);
    expect(box.querySelector(".check-hint")?.textContent).toBe("Hint: Start with the first item marked with a cross.");
    const wrong = box.querySelector(".check-item:nth-child(1) dd")!;
    expect(wrong.className).toBe("check-prose");
    expect(wrong.querySelector(".nowrap")?.textContent).toBe("--no-edit");
    expect(wrong.textContent).toBe("on main, run git merge --no-edit order-by-total");
  });
  it("a passed step keeps its mark after the workbench reopens, and after a later failure", async () => {
    await openChecked();
    const seg = () => root.querySelector<HTMLElement>('.seg[data-step="1"]')!;
    expect(seg().classList.contains("done")).toBe(false);
    await pressCheck(1);
    expect(seg().classList.contains("done")).toBe(true);
    await goTo(1);
    expect(root.querySelector(".step-card .step-mark")?.getAttribute("aria-label")).toBe("Done");
    // The mark goes to the learning data, not localStorage.
    expect(learning.activity("rust-book")?.done_steps).toEqual([1]);
    expect(await learning.flush()).toEqual([]);
    const patches = calls("learning_set_activity").map((c) => c[1] as { id: string; patch: ActivityPatch });
    expect(patches.filter((p) => p.patch.done_add?.length)).toEqual([{ id: "rust-book", patch: expect.objectContaining({ done_add: [1] }) }]);
    expect(stored.activities["rust-book"].done_steps).toEqual([1]);
    expect(localStorage.getItem("hh.checks.rust-book")).toBeNull();
    disposeWorkbench();
    await openChecked({ runCheck: async () => failed });
    expect(seg().classList.contains("done")).toBe(true);
    expect(root.querySelector('.seg[data-step="2"]')!.classList.contains("done")).toBe(false);
    // The Lesson opens at the stored step; step 1 offers Next step now.
    expect(root.querySelector(".lesson-step")?.textContent).toBe("Step 1 of 5");
    expect(texts(".step-card .card-actions .btn")).toEqual(["Next step"]);
    await pressCheck(2);
    expect(tab().querySelector(".check-box.failed")).not.toBeNull();
    expect(seg().classList.contains("done")).toBe(true);
    await learning.flush();
    expect(calls("learning_set_activity").filter((c) => (c[1] as { patch: ActivityPatch }).patch.done_remove?.length)).toHaveLength(0);
  });
  it("saves dirty files before running the check", async () => {
    await openChecked();
    recorder.editors[0].edit(MAIN, "fn main() {}\n");
    await pressCheck(1);
    await vi.waitFor(() => expect(calls("run_check")).toHaveLength(1));
    const order = invoke.mock.calls.map((c) => c[0]);
    expect(calls("ws_write_file")).toEqual([["ws_write_file", { path: MAIN, contents: "fn main() {}\n", base: await diskHash(MAIN) }]]);
    expect(order.indexOf("ws_write_file")).toBeLessThan(order.indexOf("run_check"));
  });

  it("does not run the check while a file is not saved, and Retry runs it", async () => {
    await openChecked();
    const base = invoke.getMockImplementation()!;
    let full = true;
    invoke.mockImplementation(async (cmd: string, args?: Record<string, unknown>) => {
      if (cmd === "ws_write_file" && full) throw "disk full";
      return base(cmd, args);
    });
    recorder.editors[0].edit(MAIN, "fn main() {}\n");
    await pressCheck(1);
    await vi.waitFor(() => expect(tab().querySelector(".check-blocked")).not.toBeNull());
    expect(tab().querySelector(".check-blocked")?.textContent).toBe("main.rs isn't saved (disk full), so the check didn't start. Retry");
    expect(calls("run_check")).toHaveLength(0);
    full = false;
    tab().querySelector<HTMLElement>(".check-retry")!.click();
    await vi.waitFor(() => expect(calls("run_check")).toHaveLength(1));
    await vi.waitFor(() => expect(tab().querySelector(".check-box.passed")).not.toBeNull());
  });

  it("shows Checking… and Stop while it runs; Stop calls ai_cancel", async () => {
    let reject: (e: Error) => void = () => {};
    await openChecked({ runCheck: () => new Promise<CheckResult>((_, r) => (reject = r)) });
    await pressCheck(1);
    expect(root.querySelector(".step-card .card-status")?.textContent).toBe("Checking\u2026 Stop");
    expect(tab().querySelector(".check-running")?.textContent).toBe("Checking\u2026 Stop");
    // One check at a time.
    await goTo(2);
    expect(root.querySelector<HTMLButtonElement>(".step-card .card-check")!.disabled).toBe(true);
    await goTo(1);
    click(".step-card .card-stop");
    await flush();
    const runId = calls("run_check")[0][1].runId;
    expect(calls("ai_cancel")).toEqual([["ai_cancel", { runId }]]);
    reject(new Error("stopped"));
    await flush();
    expect(root.querySelector(".step-card .card-status")?.textContent).toBe("Stopped");
    expect(tab().querySelector(".check-stopped")?.textContent).toBe("Stopped.");
    await goTo(2);
    expect(root.querySelector<HTMLButtonElement>(".step-card .card-check")!.disabled).toBe(false);
  });

  it("Mark done on the last step is the title bar's Mark done", async () => {
    await openChecked();
    await goTo(5);
    expect(root.querySelector(".step-card .card-mark-done")?.textContent).toBe("Mark done (+30 points)");
    click(".step-card .card-mark-done");
    await flush();
    expect(calls("set_activity_done")).toEqual([["set_activity_done", { id: "rust-book", done: true }]]);
    expect(root.querySelector(".titlebar .done-toggle")?.textContent).toBe("Done");
    // The completion card takes the step card's place until Close.
    expect(root.querySelector(".step-card .completion-title")?.textContent).toBe("Finished: The Rust Book, chapters 1-3");
    expect(root.querySelector(".step-card .completion-back")?.textContent).toBe("Back to Coding");
    click(".step-card .completion-close");
    expect(root.querySelector(".step-card .completion")).toBeNull();
    expect(root.querySelector(".step-card .card-finished")?.textContent).toBe("Finished");
    expect(learning.activity("rust-book")?.done_steps).toEqual([5]);
    disposeWorkbench();
    await openChecked({ done: true });
    await goTo(2);
    expect(root.querySelector(".step-card .card-finished")).not.toBeNull();
    expect(root.querySelector(".step-card .card-check")).toBeNull();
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
    const ask = tab().querySelector<HTMLElement>(".check-ai-ask")!;
    expect(ask.textContent).toBe("Ask Claude for feedback");
    ask.click();
    await flush();
    expect(calls("ai_check")[0][1]).toMatchObject({ activityId: "rust-book", step: 2, result: failed });
    expect(tab().querySelector(".check-ai-ask")).toBeNull();
    const ai = () => tab().querySelector(".check-ai")!;
    expect(ai().querySelector(".check-ai-name")?.textContent).toBe("Claude");
    expect(ai().querySelector(".check-ai-live")?.textContent).toBe("Reading src/main.rs");
    ai().querySelector<HTMLElement>(".check-ai-stop")!.click();
    expect(calls("ai_cancel")[0][1]).toEqual({ runId: calls("ai_check")[0][1].runId });
    finish({ text: "Line 3 prints **n**. What should it print?", code_removed: false });
    await flush();
    expect(ai().querySelector(".check-ai-running")).toBeNull();
    expect(ai().querySelector(".check-ai-body strong")?.textContent).toBe("n");
    expect(ai().querySelector(".check-ai-body")?.textContent).toContain("What should it print?");
  });

  it("a signed-out Claude shows how to sign in", async () => {
    await openChecked({ installed: true, runCheck: async () => failed, aiCheck: async () => Promise.reject(SIGNED_OUT) });
    await pressCheck(2);
    tab().querySelector<HTMLElement>(".check-ai-ask")!.click();
    await flush();
    expect(tab().querySelector(".check-ai .check-error")?.textContent).toBe(SIGNED_OUT);
    // The check itself still works.
    expect(root.querySelector<HTMLButtonElement>(".step-card .card-check")!.disabled).toBe(false);
  });
});
describe("a course part's workbench", () => {
  /** A backend for courseCatalog; `setup` answers run_setup and `spawn` pty_spawn. */
  function courseBackend(o: { cat?: Catalog; view: () => ProgressView; setup?: (args: Record<string, unknown>) => Promise<ProgressView>; spawn?: (cwd: string) => number }) {
    invoke.mockImplementation(async (cmd: string, args?: Record<string, unknown>) => {
      switch (cmd) {
        case "get_catalog":
          return o.cat ?? courseCatalog;
        case "get_progress":
          return o.view();
        case "run_setup":
          return o.setup!(args!);
        case "get_setup_plan":
          return { activity_id: String(args?.id), folder, steps: [{ kind: "require_tool", tool: "cargo", description: "cargo", check: [], argv: [], needed: true, note: "Install Rust first." }] };
        case "ws_list_dir":
          return [];
        case "ws_read_file":
          throw new Error("No such file");
        case "pty_spawn":
          return o.spawn ? o.spawn(String(args?.cwd)) : 9;
        case "pty_write":
        case "pty_resize":
        case "pty_kill":
          return undefined;
        default:
          return course(cmd, args);
      }
    });
  }
  const setUpCh4 = (v: ProgressView): ProgressView => ({ ...v, progress: { ...v.progress, setup_done: { ...v.progress.setup_done, ch4: folder } } });
  it("sets up a part quietly, then opens it with the course back link and its number", async () => {
    let view = afterChapter3();
    let finish!: () => void;
    courseBackend({
      view: () => view,
      setup: () =>
        new Promise((resolve) => {
          finish = () => {
            view = setUpCh4(view);
            resolve(view);
          };
        }),
    });
    const done = renderWorkbench(root, "ch4");
    await flush();
    const message = root.querySelector(".wb-message")!;
    expect(message.querySelector(".wb-setting-up")?.textContent).toBe("Setting up chapter 4\u2026");
    expect(message.querySelector(".wb-back")?.getAttribute("href")).toBe("#/coding/the-rust-book");
    expect(calls("run_setup")[0][1]).toMatchObject({ id: "ch4", quiet: true });
    expect(root.querySelector(".setup-dialog")).toBeNull();
    finish();
    await done;
    await flush();
    expect(root.querySelector(".workbench")).not.toBeNull();
    expect(root.querySelector(".titlebar .wb-back")?.textContent).toBe("The Rust Book");
    expect(root.querySelector(".titlebar .wb-back")?.getAttribute("href")).toBe("#/coding/the-rust-book");
    expect(root.querySelector(".titlebar .wb-part")?.textContent).toBe("Chapter 4 of 5");
    expect(calls("run_setup")).toHaveLength(1);
  });
  it("falls back to the setup dialog with the reason when quiet setup fails", async () => {
    courseBackend({ view: afterChapter3, setup: () => Promise.reject(new Error("Quiet setup: cargo is not installed")) });
    await renderWorkbench(root, "ch4");
    await flush();
    const dialog = root.querySelector(".setup-dialog")!;
    expect(dialog.querySelector(".setup-note")?.textContent).toBe("Quiet setup: cargo is not installed");
    expect(dialog.querySelector(".back")?.textContent).toBe("The Rust Book");
    expect(dialog.querySelector(".back")?.getAttribute("href")).toBe("#/coding/the-rust-book");
    expect(calls("run_setup")).toHaveLength(1);
  });
  it("part 1 never sets up quietly", async () => {
    courseBackend({ view: () => courseProgressView(), setup: () => Promise.reject(new Error("not called")) });
    await renderWorkbench(root, "ch1");
    await flush();
    expect(root.querySelector(".setup-dialog")).not.toBeNull();
    expect(calls("run_setup")).toHaveLength(0);
  });
  it("starts the terminal in project_dir, and in the activity folder with a line when it is missing", async () => {
    const cat: Catalog = { ...courseCatalog, activities: courseCatalog.activities.map((a) => (a.id === "ch4" ? { ...a, project_dir: "minigrep" } : a)) };
    courseBackend({ cat, view: () => setUpCh4(afterChapter3()) });
    await renderWorkbench(root, "ch4");
    await flush();
    expect(calls("pty_spawn")[0][1]).toMatchObject({ cwd: "activities/rust-book/minigrep" });
    disposeWorkbench();
    invoke.mockReset();
    terms.length = 0;
    courseBackend({
      cat,
      view: () => setUpCh4(afterChapter3()),
      spawn: (cwd) => {
        if (cwd.endsWith("/minigrep")) throw new Error("not a folder");
        return 9;
      },
    });
    await renderWorkbench(root, "ch4");
    await flush();
    expect(calls("pty_spawn").map((c) => (c[1] as { cwd: string }).cwd)).toEqual(["activities/rust-book/minigrep", "activities/rust-book"]);
    expect(terms[0].written.join("")).toContain("minigrep/ is missing, so this terminal starts in the activity folder.");
  });
});
