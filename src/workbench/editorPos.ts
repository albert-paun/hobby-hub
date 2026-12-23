// Where the editor was, per activity: the file (relative to the activity
// folder) and the cursor, saved a second after the learner moves it and
// restored when the workbench opens again. Only real moves are saved:
// opening or restoring a file never writes, so just looking at an activity
// does not make it the newest one (Tonight picks the newest).
import type { ActivityPatch, ActivityState, EditorAt } from "../api";
export const EDITOR_DEBOUNCE_MS = 1000;
export interface EditorPosDeps {
  activityId: string;
  /** The activity folder as workspace paths start: "activities/rust-book". */
  folder: string;
  learning: { activity(id: string): ActivityState | undefined; setActivity(id: string, patch: ActivityPatch): void };
  activePath(): string | null;
  delayMs?: number;
}
export interface EditorPos {
  /** The editor's cursor report. */
  onCursor(line: number, col: number): void;
  /** Runs `fn` with cursor reports ignored: the workbench opening a file by itself. */
  quietly<T>(fn: () => T): T;
  /** Sends a pending position now. */
  flush(): void;
  dispose(): void;
}
/** `path` relative to `folder`, or null when it is outside it. */
export function relativeTo(folder: string, path: string): string | null {
  const prefix = `${folder}/`;
  if (!path.startsWith(prefix)) return null;
  const rel = path.slice(prefix.length);
  return rel && !rel.split("/").includes("..") ? rel : null;
}
const same = (a: EditorAt | null | undefined, b: EditorAt) => !!a && a.path === b.path && a.line === b.line && a.col === b.col;
export function createEditorPosition(d: EditorPosDeps): EditorPos {
  let quiet = 0;
  let pending: { path: string; line: number; col: number } | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const send = () => {
    if (timer) clearTimeout(timer);
    timer = null;
    const p = pending;
    pending = null;
    if (!p) return;
    const rel = relativeTo(d.folder, p.path);
    if (!rel) return;
    const editor: EditorAt = { path: rel, line: p.line, col: p.col };
    if (same(d.learning.activity(d.activityId)?.editor, editor)) return;
    d.learning.setActivity(d.activityId, { editor });
  };
  return {
    onCursor(line, col) {
      if (quiet > 0) return;
      const path = d.activePath();
      if (!path) return;
      pending = { path, line, col };
      if (timer) clearTimeout(timer);
      timer = setTimeout(send, d.delayMs ?? EDITOR_DEBOUNCE_MS);
    },
    quietly(fn) {
      quiet += 1;
      try {
        return fn();
      } finally {
        quiet -= 1;
      }
    },
    flush: send,
    dispose: send,
  };
}
/** `line` and `col` moved inside `text`: lines from 1 to the last, columns from 1 to the line's end. */
export function clampPos(text: string, line: number, col: number): { line: number; col: number } {
  const lines = text.split("\n");
  const l = Math.min(Math.max(1, Math.floor(line) || 1), lines.length);
  const length = lines[l - 1].replace(/\r$/, "").length;
  return { line: l, col: Math.min(Math.max(1, Math.floor(col) || 1), length + 1) };
}
export interface StartOpen {
  folder: string;
  stored: EditorAt | null | undefined;
  /** Files relative to the folder, tried in order when the stored one is missing. */
  fallback: string[];
  /** Opens a workspace path without showing an error; true when it opened. */
  open(path: string): Promise<boolean>;
  text(path: string): string;
  reveal(line: number, col: number): void;
}
/**
 * Opens the stored file at its line and column (clamped to the document),
 * else the first fallback that exists. Resolves to the opened path or null.
 */
export async function openAtStart(o: StartOpen): Promise<string | null> {
  if (o.stored?.path) {
    const path = `${o.folder}/${o.stored.path}`;
    if (await o.open(path)) {
      const at = clampPos(o.text(path), o.stored.line, o.stored.col);
      o.reveal(at.line, at.col);
      return path;
    }
  }
  for (const rel of o.fallback) {
    const path = `${o.folder}/${rel}`;
    if (await o.open(path)) return path;
  }
  return null;
}
