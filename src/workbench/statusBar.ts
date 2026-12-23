import { h } from "../ui/dom";
import { terminal } from "../ui/icons";
import type { SaveState } from "./autosave";
import { languageLabel } from "./languages";

/** A message stays this long unless the next one replaces it. */
export const MESSAGE_MS = 8000;

export interface StatusBar {
  el: HTMLElement;
  setLanguage(id: string | null): void;
  setCursor(line: number, col: number): void;
  /** The active document's save state, owned by autosave. */
  setSaveState(s: SaveState): void;
  /** Everything else (file-open errors, the Lesson, Mark done), for 8 s. */
  setMessage(text: string, isError?: boolean): void;
  setTerminalVisible(visible: boolean): void;
}

/**
 * Folder, messages, cursor position, language, save state and the Terminal
 * toggle. The folder shows as `display` resolves it (the home folder as ~),
 * with the full path in its tooltip.
 */
export function createStatusBar(folderPath: string, onToggleTerminal: () => void, display?: (path: string) => Promise<string>): StatusBar {
  const message = h("span", { class: "sb-message", role: "status" });
  const language = h("span", { class: "sb-language" });
  const cursor = h("span", { class: "sb-cursor" });
  const save = h("span", { class: "sb-save", role: "status" });
  const toggle = h(
    "button",
    { class: "sb-terminal", "aria-pressed": "true", title: "Toggle terminal (\u2318`)", onclick: onToggleTerminal },
    terminal(12),
    "Terminal",
  );
  // Empty until resolved, so the full path never flashes; it stays on failure.
  const folder = h("span", { class: "sb-folder", title: folderPath }, display ? "" : folderPath);
  if (display) {
    void display(folderPath)
      .then((shown) => {
        folder.textContent = shown || folderPath;
      })
      .catch(() => {
        folder.textContent = folderPath;
      });
  }
  const el = h(
    "footer",
    { class: "statusbar" },
    folder,
    h("span", { class: "sb-spacer" }),
    message,
    cursor,
    language,
    save,
    toggle,
  );
  let messageTimer: ReturnType<typeof setTimeout> | undefined;
  return {
    el,
    // No open document clears the language and the cursor position.
    setLanguage: (id) => {
      language.textContent = id === null ? "" : languageLabel(id);
      if (id === null) cursor.textContent = "";
    },
    setCursor: (line, col) => {
      cursor.textContent = `Ln ${line}, Col ${col}`;
    },
    setSaveState: (s) => {
      save.classList.toggle("error", s.kind === "error");
      if (s.kind === "error") {
        save.replaceChildren(h("button", { class: "sb-save-retry", title: "Try again", onclick: () => s.onClick() }, s.text));
      } else {
        save.textContent = s.kind === "clean" ? "Saved" : s.kind === "saving" ? "Saving\u2026" : "";
      }
    },
    setMessage: (text, isError = false) => {
      clearTimeout(messageTimer);
      message.textContent = text;
      message.classList.toggle("error", isError);
      messageTimer = setTimeout(() => {
        message.textContent = "";
        message.classList.remove("error");
      }, MESSAGE_MS);
    },
    setTerminalVisible: (visible) => toggle.setAttribute("aria-pressed", String(visible)),
  };
}
