import { api, type AiEvent, type Target, type TargetInput, type UnderstandMode } from "../api";
import { createChat } from "../components/chat";
import { clear, errorText, h } from "../ui/dom";
import { plus } from "../ui/icons";

type InputKind = "folder" | "file" | "git" | "paste";
export const GIT_HINT = "Private repositories clone with your own git sign-in (an ssh key or a credential helper).";
const KINDS: { id: InputKind; label: string; placeholder: string }[] = [
  { id: "folder", label: "Folder", placeholder: "~/projects/my-app" },
  { id: "file", label: "File", placeholder: "~/projects/my-app/src/main.rs" },
  { id: "git", label: "Git URL", placeholder: "https://github.com/you/repo.git or git@github.com:you/repo.git" },
  { id: "paste", label: "Paste code", placeholder: "Paste code here" },
];

/** Pasted snippets are saved with this extension so Claude knows the language. */
const LANGUAGES: { ext: string; label: string }[] = [
  { ext: "txt", label: "Plain text" },
  { ext: "rs", label: "Rust" },
  { ext: "py", label: "Python" },
  { ext: "js", label: "JavaScript" },
  { ext: "ts", label: "TypeScript" },
  { ext: "go", label: "Go" },
  { ext: "java", label: "Java" },
  { ext: "kt", label: "Kotlin" },
  { ext: "sh", label: "Shell" },
  { ext: "sql", label: "SQL" },
  { ext: "yaml", label: "YAML" },
  { ext: "json", label: "JSON" },
  { ext: "tf", label: "Terraform" },
  { ext: "html", label: "HTML" },
  { ext: "css", label: "CSS" },
];

const PLACEHOLDER = "Ask about it";
const CHECK_TAG = "Checking your understanding";
const CHECK_PLACEHOLDER = "Explain it back in your own words";

/** Claude's progress lines ("Reading src/main.rs"), cleaned for the activity row; null hides one. */
export function activityLine(line: string): string | null {
  const text = line.trim();
  if (!text || /^status:/i.test(text) || /^Tool Load$/i.test(text)) return null;
  return text;
}

export async function renderUnderstand(root: HTMLElement): Promise<void> {
  let kind: InputKind = "folder";
  let input: TargetInput | null = null;
  let target: Target | null = null;
  let busy = false;
  let checking = false;
  // The run Stop or Cancel ends: the current load (clone) or Claude turn.
  let run = "";
  let stopReply: (() => void) | null = null;

  // ---- Picker ----
  const pathInput = h("input", { type: "text", class: "target-path", placeholder: KINDS[0].placeholder, "aria-label": "Path" });
  const choose = h("button", { class: "btn choose", onclick: () => void choosePath() }, "Choose folder…");
  const pathRow = h("div", { class: "target-row" }, choose, pathInput);
  const gitHint = h("p", { class: "target-hint muted", hidden: true }, GIT_HINT);
  const pasteArea = h("textarea", { class: "target-paste", rows: 10, placeholder: "Paste code here", hidden: true, "aria-label": "Pasted code" });
  const languageSelect = h(
    "select",
    { class: "target-language", "aria-label": "Language", hidden: true },
    LANGUAGES.map((l) => h("option", { value: l.ext }, l.label)),
  );
  const loadButton = h("button", { class: "btn btn-primary load", onclick: () => void open() }, "Open");
  const cancelLoad = h("button", { class: "btn cancel", hidden: true, onclick: () => api.aiCancel(run).catch(() => {}) }, "Cancel");
  const pickerStatus = h("p", { class: "picker-status muted", role: "status" });
  const pickerError = h("p", { class: "chat-note error", role: "alert", hidden: true });
  const segments = KINDS.map((k) =>
    h("button", { class: "segment", "data-kind": k.id, "aria-pressed": String(k.id === kind), onclick: () => setKind(k.id) }, k.label),
  );
  const picker = h(
    "section",
    { class: "understand-picker" },
    h("h1", {}, "Understand my code"),
    h("div", { class: "segmented target-kind", role: "group", "aria-label": "What to open" }, segments),
    pathRow,
    gitHint,
    pasteArea,
    languageSelect,
    pickerError,
    h("div", { class: "picker-actions" }, loadButton, cancelLoad, pickerStatus),
  );

  function setKind(next: InputKind) {
    kind = next;
    const k = KINDS.find((x) => x.id === kind)!;
    for (const s of segments) s.setAttribute("aria-pressed", String(s.dataset.kind === kind));
    pathRow.hidden = kind === "paste";
    choose.hidden = kind === "git";
    choose.textContent = kind === "file" ? "Choose file…" : "Choose folder…";
    pathInput.placeholder = k.placeholder;
    pathInput.setAttribute("aria-label", kind === "git" ? "Git URL" : "Path");
    gitHint.hidden = kind !== "git";
    pasteArea.hidden = kind !== "paste";
    languageSelect.hidden = kind !== "paste";
    pickerError.hidden = true;
  }

  async function choosePath() {
    try {
      const chosen = kind === "file" ? await api.pickFile() : await api.pickFolder();
      if (chosen) pathInput.value = chosen;
    } catch (e) {
      showPickerError(errorText(e));
    }
  }

  function showPickerError(text: string) {
    pickerError.textContent = text;
    pickerError.hidden = false;
  }

  function readInput(): TargetInput | null {
    const value = pathInput.value.trim();
    switch (kind) {
      case "folder":
        return value ? { kind: "folder", path: value } : null;
      case "file":
        return value ? { kind: "file", path: value } : null;
      case "git":
        return value ? { kind: "git", url: value } : null;
      case "paste":
        return pasteArea.value.trim() ? { kind: "pasted", text: pasteArea.value, language: languageSelect.value } : null;
    }
  }

  async function open() {
    const next = readInput();
    pickerError.hidden = true;
    if (!next) return showPickerError(kind === "paste" ? "Paste some code first." : kind === "git" ? "Type a URL first." : "Choose or type a path first.");
    loadButton.disabled = true;
    cancelLoad.hidden = kind !== "git";
    pickerStatus.textContent = kind === "git" ? "Cloning…" : "Loading…";
    try {
      const loaded = await prepare(next);
      input = next;
      showChat(loaded);
    } catch (e) {
      showPickerError(errorText(e));
    } finally {
      loadButton.disabled = false;
      cancelLoad.hidden = true;
      pickerStatus.textContent = "";
    }
  }

  function prepare(from: TargetInput): Promise<Target> {
    run = crypto.randomUUID();
    return api.understandPrepare(from, run);
  }

  // ---- Conversation ----
  const label = h("strong", { class: "target-label" });
  const note = h("span", { class: "target-note muted", hidden: true });
  const change = h("button", { class: "btn btn-quiet change", onclick: () => showPicker() }, "Change");
  const fresh = h("button", { class: "btn new-conversation", onclick: () => void newConversation() }, plus(14), "New conversation");
  // The three modes stay one click away above the input.
  const chip = (text: string, onclick: () => void) => h("button", { class: "chip", onclick }, text);
  const chips = [
    chip("Explain how it works", () => void send("explain", "", "Explain how it works")),
    chip("Quiz me", () => void send("quiz", "", "Quiz me")),
    chip("Check my understanding", () => {
      setChecking(true);
      chat.focus();
    }),
  ];
  const chat = createChat({
    actions: h("div", { class: "chips", role: "group", "aria-label": "Modes" }, chips),
    placeholder: PLACEHOLDER,
    onSend: (text) => void send(checking ? "check" : "ask", text, text),
    onStop: () => {
      api.aiCancel(run).catch(() => {});
      stopReply?.();
    },
    onModeClear: () => (checking = false),
  });
  const conversation = h(
    "section",
    { class: "understand-chat", hidden: true },
    h("div", { class: "chat-toolbar" }, h("div", { class: "chat-title" }, label, note), h("span", { class: "spacer" }), change, fresh),
    chat.el,
  );

  function setBusy(on: boolean) {
    busy = on;
    chat.setBusy(on);
    change.disabled = on;
    fresh.disabled = on;
    for (const c of chips) c.disabled = on;
  }

  function setChecking(on: boolean) {
    checking = on;
    chat.setMode(on ? CHECK_TAG : null, CHECK_PLACEHOLDER);
  }

  function greet(t: Target) {
    chat.addClaude(`Loaded ${t.label}. What would you like to do?`);
  }

  function showChat(t: Target) {
    target = t;
    label.textContent = t.label;
    note.textContent = t.note ?? "";
    note.hidden = !t.note;
    chat.clear();
    setChecking(false);
    greet(t);
    picker.hidden = true;
    conversation.hidden = false;
    chat.focus();
  }

  function showPicker() {
    if (busy) return;
    conversation.hidden = true;
    picker.hidden = false;
  }

  async function newConversation() {
    if (busy || !input) return;
    setBusy(true);
    try {
      showChat(await prepare(input));
    } catch (e) {
      chat.addNote(errorText(e), "error");
    } finally {
      setBusy(false);
    }
  }

  async function send(mode: UnderstandMode, text: string, shown: string) {
    if (!target || busy) return;
    if (mode === "check") setChecking(false);
    chat.addUser(shown);
    const reply = chat.addAssistant();
    let answer = "";
    let stopped = false;
    stopReply = () => {
      stopped = true;
      reply.stopped();
    };
    setBusy(true);
    const onEvent = (e: AiEvent) => {
      if (stopped) return;
      if (e.kind === "text") {
        answer += `${e.line}\n`;
        reply.append(answer);
      } else if (e.kind === "progress") {
        const line = activityLine(e.line);
        if (line) reply.setActivity(line);
      }
    };
    try {
      run = crypto.randomUUID();
      await api.understandAsk(target.id, mode, text, run, onEvent);
      if (!stopped) reply.done();
    } catch (e) {
      if (!stopped) reply.error(errorText(e));
    } finally {
      stopReply = null;
      setBusy(false);
      chat.focus();
    }
  }

  clear(root);
  root.append(h("div", { class: "understand-view" }, picker, conversation));
}
