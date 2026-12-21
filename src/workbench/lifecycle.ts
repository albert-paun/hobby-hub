// Only one workbench is open at a time; leaving it runs its cleanup. Kept
// apart from the workbench code so the shell can dispose it without loading
// the editor chunk.
let cleanup: (() => void) | null = null;

export function setWorkbenchCleanup(fn: (() => void) | null): void {
  cleanup = fn;
}

/** Kill the terminal and free the editor. Called on every route change. */
export function disposeWorkbench(): void {
  const run = cleanup;
  cleanup = null;
  run?.();
}
