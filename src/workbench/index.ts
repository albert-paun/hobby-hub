// VS Code-style workbench: title bar with Run, activity bar, side bar
// (Explorer, Guide), Monaco editor tabs, terminal panel, the Course pane
// right of the editor, and the status bar.
import { api, type Activity, type CourseManifest, type ProgressView } from "../api";
import { lockLabel } from "../components/activityCard";
import { setupDialog } from "../components/setupDialog";
import { setPendingSave } from "../pendingSaves";
import { href } from "../router";
import { clear, errorText, h } from "../ui/dom";
import { arrowLeft, book, check, file, gitPullRequest, list, lock, play, x } from "../ui/icons";
import { createCoursePane, hasCourse, startUrl } from "./coursePane";
import { createExplorer } from "./explorer";
import { createGuide } from "./guide";
import { languageFor } from "./languages";
import { disposeWorkbench, setWorkbenchCleanup } from "./lifecycle";
import { createCodeEditor } from "./monaco";
import { createProjectView } from "./project";
import { createStatusBar } from "./statusBar";
import { createTerminalPanel } from "./terminalPanel";

export { disposeWorkbench };
const SIDEBAR_MIN = 200;
const SIDEBAR_MAX_SHARE = 0.5;
const ACTIVITYBAR = 48;
/** The Course pane starts at this share of the space right of the side bar. */
const PANE_SHARE = 0.4;
/** Web pages (Learn Git Branching, the Nand2Tetris IDE) start wider. */
const PANE_WEB_SHARE = 0.6;
const PANE_MAX_SHARE = 0.6;
/** The editor always keeps this much. */
const EDITOR_MIN = 320;
/** The bundled course texts never change while the app runs. */
let contentIndex: Promise<CourseManifest[]> | null = null;
const loadContentIndex = () => {
  contentIndex ??= api.contentIndex().catch(() => {
    contentIndex = null;
    return [];
  });
  return contentIndex;
};

const backLink = (activity: Activity, sectionTitle: string) =>
  h("a", { class: "wb-back", href: href(activity.section) }, arrowLeft(), sectionTitle);

export async function renderWorkbench(root: HTMLElement, id: string): Promise<void> {
  disposeWorkbench();
  const [catalog, view, index] = await Promise.all([api.getCatalog(), api.getProgress(), loadContentIndex()]);
  const activity = catalog.activities.find((a) => a.id === id);
  clear(root);
  if (!activity) {
    root.append(h("div", { class: "wb-message" }, h("h1", {}, "Workbench"), h("p", {}, `No activity called "${id}".`)));
    return;
  }
  const sectionTitle = catalog.sections.find((s) => s.id === activity.section)?.title ?? activity.section;
  if (!view.unlocked.includes(id)) {
    root.append(
      h(
        "div",
        { class: "wb-message" },
        backLink(activity, sectionTitle),
        h("h1", {}, activity.title),
        h("p", { class: "lock" }, lock(), lockLabel(activity, catalog, view)),
      ),
    );
    return;
  }
  if (!(id in view.progress.setup_done)) {
    root.append(await setupDialog(activity, () => void renderWorkbench(root, id), sectionTitle));
    return;
  }
  openWorkbench(root, activity, view, sectionTitle, index);
}

type SideView = "explorer" | "guide" | "project";
/** True when the activity has a Run command or a step command. */
export function usesTerminal(activity: Activity): boolean {
  return !!activity.run_command || activity.steps.some((s) => !!s.command);
}

function openWorkbench(root: HTMLElement, activity: Activity, view: ProgressView, sectionTitle: string, index: CourseManifest[]): void {
  const folder = `activities/${activity.folder ?? activity.id}`;
  const folderPath = view.progress.setup_done[activity.id];
  let closed = false;

  const workbench = h("div", { class: "workbench" });
  const status = createStatusBar(folderPath, () => panel.toggle());
  const panel = createTerminalPanel(folder, workbench, (visible) => status.setTerminalVisible(visible), {
    folderAbs: folderPath,
    open: (path, line, col) => void openFileAt(path, line, col),
  });

  // ---- editor area ----
  const tabStrip = h("div", { class: "editor-tabs", role: "tablist", "aria-label": "Open files" });
  const editorHost = h("div", { class: "editor-host", hidden: true });
  const empty = h("p", { class: "editor-empty" }, "Open a file from the Explorer");
  const tabs = new Map<string, HTMLElement>();

  const refreshSave = () => {
    const path = editor.activePath();
    status.setSaveState(path === null ? "" : editor.isDirty(path) ? "Unsaved changes" : "Saved");
  };

  const editor = createCodeEditor(editorHost, {
    onDirtyChange: (path, dirty) => {
      const tab = tabs.get(path);
      tab?.classList.toggle("dirty", dirty);
      const dot = tab?.querySelector<HTMLElement>(".tab-dirty");
      if (dot) dot.hidden = !dirty;
      if (path === editor.activePath()) refreshSave();
    },
    onCursor: (line, col) => status.setCursor(line, col),
    onSave: () => {
      const path = editor.activePath();
      if (path) void saveDoc(path);
    },
  });

  const saveDoc = async (path: string): Promise<void> => {
    const text = editor.getText(path);
    try {
      await api.writeFile(path, text);
      // Typing during the write keeps the document unsaved.
      if (!closed && editor.getText(path) === text) editor.markSaved(path);
      if (!closed) refreshSave();
    } catch (e) {
      status.setSaveState(errorText(e), true);
    }
  };

  const saveAll = async (): Promise<void> => {
    for (const path of editor.dirtyPaths()) await saveDoc(path);
  };

  const showActive = () => {
    const path = editor.activePath();
    for (const [p, tab] of tabs) {
      const on = p === path;
      tab.classList.toggle("active", on);
      tab.setAttribute("aria-selected", String(on));
    }
    editorHost.hidden = path === null;
    empty.hidden = path !== null;
    explorer.setActive(path);
    status.setLanguage(path === null ? null : languageFor(path));
    refreshSave();
  };

  const addTab = (path: string) => {
    const name = path.split("/").pop() ?? path;
    const tab = h(
      "div",
      { class: "editor-tab", role: "tab", "aria-selected": "false", "data-path": path, title: path.slice(folder.length + 1) },
      h("button", { class: "tab-label", onclick: () => void openFile(path) }, file(14), name),
      h("span", { class: "tab-dirty", "aria-label": "Unsaved changes", hidden: true }),
      h("button", { class: "icon-btn tab-close", "aria-label": `Close ${name}`, title: "Close", onclick: () => void closeTab(path) }, x(12)),
    );
    tabs.set(path, tab);
    tabStrip.append(tab);
  };

  /** Open a file in a tab. `quiet` hides the error when the file is missing. */
  const openFile = async (path: string, quiet = false): Promise<boolean> => {
    if (!tabs.has(path)) {
      let text: string;
      try {
        text = await api.readFile(path);
      } catch (e) {
        if (!quiet && !closed) status.setSaveState(errorText(e), true);
        return false;
      }
      if (closed) return false;
      if (!tabs.has(path)) {
        editor.openDocument(path, text);
        addTab(path);
      }
    }
    editor.openDocument(path, "");
    showActive();
    return true;
  };

  const openFileAt = async (path: string, line: number, col: number): Promise<void> => {
    if ((await openFile(path)) && !closed) editor.reveal(line, col);
  };
  const closeTab = async (path: string): Promise<void> => {
    if (editor.isDirty(path)) await saveDoc(path);
    if (closed || editor.isDirty(path)) return;
    const order = [...tabs.keys()];
    const wasActive = editor.activePath() === path;
    editor.closeDocument(path);
    tabs.get(path)?.remove();
    tabs.delete(path);
    const rest = order.filter((p) => p !== path);
    if (wasActive && rest.length > 0) {
      await openFile(rest[Math.min(order.indexOf(path), rest.length - 1)]);
    } else {
      showActive();
    }
  };

  // ---- side bar ----
  const explorer = createExplorer(folder, activity.folder ?? activity.id, (path) => void openFile(path));
  // ---- Course pane ----
  const sidebarWidth = () => (sidebar.hidden ? 0 : sidebar.getBoundingClientRect().width);
  const readButton = hasCourse(activity)
    ? h("button", { class: "btn btn-quiet wb-read", "aria-pressed": "false", title: "Show or hide the course text", onclick: () => void pane.toggle() }, book(14), "Read")
    : null;
  const pane = createCoursePane({
    activity,
    index,
    onStatus: (message, isError) => status.setSaveState(message, isError),
    onOpenChange: (open) => readButton?.setAttribute("aria-pressed", String(open)),
    defaultWidth: (kind) => (workbench.clientWidth - ACTIVITYBAR - sidebarWidth()) * (kind === "web" ? PANE_WEB_SHARE : PANE_SHARE),
    maxWidth: () => Math.min(workbench.clientWidth * PANE_MAX_SHARE, workbench.clientWidth - ACTIVITYBAR - sidebarWidth() - EDITOR_MIN),
  });
  let done = view.progress.completed.includes(activity.id);
  const doneButton = h("button", { class: "btn btn-quiet done-toggle" });
  const drawDone = () => {
    doneButton.classList.toggle("is-done", done);
    doneButton.setAttribute("aria-pressed", String(done));
    doneButton.replaceChildren(...(done ? [check(), "Done"] : ["Mark done"]));
  };
  drawDone();
  const setDone = async (next: boolean): Promise<void> => {
    try {
      await api.setActivityDone(activity.id, next);
      done = next;
      drawDone();
    } catch (e) {
      status.setSaveState(errorText(e), true);
    }
  };
  doneButton.addEventListener("click", () => void setDone(!done));
  // Claude is asked about only when a step has a check to give feedback on.
  const claudeInstalled = activity.steps.some((s) => s.check)
    ? api.claudeStatus().then((s) => s.installed, () => false)
    : Promise.resolve(false);
  const guide = createGuide(
    activity,
    (command, newTerminal, enter) => void panel.run(command, { newTerminal, enter }),
    { open: (url) => void pane.open(url), index },
    { saveAll, isDone: () => done, markDone: () => setDone(true), claudeInstalled },
  );
  // The contribution course's pretend GitHub, only for its activities.
  const project = activity.project_panel
    ? createProjectView({
        openFile: (path) => void openFile(`${folder}/${path}`),
        onError: (message) => status.setSaveState(message, true),
      })
    : null;
  const sidebarHandle = h("div", { class: "sidebar-resize", role: "separator", "aria-orientation": "vertical", "aria-label": "Resize side bar" });
  const sidebar = h("aside", { class: "wb-sidebar" }, h("div", { class: "sb-scroll" }, explorer.el, guide.el, project?.el), sidebarHandle);
  // Drag the right edge to resize: 200px up to half the workbench.
  sidebarHandle.addEventListener("pointerdown", (down: PointerEvent) => {
    down.preventDefault();
    const startX = down.clientX;
    const startWidth = sidebar.getBoundingClientRect().width;
    const move = (ev: PointerEvent) => {
      const max = Math.max(SIDEBAR_MIN, workbench.clientWidth * SIDEBAR_MAX_SHARE);
      sidebar.style.width = `${Math.min(max, Math.max(SIDEBAR_MIN, startWidth + ev.clientX - startX))}px`;
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  });
  const viewButtons: Partial<Record<SideView, HTMLElement>> = {
    explorer: h("button", { class: "ab-item", "data-view": "explorer", "aria-label": "Explorer", title: "Explorer", onclick: () => pickView("explorer") }, file(22)),
    guide: h("button", { class: "ab-item", "data-view": "guide", "aria-label": "Guide", title: "Guide", onclick: () => pickView("guide") }, list(22)),
  };
  if (project) {
    viewButtons.project = h("button", { class: "ab-item", "data-view": "project", "aria-label": "Project", title: "Project", onclick: () => pickView("project") }, gitPullRequest(22));
  }
  let current: SideView | null = null;
  const showView = (v: SideView | null) => {
    current = v;
    sidebar.hidden = v === null;
    explorer.el.hidden = v !== "explorer";
    guide.el.hidden = v !== "guide";
    if (project) {
      project.el.hidden = v !== "project";
      if (v === "project") void project.refresh();
    }
    for (const [name, button] of Object.entries(viewButtons)) {
      button.classList.toggle("active", name === v);
      button.setAttribute("aria-pressed", String(name === v));
    }
  };
  // Clicking the selected view again hides the side bar.
  const pickView = (v: SideView) => showView(current === v ? null : v);

  // ---- title bar ----
  const run = async (): Promise<void> => {
    if (!activity.run_command || closed) return;
    await saveAll();
    if (!closed) await panel.run(activity.run_command, { interrupt: true });
  };
  const titlebar = h(
    "header",
    { class: "titlebar" },
    backLink(activity, sectionTitle),
    h("h1", { class: "wb-title" }, activity.title),
    h("span", { class: "tb-spacer" }),
    readButton,
    activity.run_command &&
      h("button", { class: "btn btn-primary wb-run", title: `Run: ${activity.run_command} (F5)`, onclick: () => void run() }, play(14), "Run"),
    doneButton,
  );

  workbench.append(
    titlebar,
    h("nav", { class: "activitybar", "aria-label": "Views" }, Object.values(viewButtons)),
    sidebar,
    h(
      "div",
      { class: "wb-main" },
      h("div", { class: "editor-group" }, tabStrip, h("div", { class: "editor-body" }, editorHost, empty)),
      panel.el,
    ),
    pane.el,
    status.el,
  );
  root.append(workbench);
  showView("guide");
  showActive();
  panel.newTerminal();
  // Activities done away from the keyboard (a browser site, a repair at the
  // desk) have nothing to type, so the terminal starts hidden. Cmd+` shows it.
  if (!usesTerminal(activity)) panel.toggle();
  // The course text opens by itself only for a bundled page (see startUrl).
  const start = startUrl(activity, index);
  if (start) void pane.open(start);

  const onKey = (ev: KeyboardEvent) => {
    if (ev.key === "F5") {
      ev.preventDefault();
      void run();
    } else if ((ev.metaKey || ev.ctrlKey) && (ev.key === "`" || ev.code === "Backquote")) {
      ev.preventDefault();
      panel.toggle();
    }
  };
  // Capture, so Monaco and xterm do not swallow the shortcuts.
  window.addEventListener("keydown", onKey, true);

  void explorer.refresh();
  void (async () => {
    const candidates = [activity.open_file, "README.md"].filter((p): p is string => !!p).map((p) => `${folder}/${p}`);
    for (const path of candidates) if (await openFile(path, true)) break;
  })();

  setPendingSave("workbench", saveAll);
  setWorkbenchCleanup(() => {
    closed = true;
    setPendingSave("workbench", null);
    window.removeEventListener("keydown", onKey, true);
    for (const path of editor.dirtyPaths()) void api.writeFile(path, editor.getText(path)).catch(() => {});
    editor.dispose();
    panel.dispose();
    pane.dispose();
    guide.dispose();
    project?.dispose();
  });
}
