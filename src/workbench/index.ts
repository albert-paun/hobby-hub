// VS Code-style workbench: title bar with Run, activity bar, a file column
// (Explorer or Project), the Lesson column (the step card and its reading),
// Monaco editor tabs, the bottom panel (Check tab and terminals) and the
// status bar.
import { api, type Activity, type Catalog, type CourseManifest, type ProgressView } from "../api";
import { canQuietSetup, courseOf, partOf, partShort, partWord } from "../courses";
import { lockLabel } from "../components/activityCard";
import { setupDialog } from "../components/setupDialog";
import { learning, loadContentIndex } from "../learning";
import { setPendingSave } from "../pendingSaves";
import { href } from "../router";
import { clear, errorText, h } from "../ui/dom";
import { arrowLeft, book, check, file, gitPullRequest, lock, play, x } from "../ui/icons";
import { apiIO, createAutosave } from "./autosave";
import { createCheckPanel } from "./checkPanel";
import { createEditorPosition, openAtStart } from "./editorPos";
import { createExplorer } from "./explorer";
import { languageFor } from "./languages";
import { createLesson, isNarrow } from "./lesson";
import { disposeWorkbench, keep, setOverlayHandler, setStepHandler, setWorkbenchCleanup, takeKept } from "./lifecycle";
import { createCodeEditor } from "./monaco";
import { createProjectView } from "./project";
import { createStatusBar } from "./statusBar";
import { createTerminalPanel } from "./terminalPanel";

export { disposeWorkbench };
/** The file column opens at these widths (not stored) and drags from 200 px to half the workbench. */
const EXPLORER_WIDTH = 240;
const PROJECT_WIDTH = 280;
const FILES_MIN = 200;
const FILES_MAX = 360;
const FILES_MAX_SHARE = 0.5;

/** Where the back link goes: a part's course page, else the activity's section. */
interface Back {
  href: string;
  label: string;
}
function backOf(activity: Activity, catalog: Catalog): Back {
  const course = courseOf(activity, catalog);
  if (course) return { href: href(course.section, course.id), label: course.title };
  return { href: href(activity.section), label: catalog.sections.find((s) => s.id === activity.section)?.title ?? activity.section };
}
const backLink = (back: Back) => h("a", { class: "wb-back", href: back.href }, arrowLeft(), back.label);

/**
 * Opens the workbench of `id`. A part that is not set up but qualifies
 * (canQuietSetup) is set up without the dialog; Rust has the last word,
 * and on any error the setup dialog opens with the reason. `quiet` is
 * false on the second pass, so a quiet setup is tried once.
 */
export async function renderWorkbench(root: HTMLElement, id: string, quiet = true): Promise<void> {
  disposeWorkbench();
  const [catalog, view, index] = await Promise.all([api.getCatalog(), api.getProgress(), loadContentIndex(), learning.load()]);
  const activity = catalog.activities.find((a) => a.id === id);
  clear(root);
  if (!activity) {
    root.append(h("div", { class: "wb-message" }, h("h1", {}, "Workbench"), h("p", {}, `No activity called "${id}".`)));
    return;
  }
  const sectionTitle = catalog.sections.find((s) => s.id === activity.section)?.title ?? activity.section;
  const back = backOf(activity, catalog);
  if (!view.unlocked.includes(id)) {
    root.append(
      h(
        "div",
        { class: "wb-message" },
        backLink(back),
        h("h1", {}, activity.title),
        h("p", { class: "lock" }, lock(), lockLabel(activity, catalog, view)),
      ),
    );
    return;
  }
  if (!(id in view.progress.setup_done)) {
    let note: string | null = null;
    if (quiet && canQuietSetup(activity, catalog, view)) {
      const message = h(
        "div",
        { class: "wb-message" },
        backLink(back),
        h("h1", {}, activity.title),
        h("p", { class: "wb-setting-up", role: "status" }, `Setting up ${partShort(activity, catalog) ?? activity.title}\u2026`),
      );
      root.append(message);
      try {
        await api.runSetup(id, () => {}, true);
        // The learner may have left while it ran.
        if (message.isConnected) await renderWorkbench(root, id, false);
        return;
      } catch (e) {
        if (!message.isConnected) return;
        note = errorText(e);
        clear(root);
      }
    }
    root.append(await setupDialog(activity, () => void renderWorkbench(root, id, false), back.label, { backHref: back.href, note }));
    return;
  }
  openWorkbench(root, activity, view, sectionTitle, index, catalog);
}

type FileView = "explorer" | "project";
/** True when the activity has a Run command or a step command. */
export function usesTerminal(activity: Activity): boolean {
  return !!activity.run_command || activity.steps.some((s) => !!s.command);
}

function openWorkbench(root: HTMLElement, activity: Activity, view: ProgressView, sectionTitle: string, index: CourseManifest[], catalog: Catalog): void {
  const folder = `activities/${activity.folder ?? activity.id}`;
  const back = backOf(activity, catalog);
  const part = partOf(activity, catalog);
  const folderPath = view.progress.setup_done[activity.id];
  let closed = false;

  const workbench = h("div", { class: "workbench" });
  const status = createStatusBar(folderPath, () => panel.toggle(), (path) => api.displayPath(path));
  learning.setMessageHandler((text) => status.setMessage(text, true));
  // Terminals start in the part's project folder (minigrep/), falling back to the activity folder.
  const cwd = activity.project_dir ? `${folder}/${activity.project_dir}` : folder;
  const panel = createTerminalPanel(
    cwd,
    workbench,
    (visible) => status.setTerminalVisible(visible),
    {
      folderAbs: folderPath,
      open: (path, line, col) => void openFileAt(path, line, col),
    },
    activity.project_dir ? folder : undefined,
  );

  // ---- editor area ----
  const tabStrip = h("div", { class: "editor-tabs", role: "tablist", "aria-label": "Open files" });
  const editorHost = h("div", { class: "editor-host", hidden: true });
  const empty = h("p", { class: "editor-empty" }, "Open a file from the Explorer");
  const conflictHost = h("div", { class: "conflict-host", hidden: true });
  const tabs = new Map<string, HTMLElement>();

  const editor = createCodeEditor(editorHost, {
    onDirtyChange: (path, dirty) => {
      const tab = tabs.get(path);
      tab?.classList.toggle("dirty", dirty);
      const dot = tab?.querySelector<HTMLElement>(".tab-dirty");
      if (dot) dot.hidden = !dirty;
      autosave.refresh();
    },
    onChange: (path) => autosave.changed(path),
    onCursor: (line, col) => {
      status.setCursor(line, col);
      editorPos.onCursor(line, col);
    },
    onSave: () => {
      const path = editor.activePath();
      if (path) void autosave.save(path);
    },
    onBlur: () => autosave.saveDirty(),
  });
  // The file and cursor to come back to, saved only when the learner moves.
  const editorPos = createEditorPosition({ activityId: activity.id, folder, learning, activePath: () => editor.activePath() });
  // The only writer of open documents.
  const autosave = createAutosave(editor, apiIO, {
    setSaveState: (s) => status.setSaveState(s),
    setMessage: (text, isError) => status.setMessage(text, isError),
    conflictHost,
    open: (path) => void openFile(path),
    close: (path) => dropTab(path),
  });

  /**
   * Run, F5, Check and step commands start only on saved files. Resolves to
   * the blocked notice, or null when the action may start.
   */
  const flushFor = async (action: string): Promise<string | null> => {
    const result = await autosave.flushAll();
    const blocked = autosave.blockedText(result, action);
    // A conflict's buttons are on its bar, above its editor.
    if (blocked && !closed && result.failed.length === 0 && result.conflicted.length === 1) void openFile(result.conflicted[0]);
    return blocked;
  };
  /** Runs `start` once every file is saved; otherwise shows why it did not. */
  const whenSaved = async (start: () => Promise<void>): Promise<void> => {
    const blocked = await flushFor("Run");
    if (closed) return;
    if (blocked) {
      panel.showNotice(blocked, [
        { label: "Retry", onClick: () => void whenSaved(start) },
        { label: "Close", onClick: () => panel.clearNotice() },
      ]);
      return;
    }
    panel.clearNotice();
    await start();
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
    autosave.activate(path);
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

  /**
   * Open a file in a tab. `quiet` hides the error when the file is missing;
   * `auto` (the workbench opening a file by itself) saves no editor position.
   */
  const openFile = async (path: string, quiet = false, auto = false): Promise<boolean> => {
    const load = (fn: () => void) => (auto ? editorPos.quietly(fn) : fn());
    // Documents kept from the last visit open first, with their edits.
    await restored;
    if (closed) return false;
    if (!tabs.has(path)) {
      let text: string;
      try {
        text = await api.readFile(path);
        await autosave.track(path, text);
      } catch (e) {
        if (!quiet && !closed) status.setMessage(errorText(e), true);
        return false;
      }
      if (closed) return false;
      if (!tabs.has(path)) {
        load(() => editor.openDocument(path, text));
        addTab(path);
      }
    }
    load(() => editor.openDocument(path, ""));
    showActive();
    return true;
  };

  const openFileAt = async (path: string, line: number, col: number): Promise<void> => {
    if ((await openFile(path)) && !closed) editor.reveal(line, col);
  };
  const closeTab = async (path: string): Promise<void> => {
    if (editor.isDirty(path)) await autosave.save(path);
    // A file that did not save stays open; the save slot or its bar says why.
    if (closed || editor.isDirty(path)) return;
    dropTab(path);
  };
  /** Close a tab without saving. */
  const dropTab = (path: string): void => {
    if (!tabs.has(path)) return;
    const order = [...tabs.keys()];
    const wasActive = editor.activePath() === path;
    editor.closeDocument(path);
    tabs.get(path)?.remove();
    tabs.delete(path);
    autosave.forget(path);
    const rest = order.filter((p) => p !== path);
    if (wasActive && rest.length > 0) {
      void openFile(rest[Math.min(order.indexOf(path), rest.length - 1)]);
    } else {
      showActive();
    }
  };

  // Edits kept when this activity's workbench last closed come back as
  // unsaved documents, after their background writes finished.
  const restored = (async () => {
    const entries = await autosave.restorable(await takeKept(activity.id));
    if (closed) {
      if (entries.size > 0) keep(activity.id, entries, apiIO);
      return;
    }
    for (const [path, entry] of entries) {
      if (tabs.has(path)) continue;
      editorPos.quietly(() => editor.openDocument(path, entry.text));
      addTab(path);
      autosave.adopt(path, entry);
    }
    if (entries.size > 0) showActive();
  })();

  // ---- file column ----
  const explorer = createExplorer(folder, activity.folder ?? activity.id, (path) => void openFile(path));
  // The contribution course's pretend GitHub, only for its activities.
  const project = activity.project_panel
    ? createProjectView({
        openFile: (path) => void openFile(`${folder}/${path}`),
        onError: (message) => status.setMessage(message, true),
      })
    : null;
  const filesHandle = h("div", { class: "sidebar-resize", role: "separator", "aria-orientation": "vertical", "aria-label": "Resize file column" });
  const files = h("aside", { class: "wb-files", hidden: true }, h("div", { class: "sb-scroll" }, explorer.el, project?.el), filesHandle);
  const fileWidth = () => (files.hidden ? 0 : parseFloat(files.style.width) || 0);
  // Drag the right edge to resize: 200px up to half the workbench.
  filesHandle.addEventListener("pointerdown", (down: PointerEvent) => {
    down.preventDefault();
    const startX = down.clientX;
    const startWidth = files.getBoundingClientRect().width || fileWidth();
    const move = (ev: PointerEvent) => {
      const max = Math.max(FILES_MAX, workbench.clientWidth * FILES_MAX_SHARE);
      files.style.width = `${Math.min(max, Math.max(FILES_MIN, startWidth + ev.clientX - startX))}px`;
      layout();
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  });

  // ---- Mark done ----
  let done = view.progress.completed.includes(activity.id);
  const doneButton = h("button", { class: "btn btn-quiet done-toggle" });
  const drawDone = () => {
    doneButton.classList.toggle("is-done", done);
    doneButton.setAttribute("aria-pressed", String(done));
    doneButton.replaceChildren(...(done ? [check(), "Done"] : ["Mark done"]));
  };
  drawDone();
  // The title bar and the step card's Mark done are this one action.
  // The last progress seen here, for the completion card's unlock diff.
  let lastView = view;
  const setDone = async (next: boolean): Promise<void> => {
    try {
      const before = lastView;
      const after = await api.setActivityDone(activity.id, next);
      lastView = after;
      const finished = next && !done;
      done = next;
      drawDone();
      if (finished) lesson.showCompletion({ before, after, catalog, sectionTitle });
      lesson.refresh();
    } catch (e) {
      status.setMessage(errorText(e), true);
    }
  };
  doneButton.addEventListener("click", () => void setDone(!done));

  // ---- Lesson ----
  const lesson = createLesson({
    activity,
    index,
    // Step commands run on saved files too.
    run: (command, newTerminal, enter) => void whenSaved(() => panel.run(command, { newTerminal, enter })),
    flush: () => flushFor("the check"),
    showCheck: () => {
      panel.selectFixed();
      panel.show();
    },
    isDone: () => done,
    markDone: () => setDone(true),
    setMessage: (text, isError) => status.setMessage(text, isError),
    workbenchWidth: () => workbench.clientWidth,
    fileWidth,
    catalog,
    view: () => lastView,
  });
  setOverlayHandler((open) => lesson.setOverlay(open));
  setStepHandler((id, step) => {
    if (id !== activity.id || closed) return false;
    lesson.go(step);
    return true;
  });
  // Claude is asked about only when a step has a check to give feedback on.
  const checkPanel = lesson.hasChecks
    ? createCheckPanel({
        activity,
        runner: lesson.runner,
        current: lesson.current,
        onNext: lesson.next,
        claudeInstalled: api.claudeStatus().then((s) => s.installed, () => false),
      })
    : null;
  if (checkPanel) {
    panel.addFixedTab("Check", checkPanel.el);
    lesson.onStepChange(() => checkPanel.render());
  }

  // ---- activity bar ----
  const viewButton = (name: string, label: string, icon: SVGSVGElement, onclick: () => void) =>
    h("button", { class: "ab-item", "data-view": name, "aria-label": label, title: label, onclick }, icon);
  const viewButtons: Record<string, HTMLElement> = {
    lesson: viewButton("lesson", "Lesson", book(22), () => pickLesson()),
    explorer: viewButton("explorer", "Explorer", file(22), () => pickFile("explorer")),
  };
  if (project) viewButtons.project = viewButton("project", "Project", gitPullRequest(22), () => pickFile("project"));
  let fileView: FileView | null = null;
  /** The learner's choice for the Lesson; a narrow workbench may still hide it while the file column is open. */
  let lessonWanted = true;
  /** Shows the columns as chosen: below 48 + E + 720 px the file column replaces the Lesson. */
  const layout = () => {
    files.hidden = fileView === null;
    explorer.el.hidden = fileView !== "explorer";
    if (project) project.el.hidden = fileView !== "project";
    const showLesson = lessonWanted && !(fileView !== null && isNarrow(workbench.clientWidth, fileWidth()));
    lesson.setVisible(showLesson);
    lesson.relayout();
    const on: Record<string, boolean> = { lesson: showLesson, explorer: fileView === "explorer", project: fileView === "project" };
    for (const [name, button] of Object.entries(viewButtons)) {
      button.classList.toggle("active", on[name]);
      button.setAttribute("aria-pressed", String(on[name]));
    }
  };
  // Clicking the selected Explorer or Project again closes the file column.
  const pickFile = (v: FileView) => {
    if (fileView === v) fileView = null;
    else {
      fileView = v;
      files.style.width = `${v === "project" ? PROJECT_WIDTH : EXPLORER_WIDTH}px`;
      if (v === "project") void project?.refresh();
    }
    layout();
  };
  const pickLesson = () => {
    if (lesson.isVisible()) lessonWanted = false;
    else {
      lessonWanted = true;
      // On a narrow workbench the Lesson comes back in place of the file column.
      if (fileView !== null && isNarrow(workbench.clientWidth, fileWidth())) fileView = null;
    }
    layout();
  };
  const resizeObserver = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => layout());
  window.addEventListener("resize", layout);

  // ---- title bar ----
  const run = async (): Promise<void> => {
    const command = activity.run_command;
    if (!command || closed) return;
    await whenSaved(() => panel.run(command, { interrupt: true }));
  };
  const titlebar = h(
    "header",
    { class: "titlebar" },
    backLink(back),
    h(
      "div",
      { class: "wb-title-group" },
      h("h1", { class: "wb-title", title: activity.title }, activity.title),
      // "Chapter 4 of 21"; Nand2Tetris project 6 reads "Project 6 of 12".
      part ? h("span", { class: "wb-part muted" }, `${partWord(part.course.part_name, part.n)} of ${part.total}`) : null,
    ),
    h("span", { class: "tb-spacer" }),
    activity.run_command &&
      h("button", { class: "btn btn-primary wb-run", title: `Run: ${activity.run_command} (F5)`, onclick: () => void run() }, play(14), "Run"),
    doneButton,
  );

  workbench.append(
    titlebar,
    h("nav", { class: "activitybar", "aria-label": "Views" }, Object.values(viewButtons)),
    files,
    lesson.el,
    h(
      "div",
      { class: "wb-main" },
      h("div", { class: "editor-group" }, tabStrip, conflictHost, h("div", { class: "editor-body" }, editorHost, empty)),
      panel.el,
    ),
    status.el,
  );
  root.append(workbench);
  layout();
  resizeObserver?.observe(workbench);
  lesson.start();
  showActive();
  panel.newTerminal();
  // Activities done away from the keyboard (a browser site, a repair at the
  // desk) have nothing to type, so the terminal starts hidden. Cmd+` shows it.
  if (!usesTerminal(activity)) panel.toggle();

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
    await restored;
    // The file and line the learner left, else the activity's own file.
    await openAtStart({
      folder,
      stored: learning.activity(activity.id)?.editor,
      fallback: [activity.open_file, "README.md"].filter((p): p is string => !!p),
      open: (path) => openFile(path, true, true),
      text: (path) => editor.getText(path),
      reveal: (line, col) => {
        if (!closed) editorPos.quietly(() => editor.reveal(line, col));
      },
    });
  })();

  setPendingSave("workbench", async () => {
    const { failed, conflicted } = await autosave.flushAll();
    return [...failed, ...conflicted.map((path) => ({ path, reason: autosave.conflictReason(path) }))];
  });
  setWorkbenchCleanup(() => {
    closed = true;
    editorPos.dispose();
    setOverlayHandler(null);
    setStepHandler(null);
    setPendingSave("workbench", null);
    learning.setMessageHandler(null);
    window.removeEventListener("keydown", onKey, true);
    window.removeEventListener("resize", layout);
    resizeObserver?.disconnect();
    // Unsaved documents go to the kept map and are written in the background.
    autosave.disposeAndFlush(activity.id);
    editor.dispose();
    panel.dispose();
    lesson.dispose();
    checkPanel?.dispose();
    project?.dispose();
  });
}
