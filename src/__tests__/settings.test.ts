import { beforeEach, describe, expect, it, vi } from "vitest";
import { catalog, progressView } from "./fixtures";
const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke, Channel: class {} }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(() => Promise.resolve(() => {})) }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn(() => Promise.resolve()) }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn(() => Promise.resolve(null)) }));
import type { ClaudeStatus, Settings } from "../api";
import { opensInBrowser } from "../browserHosts";
import { start } from "../main";
import { languageCodes, lines, renderSettings, statusText } from "../views/settings";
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

beforeEach(() => {
  stored = settings();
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

describe("helpers", () => {
  it("splits lines and language codes", () => {
    expect(lines(" a \n\n b\n")).toEqual(["a", "b"]);
    expect(languageCodes("fr, ES  de,fr")).toEqual(["fr", "es", "de"]);
    expect(statusText({ ...ready, installed: false, message: "not installed" })).toBe("not installed");
    expect(statusText({ ...ready, signed_in: false, message: "Sign in." })).toBe("Claude Code found at /opt/claude/bin/claude. Sign in.");
  });
});
