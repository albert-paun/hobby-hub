// Settings: who the learner is (every AI prompt uses it), how Claude is
// connected, and a few extras for this machine only. The first-run setup
// (welcome.ts) uses the same parts.
import { api, motivationOf, type ClaudeStatus, type Motivation, type NotifyStatus, type Profile, type Settings, type Skill, type SkillLevel } from "../api";
import { setExtraBrowserHosts } from "../browserHosts";
import { refreshBadge } from "../motivation/badge";
import { reschedule, scheduleError } from "../motivation/evening";
import { takeSettingFocus } from "../motivation/links";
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

export const NOT_ALLOWED = "macOS didn't allow notifications for Hobby Hub. Turn them on in System Settings \u203a Notifications, then try again.";
export const NOT_INSTALLED = "Evening prompts work in the installed app.";
const NOT_INSTALLED_BADGE = "The badge while Hobby Hub is closed works in the installed app.";
const UNAVAILABLE: NotifyStatus = { available: false, authorized: false, alert_enabled: false, badge_enabled: false };
type Switch = Exclude<keyof Motivation, "evening_time">;
const checkbox = (key: Switch, checked: boolean) => h("input", { type: "checkbox", class: `mot-check mot-${key.replace(/_/g, "-")}`, checked });
/**
 * Settings \u203a Motivation. Every change saves at once, then the badge is
 * evaluated again and the evening plan rescheduled. The evening prompt and
 * the closed-app badge need macOS permission: each stays on only while its
 * own notification setting is enabled.
 */
export function motivationSection(current: () => Settings, onSaved: (s: Settings) => void, status: NotifyStatus): { el: HTMLElement; focusEvening: () => void } {
  const m = motivationOf(current());
  const error = h("p", { class: "chat-note error mot-error", role: "alert", hidden: true });
  const note = (cls: string) => h("p", { class: `field-hint mot-note ${cls}`, role: "status", hidden: true });
  const show = (el: HTMLElement, text: string | null) => {
    el.textContent = text ?? "";
    el.hidden = !text;
  };
  const eveningNote = note("mot-evening-note");
  const badgeNote = note("mot-badge-note");
  const after = () => {
    void refreshBadge(true);
    reschedule().then(
      () => {
        if (eveningNote.textContent?.startsWith("Couldn't schedule")) show(eveningNote, null);
      },
      () => show(eveningNote, scheduleError()),
    );
  };
  const save = async (patch: Partial<Motivation>): Promise<boolean> => {
    error.hidden = true;
    try {
      const s = current();
      onSaved(await api.saveSettings({ ...s, motivation: { ...motivationOf(s), ...patch } }));
    } catch (e) {
      show(error, errorText(e));
      return false;
    }
    after();
    return true;
  };
  const row = (control: HTMLElement, hint: string, ...more: (HTMLElement | null)[]) =>
    h("div", { class: "mot-row" }, control, h("p", { class: "field-hint muted mot-hint" }, hint), ...more);
  const toggle = (key: Switch, label: string, hint: string, ...more: (HTMLElement | null)[]) => {
    const box = checkbox(key, m[key]);
    box.addEventListener("change", async () => {
      if (!(await save({ [key]: box.checked }))) box.checked = !box.checked;
      if (key === "dock_badge") closed.disabled = !box.checked;
    });
    return row(h("label", { class: "mot-switch" }, box, h("span", {}, label)), hint, ...more);
  };
  /** Asks macOS, then keeps `box` on only when `enabled(status)`; else reverts with the reason. */
  const permitted = async (box: HTMLInputElement, slot: HTMLElement, enabled: (s: NotifyStatus) => boolean, notInstalled: string, key: "evening" | "badge_closed") => {
    show(slot, null);
    if (!box.checked) {
      if (!(await save({ [key]: false }))) box.checked = true;
      return;
    }
    box.disabled = true;
    const st = await api.notifyAuthorize(true, true).catch(() => null);
    box.disabled = false;
    if (!st?.available || !enabled(st)) {
      box.checked = false;
      show(slot, st && !st.available ? notInstalled : NOT_ALLOWED);
      return;
    }
    if (!(await save({ [key]: true }))) box.checked = false;
  };
  const closed = checkbox("badge_closed", m.badge_closed && status.badge_enabled);
  closed.disabled = !m.dock_badge;
  closed.addEventListener("change", () => void permitted(closed, badgeNote, (s) => s.badge_enabled, NOT_INSTALLED_BADGE, "badge_closed"));
  const evening = checkbox("evening", m.evening && status.alert_enabled);
  evening.addEventListener("change", () => void permitted(evening, eveningNote, (s) => s.alert_enabled, NOT_INSTALLED, "evening"));
  const time = h("input", { type: "time", class: "mot-time", value: m.evening_time, "aria-label": "Evening prompt time" });
  time.addEventListener("change", async () => {
    const value = time.value;
    const kept = motivationOf(current()).evening_time;
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(value) || !(await save({ evening_time: value }))) time.value = kept;
  });
  // A change made in System Settings shows up here: the status is read on every visit.
  if (m.evening) show(eveningNote, !status.available ? NOT_INSTALLED : !status.alert_enabled ? NOT_ALLOWED : scheduleError());
  if (m.badge_closed && m.dock_badge && status.available && !status.badge_enabled) show(badgeNote, NOT_ALLOWED);
  const el = h(
    "div",
    { class: "form-group motivation-settings" },
    toggle("pause_prompt", "Ask before pausing a session", "Asks before you quit in the middle of a session, and shows what you did."),
    toggle("sounds", "Sounds", "A quiet sound when a check passes or a step is done."),
    toggle(
      "dock_badge",
      "Dock badge",
      "A 1 on the app icon while tonight's step is waiting.",
      h("label", { class: "mot-switch mot-sub" }, closed, h("span", {}, "Also show it while Hobby Hub is closed")),
      badgeNote,
    ),
    toggle("surprises", "Surprises", "Now and then, finishing a step opens a bonus section or a new idea."),
    toggle("weekly", "Weekly rhythm", "This week's evenings on Home, and a weekly goal if you set one."),
    h(
      "div",
      { class: "mot-row mot-evening-row" },
      h("div", { class: "mot-line" }, h("label", { class: "mot-switch" }, evening, h("span", {}, "Evening prompt")), h("span", { class: "muted" }, "at"), time),
      h("p", { class: "field-hint muted mot-hint" }, "One quiet notification at this time, naming tonight's step. None on evenings you already worked."),
      eveningNote,
    ),
    error,
  );
  const focusEvening = () => {
    evening.focus();
    evening.closest(".mot-row")?.scrollIntoView?.({ block: "center" });
  };
  return { el, focusEvening };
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
  const [loaded, notify] = await Promise.all([api.getSettings(), api.notifyStatus().catch(() => UNAVAILABLE)]);
  let settings = loaded;
  const saved = (s: Settings) => {
    settings = s;
    setExtraBrowserHosts(s.local.browser_only_hosts);
  };
  const profile = profileParts(settings.profile);
  const advanced = advancedParts(settings);
  const motivation = motivationSection(() => settings, saved, notify);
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
    h(
      "section",
      { class: "settings-section motivation" },
      h("h2", {}, "Motivation"),
      motivation.el,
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
  if (takeSettingFocus() === "evening") motivation.focusEvening();
}
