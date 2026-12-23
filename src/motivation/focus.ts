// Whether Hobby Hub is the app in front. Sounds play and active minutes
// count only then. Production follows the window: the page's focus and
// blur events, and Tauri's window focus events, which also hold while the
// docs web view (a separate native view in the same window) has the
// keyboard. The smoke build (VITE_HH_SMOKE) reads a flag the smoke script
// sets, because background launches never focus the window.
import { listen } from "@tauri-apps/api/event";
declare global {
  interface Window {
    __hhSmokeFocus?: boolean;
  }
}
let focused = typeof document !== "undefined" && document.hasFocus();
/** True once Tauri's window events arrive; then a page blur alone is not a blur of the app. */
let windowEvents = false;
let started = false;
const listeners = new Set<(focused: boolean) => void>();
function set(next: boolean): void {
  if (next === focused) return;
  focused = next;
  for (const cb of [...listeners]) cb(next);
}
function start(): void {
  if (started || typeof window === "undefined") return;
  started = true;
  focused = document.hasFocus();
  window.addEventListener("focus", () => set(true));
  window.addEventListener("blur", () => {
    if (!windowEvents) set(false);
  });
  const watch = (name: string, value: boolean) =>
    Promise.resolve()
      .then(() => listen(name, () => set(value)))
      .then(() => {
        windowEvents = true;
      })
      .catch(() => {});
  void watch("tauri://focus", true);
  void watch("tauri://blur", false);
}
/** True while the app's window is the active one. */
export function isAppFocused(): boolean {
  if (import.meta.env.VITE_HH_SMOKE) return window.__hhSmokeFocus ?? true;
  start();
  return focused;
}
/** Called with the new value whenever the app gains or loses focus. */
export function onAppFocusChange(cb: (focused: boolean) => void): () => void {
  start();
  listeners.add(cb);
  return () => listeners.delete(cb);
}
