import { h } from "../ui/dom";
import { terminal } from "../ui/icons";
import { languageLabel } from "./languages";

export interface StatusBar {
  el: HTMLElement;
  setLanguage(id: string | null): void;
  setCursor(line: number, col: number): void;
  setSaveState(text: string, isError?: boolean): void;
  setTerminalVisible(visible: boolean): void;
}

/** Folder, language, cursor position, save state and the Terminal toggle. */
export function createStatusBar(folderPath: string, onToggleTerminal: () => void): StatusBar {
  const language = h("span", { class: "sb-language" });
  const cursor = h("span", { class: "sb-cursor" });
  const save = h("span", { class: "sb-save", role: "status" });
  const toggle = h(
    "button",
    { class: "sb-terminal", "aria-pressed": "true", title: "Toggle terminal (\u2318`)", onclick: onToggleTerminal },
    terminal(12),
    "Terminal",
  );
  const el = h(
    "footer",
    { class: "statusbar" },
    h("span", { class: "sb-folder", title: folderPath }, folderPath),
    h("span", { class: "sb-spacer" }),
    cursor,
    language,
    save,
    toggle,
  );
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
    setSaveState: (text, isError = false) => {
      save.textContent = text;
      save.classList.toggle("error", isError);
    },
    setTerminalVisible: (visible) => toggle.setAttribute("aria-pressed", String(visible)),
  };
}
