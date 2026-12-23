import { beforeEach, describe, expect, it, vi } from "vitest";
import { catalog, progressView } from "./fixtures";
const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke, Channel: class {} }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(() => Promise.resolve(() => {})) }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn(() => Promise.resolve()) }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn(() => Promise.resolve(null)) }));
import { MOTIVATION_DEFAULTS, type ClaudeStatus, type NotifyStatus, type Settings } from "../api";
import { opensInBrowser } from "../browserHosts";
import { start } from "../main";
import { openEveningSetting } from "../motivation/links";
import { languageCodes, lines, NOT_ALLOWED, NOT_INSTALLED, renderSettings, statusText } from "../views/settings";
import { renderWelcome } from "../views/welcome";

const flush = async () => {
  for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 0));
};

function settings(over: Partial<Settings> = {}): Settings {
  return {
    version: 1,
    onboarded: true,
    profile: { skills: [], beginner_at: "", reading_interests: "", books_enjoyed: [], books_read: [], languages: [], writing_topics: [] },
    claude: { mode: "claude_code", program: null },
    local: { notices: [], browser_only_hosts: [], understand_mcp_tools: [], sign_in_hint: "" },
    ...over,
  };
}

const ready: ClaudeStatus = { installed: true, signed_in: true, message: "", program: "/opt/claude/bin/claude", mode: "claude_code", has_api_key: false };

let stored: Settings;
let root: HTMLElement;
const allowed: NotifyStatus = { available: true, authorized: true, alert_enabled: true, badge_enabled: true };
let notifyStatus: NotifyStatus;
let authorizeAnswer: NotifyStatus;

beforeEach(() => {
  stored = settings();
  notifyStatus = { ...allowed, authorized: false, alert_enabled: false, badge_enabled: false };
  authorizeAnswer = allowed;
  document.body.replaceChildren();
  root = document.createElement("main");
  document.body.append(root);
  window.history.replaceState(null, "", "#/home");
  invoke.mockReset();
  invoke.mockImplementation(async (cmd: string, args?: Record<string, unknown>) => {
    switch (cmd) {
      case "get_settings":
        return stored;
      case "save_settings":
        stored = args!.settings as Settings;
        return stored;
      case "claude_status":
        return { ...ready, mode: stored.claude.mode };
      case "claude_set_api_key":
        stored = { ...stored, claude: { ...stored.claude, mode: "api_key" } };
        return stored;
      case "get_catalog":
        return catalog;
      case "get_progress":
        return progressView();
      case "get_books":
        return { books: [], graded_readers: [] };
      case "update_status":
        return { current_build: 0, current_commit: "", managed: false, ready: null };
      case "notify_status":
        return notifyStatus;
      case "notify_authorize":
        notifyStatus = authorizeAnswer;
        return authorizeAnswer;
      case "notify_schedule":
      case "dock_badge_set":
        return undefined;
      default:
        throw new Error(`unexpected command ${cmd}`);
    }
  });
});

const q = <T extends HTMLElement = HTMLElement>(sel: string) => root.querySelector<T>(sel)!;
const click = (el: Element | null) => (el as HTMLElement).click();

describe("first run", () => {
  it("opens the setup screen when settings are not onboarded, and not after", async () => {
    stored = settings({ onboarded: false });
    const app = document.createElement("div");
    document.body.append(app);
    await start(app);
    await flush();
    expect(window.location.hash).toBe("#/welcome");
    expect(app.querySelector("main h1")?.textContent).toBe("Welcome to Hobby Hub");
    expect(app.querySelector(".sidebar nav a:last-child")?.textContent).toBe("Settings");
    app.remove();
    window.history.replaceState(null, "", "#/home");
    stored = settings({ onboarded: true });
    const again = document.createElement("div");
    document.body.append(again);
    await start(again);
    await flush();
    expect(window.location.hash).toBe("#/home");
    expect(again.querySelector("main h1")?.textContent).toBe("Home");
    again.remove();
  });

  it("walks three steps and saves the profile with onboarded on Finish", async () => {
    stored = settings({ onboarded: false });
    await renderWelcome(root);
    expect(q(".welcome-step").textContent).toBe("Step 1 of 3");
    q<HTMLTextAreaElement>(".beginner-at").value = "Rust";
    q<HTMLInputElement>(".languages").value = "es, DE";
    click(q(".welcome-next"));
    q<HTMLTextAreaElement>(".books-read").value = "One Book\n\nAnother Book\n";
    click(q(".welcome-next"));
    expect(q(".welcome-next").textContent).toBe("Finish");
    expect(root.querySelector(".claude-settings")).not.toBeNull();
    click(q(".welcome-next"));
    await flush();
    expect(stored.onboarded).toBe(true);
    expect(stored.profile.beginner_at).toBe("Rust");
    expect(stored.profile.languages).toEqual(["es", "de"]);
    expect(stored.profile.books_read).toEqual(["One Book", "Another Book"]);
    expect(window.location.hash).toBe("#/home");
  });

  it("Skip setup saves onboarded and nothing else", async () => {
    stored = settings({ onboarded: false });
    await renderWelcome(root);
    q<HTMLTextAreaElement>(".beginner-at").value = "ignored";
    click(q(".welcome-skip"));
    await flush();
    expect(stored).toEqual(settings({ onboarded: true }));
  });
});

describe("settings", () => {
  it("saves the profile and local extras, then loads them back", async () => {
    await renderSettings(root);
    click(q(".add-skill"));
    q<HTMLInputElement>(".skill-name").value = "SQL";
    q<HTMLSelectElement>(".skill-level").value = "advanced";
    q<HTMLTextAreaElement>(".writing-topics").value = "My topic";
    q<HTMLTextAreaElement>(".browser-hosts").value = "Intranet.Example.com";
    click(q(".save-settings"));
    await flush();
    expect(q(".settings-status").textContent).toBe("Saved.");
    expect(stored.profile.skills).toEqual([{ name: "SQL", level: "advanced", note: "" }]);
    expect(stored.profile.writing_topics).toEqual(["My topic"]);
    expect(stored.local.browser_only_hosts).toEqual(["intranet.example.com"]);
    expect(opensInBrowser("https://wiki.intranet.example.com/")).toBe(true);
    root.replaceChildren();
    await renderSettings(root);
    expect(q<HTMLInputElement>(".skill-name").value).toBe("SQL");
    expect(q<HTMLSelectElement>(".skill-level").value).toBe("advanced");
    expect(q<HTMLTextAreaElement>(".browser-hosts").value).toBe("intranet.example.com");
  });

  it("shows the backend's validation error as it is", async () => {
    const message = "mcp__fs__WriteFile looks like a tool that can change things (write); only read-only tools are allowed";
    await renderSettings(root);
    invoke.mockImplementationOnce(async () => {
      throw message;
    });
    q<HTMLTextAreaElement>(".mcp-tools").value = "mcp__fs__WriteFile";
    click(q(".save-settings"));
    await flush();
    expect(q(".settings-status").textContent).toBe(message);
    expect(q(".settings-status").classList.contains("error")).toBe(true);
  });

  it("rejects notices that are not JSON before saving", async () => {
    await renderSettings(root);
    q<HTMLTextAreaElement>(".local-notices").value = "{not json";
    click(q(".save-settings"));
    await flush();
    expect(q(".settings-status").textContent).toBe("Extra notice lines and links is not valid JSON.");
    expect(invoke.mock.calls.filter((c) => c[0] === "save_settings")).toHaveLength(0);
  });

  it("never shows an API key back after saving it", async () => {
    stored = settings({ claude: { mode: "api_key", program: null } });
    await renderSettings(root);
    await flush();
    const key = "sk-ant-" + "k".repeat(40);
    const field = q<HTMLInputElement>(".api-key");
    expect(field.type).toBe("password");
    field.value = key;
    click(q(".save-key"));
    await flush();
    expect(invoke).toHaveBeenCalledWith("claude_set_api_key", { key });
    expect(field.value).toBe("");
    expect(root.innerHTML).not.toContain(key);
    expect(JSON.stringify(stored)).not.toContain(key);
  });

  it("switches mode and the claude program through the backend", async () => {
    await renderSettings(root);
    await flush();
    expect(q(".claude-status").textContent).toBe("Claude Code found at /opt/claude/bin/claude. Ready.");
    expect(q(".key-row").hidden).toBe(true);
    const apiKey = root.querySelector<HTMLInputElement>('input[value="api_key"]')!;
    apiKey.checked = true;
    apiKey.dispatchEvent(new Event("change"));
    await flush();
    expect(stored.claude.mode).toBe("api_key");
    expect(q(".key-row").hidden).toBe(false);
  });
});

describe("Settings \u203a Motivation", () => {
  const names = () => invoke.mock.calls.map((c) => c[0] as string);
  const box = (key: string) => q<HTMLInputElement>(`.mot-${key}`);
  it("sits between About you and Claude, with six switches and the closed-app box", async () => {
    await renderSettings(root);
    expect([...root.querySelectorAll("h2")].map((h) => h.textContent)).toEqual(["About you", "Motivation", "Claude", "Advanced (this computer only)"]);
    expect([...root.querySelectorAll(".motivation-settings .mot-switch span")].map((s) => s.textContent)).toEqual([
      "Ask before pausing a session",
      "Sounds",
      "Dock badge",
      "Also show it while Hobby Hub is closed",
      "Surprises",
      "Weekly rhythm",
      "Evening prompt",
    ]);
    expect(root.querySelectorAll(".motivation-settings .mot-hint")).toHaveLength(6);
    // The defaults: the strong hooks on, the two that need macOS permission off.
    expect(["pause-prompt", "sounds", "dock-badge", "surprises", "weekly"].map((k) => box(k).checked)).toEqual([true, true, true, true, true]);
    expect([box("badge-closed").checked, box("evening").checked]).toEqual([false, false]);
    expect(q<HTMLInputElement>(".mot-time").value).toBe("19:30");
    expect(root.querySelectorAll(".motivation-settings .btn-primary")).toHaveLength(0);
  });
  for (const [cls, key] of [
    ["pause-prompt", "pause_prompt"],
    ["sounds", "sounds"],
    ["dock-badge", "dock_badge"],
    ["surprises", "surprises"],
    ["weekly", "weekly"],
  ] as const) {
    it(`${key} saves at once, then the badge and the plan follow`, async () => {
      await renderSettings(root);
      invoke.mockClear();
      click(box(cls));
      await flush();
      expect(stored.motivation?.[key]).toBe(false);
      expect({ ...stored.motivation, [key]: true }).toEqual(MOTIVATION_DEFAULTS);
      const n = names();
      expect(n[0]).toBe("save_settings");
      expect(n).toContain("notify_schedule");
      expect(n).toContain("dock_badge_set");
      expect(n).not.toContain("notify_authorize");
      if (key === "dock_badge") expect(invoke.mock.calls.filter((c) => c[0] === "dock_badge_set").map((c) => c[1])).toEqual([{ show: false }]);
    });
  }
  it("the Dock badge off disables the closed-app box", async () => {
    await renderSettings(root);
    expect(box("badge-closed").disabled).toBe(false);
    click(box("dock-badge"));
    await flush();
    expect(box("badge-closed").disabled).toBe(true);
  });
  it("the evening prompt asks macOS for alert and badge, and stays on when alerts are enabled", async () => {
    await renderSettings(root);
    click(box("evening"));
    await flush();
    expect(invoke).toHaveBeenCalledWith("notify_authorize", { alert: true, badge: true });
    expect(box("evening").checked).toBe(true);
    expect(stored.motivation?.evening).toBe(true);
    const plan = invoke.mock.calls.filter((c) => c[0] === "notify_schedule").pop()![1] as { plan: { evening: { time: string } } };
    expect(plan.plan.evening.time).toBe("19:30");
  });
  it("reverts when macOS authorized but alerts are not enabled", async () => {
    authorizeAnswer = { ...allowed, alert_enabled: false };
    await renderSettings(root);
    click(box("evening"));
    await flush();
    expect(box("evening").checked).toBe(false);
    expect(stored.motivation).toBeUndefined();
    expect(q(".mot-evening-note").textContent).toBe(NOT_ALLOWED);
    expect(q(".mot-evening-note").hidden).toBe(false);
  });
  it("outside the installed app it says so and stays off", async () => {
    authorizeAnswer = { available: false, authorized: false, alert_enabled: false, badge_enabled: false };
    await renderSettings(root);
    click(box("evening"));
    await flush();
    expect(box("evening").checked).toBe(false);
    expect(q(".mot-evening-note").textContent).toBe(NOT_INSTALLED);
  });
  it("switching it off and on keeps the chosen time", async () => {
    await renderSettings(root);
    click(box("evening"));
    await flush();
    const time = q<HTMLInputElement>(".mot-time");
    time.value = "21:15";
    time.dispatchEvent(new Event("change"));
    await flush();
    expect(stored.motivation?.evening_time).toBe("21:15");
    click(box("evening"));
    await flush();
    expect(stored.motivation).toMatchObject({ evening: false, evening_time: "21:15" });
    click(box("evening"));
    await flush();
    expect(stored.motivation).toMatchObject({ evening: true, evening_time: "21:15" });
  });
  it("the closed-app box asks for alert and badge and is gated on the badge setting", async () => {
    authorizeAnswer = { ...allowed, badge_enabled: false };
    await renderSettings(root);
    click(box("badge-closed"));
    await flush();
    expect(invoke).toHaveBeenCalledWith("notify_authorize", { alert: true, badge: true });
    expect(box("badge-closed").checked).toBe(false);
    expect(q(".mot-badge-note").textContent).toBe(NOT_ALLOWED);
    authorizeAnswer = { ...allowed, alert_enabled: false };
    click(box("badge-closed"));
    await flush();
    expect(box("badge-closed").checked).toBe(true);
    expect(stored.motivation?.badge_closed).toBe(true);
    expect(q(".mot-badge-note").hidden).toBe(true);
  });
  it("reads the status on every visit, so a change in System Settings shows", async () => {
    stored = settings({ motivation: { ...MOTIVATION_DEFAULTS, evening: true, badge_closed: true } });
    notifyStatus = allowed;
    await renderSettings(root);
    expect([box("evening").checked, box("badge-closed").checked]).toEqual([true, true]);
    notifyStatus = { ...allowed, alert_enabled: false, badge_enabled: false };
    root.replaceChildren();
    await renderSettings(root);
    expect([box("evening").checked, box("badge-closed").checked]).toEqual([false, false]);
    expect(q(".mot-evening-note").textContent).toBe(NOT_ALLOWED);
    expect(invoke.mock.calls.filter((c) => c[0] === "notify_status")).toHaveLength(2);
  });
  it("opens with the evening row focused when asked, once", async () => {
    openEveningSetting();
    await renderSettings(root);
    expect(document.activeElement).toBe(box("evening"));
    root.replaceChildren();
    await renderSettings(root);
    expect(document.activeElement).not.toBe(box("evening"));
  });
});

describe("helpers", () => {
  it("splits lines and language codes", () => {
    expect(lines(" a \n\n b\n")).toEqual(["a", "b"]);
    expect(languageCodes("fr, ES  de,fr")).toEqual(["fr", "es", "de"]);
    expect(statusText({ ...ready, installed: false, message: "not installed" })).toBe("not installed");
    expect(statusText({ ...ready, signed_in: false, message: "Sign in." })).toBe("Claude Code found at /opt/claude/bin/claude. Sign in.");
  });
});
