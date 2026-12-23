// Views with unsaved edits (workbench tabs, kept documents, a Writing draft
// waiting for its autosave) register how to save them, so quitting and
// Restart now can write them before the app exits. One slot per view; a
// re-render replaces the previous one. Each saver returns what it could not
// save.
export interface SaveFailure {
  path: string;
  reason: string;
}

const savers = new Map<string, () => Promise<SaveFailure[]>>();

export function setPendingSave(key: string, save: (() => Promise<SaveFailure[]>) | null): void {
  if (save) savers.set(key, save);
  else savers.delete(key);
}

/** Runs every registered save; a failed save does not stop the others. */
export async function savePending(): Promise<SaveFailure[]> {
  const entries = [...savers.entries()];
  const results = await Promise.allSettled(entries.map(([, save]) => save()));
  return results.flatMap((r, i) =>
    r.status === "fulfilled" ? r.value : [{ path: entries[i][0], reason: r.reason instanceof Error ? r.reason.message : String(r.reason) }],
  );
}

/** "Couldn't save main.rs: reason", or "Couldn't save 2 files: a.rs, b.rs". */
export function failureText(failures: SaveFailure[]): string {
  const name = (p: string) => p.split("/").pop() ?? p;
  if (failures.length === 1) return `Couldn't save ${name(failures[0].path)}: ${failures[0].reason}`;
  return `Couldn't save ${failures.length} files: ${failures.map((f) => name(f.path)).join(", ")}`;
}
