// Only one workbench is open at a time; leaving it runs its cleanup. Kept
// apart from the workbench code so the shell can dispose it without loading
// the editor chunk.
import { setPendingSave, type SaveFailure } from "../pendingSaves";
import { errorText } from "../ui/dom";

let cleanup: (() => void) | null = null;

export function setWorkbenchCleanup(fn: (() => void) | null): void {
  cleanup = fn;
}

// The open workbench's Lesson, for the pause sheet in the shell: hiding the
// docs web view while the sheet shows (the native view draws over the
// page), and opening a step there.
let overlay: ((open: boolean) => void) | null = null;
let stepHandler: ((activity: string, step: number) => boolean) | null = null;
export function setOverlayHandler(fn: ((open: boolean) => void) | null): void {
  overlay = fn;
}
/** Something covers the workbench (true) or no longer does (false). */
export function setWorkbenchOverlay(open: boolean): void {
  overlay?.(open);
}
export function setStepHandler(fn: ((activity: string, step: number) => boolean) | null): void {
  stepHandler = fn;
}
/** Shows `step` when `activity`'s workbench is the one open; false otherwise. */
export function workbenchGo(activity: string, step: number): boolean {
  return stepHandler?.(activity, step) ?? false;
}
/** Kill the terminal and free the editor. Called on every route change. */
export function disposeWorkbench(): void {
  const run = cleanup;
  cleanup = null;
  run?.();
}

// ---- Kept documents ----
// Routes change on hashchange, so leaving the workbench cannot wait for its
// saves. Documents that were dirty, writing, failed or in conflict are kept
// here, written in the background with `base`, and handed back to autosave
// when the activity opens again in this session. Memory only.

export type Conflict = null | "changed" | "deleted";

export interface KeptEntry {
  text: string;
  diskHash: string;
  conflict: Conflict;
  error: string | null;
  /** Autosave's write that was in flight at the snapshot, and its text. */
  inFlight?: Promise<void> | null;
  inFlightText?: string | null;
  /** The kept write while it runs. */
  write?: Promise<void>;
}

export interface KeptIO {
  write(path: string, text: string, base?: string): Promise<void>;
  hash(text: string): Promise<string>;
}

const kept = new Map<string, { entries: Map<string, KeptEntry>; io: KeptIO }>();

const conflictOf = (reason: string): Conflict =>
  reason === "changed on disk" ? "changed" : reason === "deleted on disk" ? "deleted" : null;

/**
 * One write with `base` for a kept entry. It runs after autosave's in-flight
 * write for the same path, never beside it: when that write landed, its text
 * is the disk's now, so the base moves to it, and an entry with the same text
 * is done without writing.
 */
function writeKept(entries: Map<string, KeptEntry>, path: string, entry: KeptEntry, io: KeptIO): Promise<void> {
  const before = entry.inFlight ? entry.inFlight.then(() => true, () => false) : Promise.resolve(false);
  const landedText = entry.inFlightText ?? null;
  entry.inFlight = null;
  entry.inFlightText = null;
  const drop = () => {
    if (entries.get(path) === entry) entries.delete(path);
  };
  const next = async (landed: boolean) => {
    if (landed && landedText !== null) {
      entry.diskHash = await io.hash(landedText);
      entry.error = null;
      if (entry.text === landedText) return drop();
    }
    try {
      await io.write(path, entry.text, entry.diskHash);
      drop();
    } catch (e) {
      const reason = errorText(e);
      const conflict = conflictOf(reason);
      if (conflict) entry.conflict = conflict;
      else entry.error = reason;
    }
  };
  const write = before.then(next).finally(() => {
    if (entry.write === write) entry.write = undefined;
  });
  entry.write = write;
  return write;
}

/** Called by autosave as the workbench closes; starts the writes at once. */
export function keep(activityId: string, entries: Map<string, KeptEntry>, io: KeptIO): void {
  const slot = kept.get(activityId) ?? { entries: new Map<string, KeptEntry>(), io };
  slot.io = io;
  for (const [path, entry] of entries) {
    slot.entries.set(path, entry);
    if (!entry.conflict) void writeKept(slot.entries, path, entry, io);
  }
  kept.set(activityId, slot);
}

/**
 * The activity's kept documents, after their background writes finished, so
 * the reopened workbench is the only writer again. They leave the map.
 */
export async function takeKept(activityId: string): Promise<Map<string, KeptEntry>> {
  const slot = kept.get(activityId);
  if (!slot) return new Map();
  await Promise.allSettled([...slot.entries.values()].map((e) => e.write));
  if (kept.get(activityId) === slot) kept.delete(activityId);
  return slot.entries;
}

/** What is still unsaved in the kept map, for quit and Restart now. */
async function saveKept(): Promise<SaveFailure[]> {
  const writes: Promise<void>[] = [];
  for (const slot of kept.values()) {
    for (const [path, entry] of slot.entries) {
      if (entry.write) writes.push(entry.write);
      else if (!entry.conflict) writes.push(writeKept(slot.entries, path, entry, slot.io));
    }
  }
  await Promise.allSettled(writes);
  const out: SaveFailure[] = [];
  for (const [id, slot] of kept) {
    if (slot.entries.size === 0) {
      kept.delete(id);
      continue;
    }
    for (const [path, entry] of slot.entries) {
      out.push({ path, reason: entry.conflict ? `${entry.conflict} on disk` : (entry.error ?? "not saved") });
    }
  }
  return out;
}
setPendingSave("kept", saveKept);

/** For tests: forget every kept entry. */
export function clearKept(): void {
  kept.clear();
}
