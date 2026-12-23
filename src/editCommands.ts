// Routes the Edit menu's Undo, Redo and Select All. The menu acts on those
// keys before the page sees them (src-tauri/src/menu.rs), so the page decides
// who gets the command: the focused code editor or terminal, the Lesson
// reader's text, or the native first responder, as the predefined menu items
// did before.
import { api, type EditCommand } from "./api";

export interface EditSurface {
  /** Shown in recent(). */
  name?: string;
  /** True while this surface has keyboard focus. */
  owns(): boolean;
  /** Runs the command; false lets the router carry on. */
  run(cmd: EditCommand): boolean;
}

export type EditBranch = "native-unfocused" | "surface" | "reader" | "native";

export interface EditDecision {
  cmd: EditCommand;
  branch: EditBranch;
  surface?: string;
}

export interface DispatchEnv {
  hasFocus(): boolean;
  activeElement(): Element | null;
  native(cmd: EditCommand): Promise<unknown>;
}

const COMMANDS: readonly string[] = ["undo", "redo", "selectAll"];
const LOG_SIZE = 20;
const READER = ".course-text";
const EDITABLE = "input, textarea, [contenteditable]:not([contenteditable='false'])";

const surfaces: EditSurface[] = [];
const log: EditDecision[] = [];
let lastPointer: Element | null = null;
let started = false;

const defaultEnv: DispatchEnv = {
  hasFocus: () => document.hasFocus(),
  activeElement: () => document.activeElement,
  native: (cmd) => api.editNative(cmd),
};

export function isEditCommand(value: unknown): value is EditCommand {
  return typeof value === "string" && COMMANDS.includes(value);
}

/** Adds a surface; the returned function removes it again. */
export function register(surface: EditSurface): () => void {
  surfaces.push(surface);
  return () => {
    const i = surfaces.indexOf(surface);
    if (i !== -1) surfaces.splice(i, 1);
  };
}

/** The last 20 decisions, oldest first. */
export function recent(): EditDecision[] {
  return [...log];
}

function record(decision: EditDecision): EditDecision {
  log.push(decision);
  if (log.length > LOG_SIZE) log.splice(0, log.length - LOG_SIZE);
  return decision;
}

function native(env: DispatchEnv, cmd: EditCommand): void {
  // An IPC error leaves the key doing nothing, like any unhandled shortcut.
  try {
    void Promise.resolve(env.native(cmd)).catch(() => {});
  } catch {
    // Same as a rejected call.
  }
}

/** The reader article the last pointer-down landed in, if still shown. */
function readerArticle(): Element | null {
  const article = lastPointer?.closest(READER) ?? null;
  return article?.isConnected ? article : null;
}

export function dispatch(cmd: EditCommand, env: DispatchEnv = defaultEnv): EditDecision {
  // The docs web view or another window has focus.
  if (!env.hasFocus()) {
    native(env, cmd);
    return record({ cmd, branch: "native-unfocused" });
  }
  const owner = surfaces.find((s) => s.owns());
  if (owner?.run(cmd)) return record({ cmd, branch: "surface", surface: owner.name });
  if (cmd === "selectAll") {
    const article = readerArticle();
    const active = env.activeElement();
    if (article && !active?.closest(EDITABLE)) {
      const range = document.createRange();
      range.selectNodeContents(article);
      const selection = window.getSelection();
      selection?.removeAllRanges();
      selection?.addRange(range);
      return record({ cmd, branch: "reader" });
    }
  }
  native(env, cmd);
  return record({ cmd, branch: "native" });
}

/** Listens to the Edit menu once, at app start. */
export function start(): void {
  if (started) return;
  started = true;
  document.addEventListener(
    "pointerdown",
    (ev) => {
      lastPointer = ev.target instanceof Element ? ev.target : null;
    },
    true,
  );
  void api
    .onEditCommand((cmd) => {
      if (isEditCommand(cmd)) dispatch(cmd);
    })
    .catch(() => {});
}
