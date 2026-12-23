// VS Code-style autosave: the only writer of open documents. Each write
// carries `base`, the hash of the text last read from or written to disk, so
// Rust refuses to overwrite a file changed on disk; the learner then chooses
// a version in the conflict bar. Run, Check and step commands call
// `flushAll()` and start only when nothing failed or is in conflict.
import { api } from "../api";
import { errorText, h } from "../ui/dom";
import { keep, type Conflict, type KeptEntry } from "./lifecycle";
import type { CodeEditor } from "./monaco";

/** VS Code's `files.autoSaveDelay` default. */
export const SAVE_DELAY_MS = 1000;
/** A failed write retries after these delays, then on the next edit or flush. */
export const RETRY_MS = [2000, 5000, 10000];
/** The active clean document is compared with the disk this often. */
export const POLL_MS = 2000;

export interface AutosaveIO {
  read(path: string): Promise<string>;
  /** Without `base` the write is unguarded (Keep mine, Save it again). */
  write(path: string, text: string, base?: string): Promise<void>;
  /** Lowercase hex SHA-256 of the text's UTF-8 bytes, as Rust computes it. */
  hash(text: string): Promise<string>;
}

export type SaveState =
  | { kind: "none" }
  | { kind: "clean" }
  | { kind: "saving" }
  | { kind: "error"; text: string; onClick(): void };

export interface SaveUi {
  setSaveState(s: SaveState): void;
  setMessage(text: string, isError?: boolean): void;
  /** Where the conflict bar of the active document goes, above the editor. */
  conflictHost: HTMLElement;
  /** Show a document (the save slot's error click). */
  open(path: string): void;
  /** Close a document's tab without saving (the deleted-file bar's Close). */
  close(path: string): void;
}

export interface FlushResult {
  failed: { path: string; reason: string }[];
  conflicted: string[];
}

export interface Autosave {
  /** A document was read from disk and is about to open. */
  track(path: string, diskText: string): Promise<void>;
  /** Drops kept entries whose text is already on disk; returns the rest. */
  restorable(entries: Map<string, KeptEntry>): Promise<Map<string, KeptEntry>>;
  /** A kept document was opened with its kept text: it is dirty again. */
  adopt(path: string, entry: KeptEntry): void;
  /** The tab closed; nothing more is saved for it. */
  forget(path: string): void;
  changed(path: string): void;
  /** The active tab switched: the previous one saves at once. */
  activate(path: string | null): void;
  /** Editor or window blur: every dirty document saves at once. */
  saveDirty(): void;
  /** Save one document now (Cmd+S, closing a tab). */
  save(path: string): Promise<void>;
  flushAll(): Promise<FlushResult>;
  conflictReason(path: string): string;
  /** The blocked notice for an action, or null when nothing blocks it. */
  blockedText(result: FlushResult, action: string): string | null;
  /** Repaint the save slot and conflict bar. */
  refresh(): void;
  /** Hands every unsaved document to the kept map, without waiting. */
  disposeAndFlush(activityId: string): void;
}

/** Lowercase hex SHA-256 of the UTF-8 bytes. */
export async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** The app's IO: workspace files through Tauri. */
export const apiIO: AutosaveIO = {
  read: (path) => api.readFile(path),
  write: (path, text, base) => api.writeFile(path, text, base === undefined ? {} : { base }),
  hash: sha256Hex,
};

export const conflictFor = (reason: string): Conflict =>
  reason === "changed on disk" ? "changed" : reason === "deleted on disk" ? "deleted" : null;
export const conflictText = (c: Exclude<Conflict, null>): string => (c === "changed" ? "changed on disk" : "deleted on disk");
const fileName = (path: string) => path.split("/").pop() ?? path;
const isMissing = (reason: string) => /No such file or directory|os error 2\b/.test(reason);
/**
 * A save error as the learner reads it: common IO errors in plain words,
 * others without the path Rust puts in front and the "(os error N)" tail.
 */
export function plainReason(path: string, raw: string): string {
  if (/Permission denied|Read-only file system|os error (13|30)\b/.test(raw)) return "the file is read-only";
  if (/No space left on device|os error 28\b/.test(raw)) return "the disk is full";
  if (isMissing(raw)) return "the folder is missing";
  const text = raw.startsWith(`${path}: `) ? raw.slice(path.length + 2) : raw;
  return text.replace(/\s*\(os error \d+\)$/, "");
}

/**
 * The one edit that turns `mine` into the disk text (BOM removed): the
 * common prefix and suffix are kept, `mine[start, end)` becomes `text`.
 * Never splits a CRLF or a surrogate pair.
 */
export function diskEdit(mine: string, diskText: string): { start: number; end: number; text: string } {
  const disk = diskText.startsWith("\uFEFF") ? diskText.slice(1) : diskText;
  const max = Math.min(mine.length, disk.length);
  let start = 0;
  while (start < max && mine.charCodeAt(start) === disk.charCodeAt(start)) start++;
  let tail = 0;
  while (tail < max - start && mine.charCodeAt(mine.length - 1 - tail) === disk.charCodeAt(disk.length - 1 - tail)) tail++;
  const splits = (s: string, i: number) => {
    if (i <= 0 || i >= s.length) return false;
    const a = s.charCodeAt(i - 1);
    const b = s.charCodeAt(i);
    return (a === 13 && b === 10) || (a >= 0xd800 && a <= 0xdbff && b >= 0xdc00 && b <= 0xdfff);
  };
  while (start > 0 && (splits(mine, start) || splits(disk, start))) start--;
  while (tail > 0 && (splits(mine, mine.length - tail) || splits(disk, disk.length - tail))) tail--;
  return { start, end: mine.length - tail, text: disk.slice(start, disk.length - tail) };
}

interface Doc {
  path: string;
  diskHash: string;
  timer: ReturnType<typeof setTimeout> | null;
  /** The write being sent now, and its text. */
  inFlight: Promise<void> | null;
  inFlightText: string | null;
  /** The save loop for this document while it runs. */
  running: Promise<void> | null;
  queued: boolean;
  conflict: Conflict;
  error: string | null;
  retry: number;
  /** Missing on disk while clean: polling stopped. */
  gone: boolean;
}

export function createAutosave(editor: CodeEditor, io: AutosaveIO, ui: SaveUi): Autosave {
  const docs = new Map<string, Doc>();
  let closed = false;
  let lastActive: string | null = null;
  let polling = false;

  const clearTimer = (doc: Doc) => {
    if (doc.timer !== null) clearTimeout(doc.timer);
    doc.timer = null;
  };

  const writeOnce = async (doc: Doc, guarded: boolean): Promise<void> => {
    const text = editor.getText(doc.path, { preserveBOM: true });
    const version = editor.versionId(doc.path);
    const write = io.write(doc.path, text, guarded ? doc.diskHash : undefined);
    const hashed = io.hash(text);
    doc.inFlight = write;
    doc.inFlightText = text;
    refresh();
    try {
      await write;
      const hash = await hashed;
      // After the workbench closed, the kept map owns what follows this write.
      if (closed) return;
      doc.diskHash = hash;
      doc.error = null;
      doc.retry = 0;
      doc.conflict = null;
      doc.gone = false;
      if (docs.get(doc.path) === doc && editor.versionId(doc.path) === version) editor.markSaved(doc.path);
    } catch (e) {
      if (closed) return;
      const reason = errorText(e);
      const conflict = guarded ? conflictFor(reason) : null;
      if (conflict) {
        doc.conflict = conflict;
      } else {
        doc.error = reason;
        if (doc.retry < RETRY_MS.length) {
          clearTimer(doc);
          doc.timer = setTimeout(() => void save(doc), RETRY_MS[doc.retry]);
          doc.retry += 1;
        }
      }
    } finally {
      if (doc.inFlight === write) {
        doc.inFlight = null;
        doc.inFlightText = null;
      }
      if (!closed) refresh();
    }
  };

  /** Resolves once this document is settled: saved, failed or in conflict. */
  const save = (doc: Doc): Promise<void> => {
    clearTimer(doc);
    if (closed) return Promise.resolve();
    if (doc.running) {
      doc.queued = true;
      return doc.running;
    }
    if (doc.conflict || !editor.isDirty(doc.path)) return Promise.resolve();
    const loop = (async () => {
      do {
        doc.queued = false;
        if (closed || doc.conflict || docs.get(doc.path) !== doc || !editor.isDirty(doc.path)) break;
        await writeOnce(doc, true);
        if (doc.error && !doc.queued) break;
      } while (doc.queued);
    })().finally(() => {
      doc.running = null;
    });
    doc.running = loop;
    return loop;
  };

  /** Keep mine and Save it again: write without `base`. */
  const overwrite = async (doc: Doc) => {
    clearTimer(doc);
    if (doc.running) await doc.running;
    if (closed) return;
    doc.running = writeOnce(doc, false).finally(() => (doc.running = null));
    await doc.running;
  };

  const loadDisk = async (doc: Doc) => {
    let text: string;
    try {
      text = await io.read(doc.path);
    } catch (e) {
      if (closed) return;
      if (isMissing(errorText(e))) doc.conflict = "deleted";
      else ui.setMessage(`Couldn't load ${fileName(doc.path)}: ${errorText(e)}`, true);
      refresh();
      return;
    }
    const hash = await io.hash(text);
    if (closed || docs.get(doc.path) !== doc) return;
    clearTimer(doc);
    editor.applyDiskText(doc.path, text);
    Object.assign(doc, { diskHash: hash, conflict: null, error: null, retry: 0, gone: false });
    refresh();
  };

  const conflictBar = (doc: Doc) => {
    const name = fileName(doc.path);
    const button = (label: string, cls: string, onClick: () => void) =>
      h("button", { class: `btn btn-quiet ${cls}`, onclick: onClick }, label);
    return doc.conflict === "changed"
      ? h(
          "div",
          { class: "conflict-bar", role: "alert" },
          h("span", { class: "conflict-text" }, `${name} changed on disk.`),
          button("Load the disk version", "conflict-load", () => void loadDisk(doc)),
          button("Keep mine", "conflict-keep", () => void overwrite(doc)),
        )
      : h(
          "div",
          { class: "conflict-bar", role: "alert" },
          h("span", { class: "conflict-text" }, `${name} was deleted or moved on disk.`),
          button("Save it again", "conflict-save", () => void overwrite(doc)),
          button("Close", "conflict-close", () => ui.close(doc.path)),
        );
  };

  function refresh(): void {
    if (closed) return;
    const path = editor.activePath();
    const doc = path === null ? undefined : docs.get(path);
    ui.conflictHost.replaceChildren(...(doc?.conflict ? [conflictBar(doc)] : []));
    ui.conflictHost.hidden = !doc?.conflict;
    const failed = [...docs.values()].filter((d) => d.error !== null && !d.conflict);
    if (failed.length > 0) {
      const first = failed[0];
      const retry = () => {
        if (editor.activePath() !== first.path) ui.open(first.path);
        void save(first);
      };
      ui.setSaveState({
        kind: "error",
        text: failed.length === 1 ? `Couldn't save ${fileName(first.path)}: ${plainReason(first.path, first.error!)}` : `Couldn't save ${failed.length} files`,
        onClick: retry,
      });
      return;
    }
    if (path === null) return ui.setSaveState({ kind: "none" });
    if (doc?.conflict) return ui.setSaveState({ kind: "none" });
    ui.setSaveState(editor.isDirty(path) || doc?.inFlight ? { kind: "saving" } : { kind: "clean" });
  }

  const saveAllDirty = () => {
    for (const doc of docs.values()) if (editor.isDirty(doc.path) && !doc.conflict) void save(doc);
  };

  /** Disk to editor for the active clean document (git checkout in the terminal). */
  const poll = async () => {
    if (closed || polling || document.visibilityState === "hidden") return;
    const path = editor.activePath();
    const doc = path === null ? undefined : docs.get(path);
    if (!doc || doc.gone || doc.conflict || doc.running || doc.inFlight || editor.isDirty(doc.path)) return;
    const version = editor.versionId(doc.path);
    polling = true;
    try {
      let text: string;
      try {
        text = await io.read(doc.path);
      } catch (e) {
        if (!closed && docs.get(doc.path) === doc && isMissing(errorText(e)) && !editor.isDirty(doc.path)) {
          doc.gone = true;
          ui.setMessage(`${fileName(doc.path)} no longer exists on disk`);
        }
        return;
      }
      const hash = await io.hash(text);
      if (hash === doc.diskHash) return;
      if (closed || docs.get(doc.path) !== doc) return;
      if (editor.versionId(doc.path) !== version || editor.isDirty(doc.path) || doc.running || doc.inFlight || doc.conflict) return;
      editor.applyDiskText(doc.path, text);
      doc.diskHash = hash;
      refresh();
    } finally {
      polling = false;
    }
  };
  const pollTimer = setInterval(() => void poll(), POLL_MS);
  const onWindowBlur = () => saveAllDirty();
  window.addEventListener("blur", onWindowBlur);

  const newDoc = (path: string, diskHash: string): Doc => ({
    path,
    diskHash,
    timer: null,
    inFlight: null,
    inFlightText: null,
    running: null,
    queued: false,
    conflict: null,
    error: null,
    retry: 0,
    gone: false,
  });

  const conflictReason = (path: string) => {
    const c = docs.get(path)?.conflict;
    return c ? conflictText(c) : "";
  };

  return {
    track: async (path, diskText) => {
      const hash = await io.hash(diskText);
      if (!docs.has(path)) docs.set(path, newDoc(path, hash));
    },
    restorable: async (entries) => {
      const out = new Map<string, KeptEntry>();
      for (const [path, entry] of entries) {
        try {
          const [disk, mine] = await Promise.all([io.read(path).then(io.hash), io.hash(entry.text)]);
          // Already on disk (a write landed after the snapshot): clean.
          if (disk === mine) continue;
        } catch {
          // Missing or unreadable: keep it; the next save reports it.
        }
        out.set(path, entry);
      }
      return out;
    },
    adopt: (path, entry) => {
      const doc = newDoc(path, entry.diskHash);
      doc.conflict = entry.conflict;
      doc.error = entry.error;
      docs.set(path, doc);
      editor.markUnsaved(path);
      if (!doc.conflict) doc.timer = setTimeout(() => void save(doc), SAVE_DELAY_MS);
      refresh();
    },
    forget: (path) => {
      const doc = docs.get(path);
      if (doc) clearTimer(doc);
      docs.delete(path);
      if (lastActive === path) lastActive = null;
      refresh();
    },
    changed: (path) => {
      const doc = docs.get(path);
      if (!doc || closed) return;
      clearTimer(doc);
      if (!doc.conflict) doc.timer = setTimeout(() => void save(doc), SAVE_DELAY_MS);
      refresh();
    },
    activate: (path) => {
      const prev = lastActive === null ? undefined : docs.get(lastActive);
      lastActive = path;
      if (prev && prev.path !== path && editor.isDirty(prev.path)) void save(prev);
      refresh();
    },
    saveDirty: saveAllDirty,
    save: (path) => {
      const doc = docs.get(path);
      return doc ? save(doc) : Promise.resolve();
    },
    flushAll: async () => {
      await Promise.all([...docs.values()].map((doc) => (doc.conflict ? Promise.resolve() : save(doc))));
      const all = [...docs.values()];
      return {
        failed: all.filter((d) => !d.conflict && d.error !== null && editor.isDirty(d.path)).map((d) => ({ path: d.path, reason: plainReason(d.path, d.error!) })),
        conflicted: all.filter((d) => d.conflict).map((d) => d.path),
      };
    },
    conflictReason,
    blockedText: (result, action) => {
      const count = result.failed.length + result.conflicted.length;
      if (count === 0) return null;
      if (count > 1) return `${count} files aren't saved, so ${action} didn't start.`;
      const [failed] = result.failed;
      if (failed) return `${fileName(failed.path)} isn't saved (${failed.reason}), so ${action} didn't start.`;
      const path = result.conflicted[0];
      return docs.get(path)?.conflict === "deleted"
        ? `${fileName(path)} was deleted or moved on disk. Save it again or close it first.`
        : `${fileName(path)} changed on disk. Choose a version first.`;
    },
    refresh,
    disposeAndFlush: (activityId) => {
      if (closed) return;
      // Snapshot first, while the editor still exists.
      const entries = new Map<string, KeptEntry>();
      for (const doc of docs.values()) {
        clearTimer(doc);
        if (!editor.isDirty(doc.path) && !doc.inFlight && !doc.conflict) continue;
        entries.set(doc.path, {
          text: editor.getText(doc.path, { preserveBOM: true }),
          diskHash: doc.diskHash,
          conflict: doc.conflict,
          error: doc.error,
          inFlight: doc.inFlight,
          inFlightText: doc.inFlightText,
        });
      }
      closed = true;
      clearInterval(pollTimer);
      window.removeEventListener("blur", onWindowBlur);
      ui.conflictHost.replaceChildren();
      if (entries.size > 0) keep(activityId, entries, io);
    },
  };
}
