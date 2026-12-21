// Views with unsaved edits (workbench tabs, a Writing draft waiting for its
// autosave) register how to save them, so Restart now can write them before
// the app exits. One slot per view; a re-render replaces the previous one.
const savers = new Map<string, () => Promise<void>>();

export function setPendingSave(key: string, save: (() => Promise<void>) | null): void {
  if (save) savers.set(key, save);
  else savers.delete(key);
}

/** Runs every registered save; a failed save does not stop the others. */
export async function savePending(): Promise<void> {
  await Promise.allSettled([...savers.values()].map((save) => save()));
}
