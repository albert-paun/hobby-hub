// The one clock of the motivation system. Production uses the real time;
// the smoke build (VITE_HH_SMOKE) can shift it so a run happens on a chosen
// weekday and hour.
declare global {
  interface Window {
    __hhSmokeClockOffsetMs?: number;
  }
}

/** Milliseconds since 1970 (UTC). */
export function now(): number {
  if (import.meta.env.VITE_HH_SMOKE) return Date.now() + (window.__hhSmokeClockOffsetMs ?? 0);
  return Date.now();
}
