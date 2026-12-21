// Settings: who the learner is (every AI prompt uses it), how Claude is
// connected, and a few extras for this machine only. The first-run setup
// (welcome.ts) uses the same parts.
import { api, type ClaudeStatus, type Profile, type Settings, type Skill, type SkillLevel } from "../api";
import { setExtraBrowserHosts } from "../browserHosts";
import { clear, errorText, h } from "../ui/dom";
import { plus, x } from "../ui/icons";
import { languageName } from "./reading";

const LEVELS: { id: SkillLevel; label: string }[] = [
  { id: "beginner", label: "Beginner" },
  { id: "intermediate", label: "Intermediate" },
  { id: "advanced", label: "Advanced" },
];

/** Non-empty trimmed lines. */
export const lines = (text: string): string[] =>
  text
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);

/** Language codes from "fr, es de": lowercase, split on commas and spaces. */
export const languageCodes = (text: string): string[] => [
  ...new Set(
    text
      .split(/[\s,]+/)
      .map((c) => c.trim().toLowerCase())
      .filter(Boolean),
  ),
];

function field(label: string, control: HTMLElement, hint?: string): HTMLElement {
  return h("label", { class: "field" }, h("span", { class: "field-label" }, label), control, hint ? h("span", { class: "field-hint muted" }, hint) : null);
}

function textArea(cls: string, value: string, rows = 3, placeholder = ""): HTMLTextAreaElement {
  const t = h("textarea", { class: cls, rows, placeholder });
  t.value = value;
  return t;
}

function textInput(cls: string, value: string, placeholder = ""): HTMLInputElement {
  return h("input", { type: "text", class: cls, value, placeholder });
}

/** The skills list: a row per skill with its level and a note. */
function skillsEditor(initial: Skill[]): { el: HTMLElement; read: () => Skill[] } {
  const list = h("div", { class: "skills" });
  const row = (s: Skill) => {
    const name = textInput("skill-name", s.name, "Python");
    name.setAttribute("aria-label", "Skill");
    const level = h(
      "select",
      { class: "skill-level", "aria-label": "Level" },
      LEVELS.map((l) => h("option", { value: l.id, selected: l.id === s.level }, l.label)),
    );
    const note = textInput("skill-note", s.note, "what you have used it for (optional)");
    note.setAttribute("aria-label", "Note");
    const el = h("div", { class: "skill-row" }, name, level, note);
    el.append(h("button", { class: "btn btn-quiet remove-skill", title: "Remove", "aria-label": "Remove skill", onclick: () => el.remove() }, x(14)));
    list.append(el);
  };
  initial.forEach(row);
  const add = h("button", { class: "btn btn-quiet add-skill", onclick: () => row({ name: "", level: "beginner", note: "" }) }, plus(14), "Add a skill");
  const read = () =>
    [...list.querySelectorAll<HTMLElement>(".skill-row")]
      .map((r) => ({
        name: r.querySelector<HTMLInputElement>(".skill-name")!.value.trim(),
        level: r.querySelector<HTMLSelectElement>(".skill-level")!.value as SkillLevel,
        note: r.querySelector<HTMLInputElement>(".skill-note")!.value.trim(),
      }))
      .filter((s) => s.name);
  return { el: h("div", { class: "skills-editor" }, list, add), read };
}

export interface ProfileParts {
  /** Skills, what you are new to, and languages. */
  background: HTMLElement;
  /** Reading and writing. */
  interests: HTMLElement;
  read: () => Profile;
}

/** The About you fields, in two groups so the first-run setup can split them. */
export function profileParts(p: Profile): ProfileParts {
  const skills = skillsEditor(p.skills);
  const beginner = textArea("beginner-at", p.beginner_at, 2, "for example Rust, networking and web security");
  const languages = textInput("languages", p.languages.join(", "), "fr, es");
  const languageNames = h("span", { class: "field-hint muted language-names" });
  const showNames = () => {
    const codes = languageCodes(languages.value);
    languageNames.textContent = codes.length ? codes.map(languageName).join(", ") : "Codes such as fr, es, de or it.";
  };
  languages.addEventListener("input", showNames);
  showNames();
  const interests = textArea("reading-interests", p.reading_interests, 2, "for example narrative history and science told through people");
  const enjoyed = textArea("books-enjoyed", p.books_enjoyed.join("\n"), 3);
  const booksRead = textArea("books-read", p.books_read.join("\n"), 4);
  const topics = textArea("writing-topics", p.writing_topics.join("\n"), 4);
  return {
    background: h(
      "div",
      { class: "form-group" },
      h("div", { class: "field" }, h("span", { class: "field-label" }, "What you already know"), skills.el),
      field("What you are new to", beginner, "Claude defines terms from these areas the first time it uses them."),
      h("label", { class: "field" }, h("span", { class: "field-label" }, "Languages you are learning"), languages, languageNames),
    ),
    interests: h(
      "div",
      { class: "form-group" },
      field("What you like to read", interests),
      field("Books you enjoyed most", enjoyed, "One per line. Suggestions say which one they are closest to."),
      field("Books you have already read", booksRead, "One per line. They are never suggested and count as read."),
      field("Your own writing topics", topics, "One per line. Empty uses the built-in list."),
    ),
    read: () => ({
      skills: skills.read(),
      beginner_at: beginner.value.trim(),
      reading_interests: interests.value.trim(),
      books_enjoyed: lines(enjoyed.value),
      books_read: lines(booksRead.value),
      languages: languageCodes(languages.value),
      writing_topics: lines(topics.value),
    }),
  };
}

/** "Claude Code found at /path. Signed in." and the like. */
export function statusText(s: ClaudeStatus): string {
  if (!s.installed) return s.message || "Claude Code was not found.";
  const where = s.program ? `Claude Code found at ${s.program}.` : "Claude Code found.";
  if (s.message) return `${where} ${s.message}`;
  if (s.signed_in === true) return `${where} Ready.`;
  return where;
}

/**
 * How Claude is connected. Every change saves at once; `onSaved` gets the
 * new settings. The API key field is cleared after saving and never filled
 * back in.
 */
export function claudeSection(current: () => Settings, onSaved: (s: Settings) => void): HTMLElement {
  const status = h("p", { class: "claude-status", role: "status" });
  const error = h("p", { class: "chat-note error claude-error", role: "alert", hidden: true });
  const program = h("p", { class: "claude-program muted" });
  const keyInput = h("input", { type: "password", class: "api-key", placeholder: "sk-ant-…", autocomplete: "off", "aria-label": "Anthropic API key" });
  const keyRow = h("div", { class: "key-row" });
  const radio = (mode: Settings["claude"]["mode"], label: string) =>
    h(
      "label",
      { class: "radio" },
      h("input", { type: "radio", name: "claude-mode", value: mode, checked: current().claude.mode === mode, onchange: () => void setMode(mode) }),
      label,
    );
  const refresh = async () => {
    const { claude } = current();
    program.textContent = claude.program ? `Using ${claude.program}` : "Finding claude on your PATH.";
    keyRow.hidden = claude.mode !== "api_key";
    try {
      status.textContent = statusText(await api.claudeStatus());
    } catch (e) {
      status.textContent = errorText(e);
    }
  };
  const run = async (f: () => Promise<Settings>) => {
    error.hidden = true;
    try {
      onSaved(await f());
    } catch (e) {
      error.textContent = errorText(e);
      error.hidden = false;
    }
    await refresh();
  };
  const setMode = (mode: Settings["claude"]["mode"]) =>
    run(() => {
      const s = current();
      return api.saveSettings({ ...s, claude: { ...s.claude, mode } });
    });
  const saveKey = () => {
    const key = keyInput.value;
    keyInput.value = "";
    return run(() => api.claudeSetApiKey(key));
  };
  keyRow.append(
    keyInput,
    h("button", { class: "btn save-key", onclick: () => void saveKey() }, "Save key"),
    h("button", { class: "btn btn-quiet btn-danger remove-key", onclick: () => void run(() => api.claudeClearApiKey()) }, "Remove key"),
  );
  const choose = async () => {
    const path = await api.chooseClaudeProgram();
    if (path) await run(() => api.claudeSetProgram(path));
  };
  void refresh();
  return h(
    "div",
    { class: "form-group claude-settings" },
    status,
    h(
      "fieldset",
      { class: "claude-mode" },
      h("legend", {}, "Connect Claude"),
      radio("claude_code", "Claude Code with your own sign-in"),
      radio("api_key", "Anthropic API key (stored in the macOS Keychain)"),
    ),
    keyRow,
    h(
      "div",
      { class: "program-row" },
      program,
      h("button", { class: "btn btn-quiet choose-claude", onclick: () => void choose() }, "Choose claude…"),
      h("button", { class: "btn btn-quiet use-path", onclick: () => void run(() => api.claudeSetProgram(null)) }, "Use PATH"),
    ),
    error,
    h(
      "p",
      { class: "field-hint muted" },
      "Claude only reads and explains: it never edits your files. Without Claude, everything except the AI features works.",
    ),
  );
}

/** Extras for this machine only, as plain lists (notices as JSON). */
function advancedParts(s: Settings): { el: HTMLElement; read: () => Settings["local"] } {
  const notices = textArea("local-notices", s.local.notices.length ? JSON.stringify(s.local.notices, null, 2) : "", 4, '[{"section": "opensource", "items": ["…"], "links": [{"label": "…", "url": "https://…"}]}]');
  const hosts = textArea("browser-hosts", s.local.browser_only_hosts.join("\n"), 3, "intranet.example.com");
  const tools = textArea("mcp-tools", s.local.understand_mcp_tools.join("\n"), 3, "mcp__server__SearchTool");
  const hint = textInput("sign-in-hint", s.local.sign_in_hint, "Claude Code is not signed in. Open Terminal, run claude, sign in, then try again.");
  return {
    el: h(
      "div",
      { class: "form-group" },
      field("Extra notice lines and links", notices, "JSON: a list of {section, items, links}. Shown at the top of that section."),
      field("Sites that always open in your browser", hosts, "One host per line."),
      field("Read-only MCP tools for Understand my code", tools, "One per line, as mcp__server__Tool. Setting any loads your MCP servers for Understand."),
      field("Message when Claude is signed out", hint),
    ),
    read: () => {
      const text = notices.value.trim();
      let parsed: Settings["local"]["notices"] = [];
      if (text) {
        try {
          parsed = JSON.parse(text);
        } catch {
          throw new Error("Extra notice lines and links is not valid JSON.");
        }
        if (!Array.isArray(parsed)) throw new Error("Extra notice lines and links must be a JSON list.");
      }
      return {
        notices: parsed,
        browser_only_hosts: lines(hosts.value).map((l) => l.toLowerCase()),
        understand_mcp_tools: lines(tools.value),
        sign_in_hint: hint.value.trim(),
      };
    },
  };
}

export async function renderSettings(root: HTMLElement): Promise<void> {
  let settings = await api.getSettings();
  const saved = (s: Settings) => {
    settings = s;
    setExtraBrowserHosts(s.local.browser_only_hosts);
  };
  const profile = profileParts(settings.profile);
  const advanced = advancedParts(settings);
  const status = h("p", { class: "status settings-status", role: "status" });
  const save = h(
    "button",
    {
      class: "btn btn-primary save-settings",
      onclick: async () => {
        status.classList.remove("error");
        try {
          const next = { ...settings, profile: profile.read(), local: advanced.read() };
          saved(await api.saveSettings(next));
          status.textContent = "Saved.";
        } catch (e) {
          status.textContent = errorText(e);
          status.classList.add("error");
        }
      },
    },
    "Save",
  );
  clear(root);
  root.append(
    h("h1", {}, "Settings"),
    h(
      "section",
      { class: "settings-section about-you" },
      h("h2", {}, "About you"),
      h("p", { class: "muted" }, "Claude uses this to explain things at your level. It stays on this computer."),
      profile.background,
      profile.interests,
    ),
    h("section", { class: "settings-section" }, h("h2", {}, "Claude"), claudeSection(() => settings, saved)),
    h(
      "section",
      { class: "settings-section" },
      h("h2", {}, "Advanced (this computer only)"),
      advanced.el,
    ),
    h("div", { class: "settings-actions" }, save, status),
  );
}
