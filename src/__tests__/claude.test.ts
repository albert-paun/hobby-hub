import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AiEvent, Suggestion, Target } from "../api";
import { books, progressView } from "./fixtures";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({
  invoke,
  Channel: class<T> {
    onmessage: (msg: T) => void = () => {};
  },
}));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn(() => Promise.resolve()) }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn(() => Promise.resolve(null)) }));

import { renderMarkdown } from "../ui/markdown";
import { renderReading } from "../views/reading";
import { GIT_HINT, renderUnderstand } from "../views/understand";

type Channel = { onmessage: (e: AiEvent) => void };
const flush = () => new Promise((r) => setTimeout(r, 0));
const click = (el: Element | null) => (el as HTMLButtonElement).click();

let root: HTMLElement;
beforeEach(() => {
  invoke.mockReset();
  document.body.innerHTML = "";
  root = document.createElement("main");
  document.body.append(root);
});

describe("markdown", () => {
  it("renders markdown and strips scripts and event handlers", () => {
    const html = renderMarkdown("## Hi\n\n**bold** <script>alert(1)</script><img src=x onerror=alert(1)>");
    expect(html).toContain("<h2>Hi</h2>");
    expect(html).toContain("<strong>bold</strong>");
    expect(html).not.toContain("<script");
    expect(html).not.toContain("onerror");
  });
});

describe("understand", () => {
  const target: Target = { id: 7, kind: "folder", cwd: "/p", label: "/p", file: null, session_id: null, note: null };
  const enter = (el: Element, shiftKey = false) =>
    el.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", shiftKey, bubbles: true, cancelable: true }));
  const chip = (label: string) => [...root.querySelectorAll<HTMLButtonElement>(".chip")].find((c) => c.textContent === label)!;
  async function openFolder() {
    await renderUnderstand(root);
    root.querySelector<HTMLInputElement>(".target-path")!.value = "/p";
    click(root.querySelector(".load"));
    await flush();
  }

  it("opens a target into a chat and streams Claude's reply after thinking dots", async () => {
    let release = () => {};
    let channel: Channel | null = null;
    invoke.mockImplementation(async (cmd: string, args: Record<string, unknown>) => {
      if (cmd === "understand_prepare") return target;
      if (cmd === "understand_ask") {
        channel = args.onEvent as Channel;
        await new Promise<void>((r) => (release = r));
        channel.onmessage({ kind: "done", ok: true, exit_code: 0, stderr_tail: "" });
        return null;
      }
      throw new Error(`unexpected ${cmd}`);
    });
    await openFolder();
    expect(invoke).toHaveBeenCalledWith("understand_prepare", { input: { kind: "folder", path: "/p" }, runId: expect.any(String) });
    expect(root.querySelector<HTMLElement>(".understand-picker")!.hidden).toBe(true);
    expect(root.querySelector(".target-label")?.textContent).toBe("/p");
    expect(root.querySelector(".chat-log")?.getAttribute("role")).toBe("log");
    expect(root.querySelector(".msg.claude .msg-body")?.textContent).toContain("Loaded /p. What would you like to do?");
    expect([...root.querySelectorAll(".composer-dock .chip")].map((c) => c.textContent)).toEqual([
      "Explain how it works",
      "Quiz me",
      "Check my understanding",
    ]);
    // The chips sit above the input, not in a message that scrolls away.
    expect(root.querySelector(".chat-log .chip")).toBeNull();
    click(chip("Explain how it works"));
    await flush();
    expect(invoke.mock.calls[1][1]).toMatchObject({ targetId: 7, mode: "explain", text: "" });
    expect(root.querySelector(".msg.user .bubble")?.textContent).toBe("Explain how it works");
    const reply = [...root.querySelectorAll(".msg.claude")].at(-1)!;
    expect(reply.querySelector(".msg-name")?.textContent).toBe("Claude");
    expect(reply.querySelectorAll(".thinking span")).toHaveLength(3);
    const send = root.querySelector<HTMLButtonElement>(".send")!;
    expect(send.textContent).toBe("Stop");
    expect(chip("Quiz me").disabled).toBe(true);
    channel!.onmessage({ kind: "progress", line: "  " });
    expect(reply.querySelector<HTMLElement>(".activity")!.hidden).toBe(true);
    channel!.onmessage({ kind: "progress", line: "Reading src/main.rs" });
    expect(reply.querySelector<HTMLElement>(".activity")!.hidden).toBe(false);
    expect(reply.querySelector(".activity-text")?.textContent).toBe("Reading src/main.rs");
    channel!.onmessage({ kind: "text", line: "## Overview" });
    channel!.onmessage({ kind: "text", line: "A **word counter**. <script>alert(1)</script>" });
    expect(reply.querySelector(".thinking")).toBeNull();
    expect(reply.querySelector("h2")?.textContent).toBe("Overview");
    expect(reply.querySelector("strong")?.textContent).toBe("word counter");
    expect(reply.innerHTML).not.toContain("<script");
    release();
    await flush();
    expect(send.textContent).toBe("Send");
    expect(chip("Quiz me").disabled).toBe(false);
    expect(reply.querySelector(".activity")).toBeNull();
    expect(reply.querySelector(".copy")).not.toBeNull();
  });

  it("sends with Enter, keeps Shift+Enter for a new line and uses check mode from its chip", async () => {
    invoke.mockImplementation(async (cmd: string) => (cmd === "understand_prepare" ? target : null));
    await openFolder();
    const input = root.querySelector<HTMLTextAreaElement>(".composer-input")!;
    input.value = "line one";
    expect(enter(input, true)).toBe(true);
    expect(invoke).toHaveBeenCalledTimes(1);
    input.value = "  why a loop?  ";
    expect(enter(input)).toBe(false);
    await flush();
    expect(invoke.mock.calls[1]).toEqual(["understand_ask", expect.objectContaining({ targetId: 7, mode: "ask", text: "why a loop?" })]);
    expect([...root.querySelectorAll(".msg.user .bubble")].map((b) => b.textContent)).toEqual(["why a loop?"]);
    expect(input.value).toBe("");
    click(chip("Check my understanding"));
    expect(root.querySelector<HTMLElement>(".composer-mode")!.hidden).toBe(false);
    expect(root.querySelector(".composer-mode-label")?.textContent).toBe("Checking your understanding");
    expect(input.placeholder).toBe("Explain it back in your own words");
    input.value = "It counts words.";
    enter(input);
    await flush();
    expect(invoke.mock.calls[2][1]).toMatchObject({ mode: "check", text: "It counts words." });
    expect(root.querySelector<HTMLElement>(".composer-mode")!.hidden).toBe(true);
    input.value = "next";
    enter(input);
    await flush();
    expect(invoke.mock.calls[3][1]).toMatchObject({ mode: "ask", text: "next" });
  });

  it("stops only the running turn and opens answer links in the browser", async () => {
    const { openUrl } = await import("@tauri-apps/plugin-opener");
    let release = () => {};
    invoke.mockImplementation(async (cmd: string, args: Record<string, unknown>) => {
      if (cmd === "understand_prepare") return { ...target, note: "Could not update it, so this is the copy cloned earlier." };
      if (cmd === "understand_ask") {
        (args.onEvent as Channel).onmessage({ kind: "text", line: "See [the docs](https://docs.rs/x) and [main](src/main.rs)." });
        await new Promise<void>((r) => (release = r));
        throw new Error("Claude Code exited with Some(-9)");
      }
      return null;
    });
    await openFolder();
    expect(root.querySelector(".target-note")?.textContent).toContain("copy cloned earlier");
    click(chip("Quiz me"));
    await flush();
    const askRun = invoke.mock.calls[1][1].runId as string;
    expect(askRun).not.toBe(invoke.mock.calls[0][1].runId);
    click(root.querySelector(".send"));
    expect(invoke).toHaveBeenLastCalledWith("ai_cancel", { runId: askRun });
    const links = root.querySelectorAll<HTMLAnchorElement>(".msg.claude a");
    const external = new MouseEvent("click", { bubbles: true, cancelable: true });
    links[0].dispatchEvent(external);
    expect(external.defaultPrevented).toBe(true);
    expect(openUrl).toHaveBeenCalledWith("https://docs.rs/x");
    const relative = new MouseEvent("click", { bubbles: true, cancelable: true });
    links[1].dispatchEvent(relative);
    expect(relative.defaultPrevented).toBe(true);
    expect(openUrl).toHaveBeenCalledTimes(1);
    release();
    await flush();
    const reply = [...root.querySelectorAll(".msg.claude")].at(-1)!;
    expect(reply.querySelector(".msg-status")?.textContent).toBe("Stopped.");
    expect(root.querySelector(".chat-log .chat-note.error")).toBeNull();
  });

  it("shows Claude errors as a note in the log", async () => {
    invoke.mockImplementation(async (cmd: string) => {
      if (cmd === "understand_prepare") return target;
      throw "Claude Code is not signed in. Open Terminal, run claude, sign in, then try again.";
    });
    await openFolder();
    click(chip("Quiz me"));
    await flush();
    const note = root.querySelector<HTMLElement>(".chat-log .chat-note.error")!;
    expect(note.getAttribute("role")).toBe("alert");
    expect(note.textContent).toBe("Claude Code is not signed in. Open Terminal, run claude, sign in, then try again.");
    expect(root.querySelectorAll(".msg.claude")).toHaveLength(1);
    expect(root.querySelector<HTMLButtonElement>(".send")!.textContent).toBe("Send");
  });

  it("starts a new conversation with a fresh target", async () => {
    let id = 7;
    invoke.mockImplementation(async (cmd: string) => (cmd === "understand_prepare" ? { ...target, id: id++ } : null));
    await openFolder();
    const input = root.querySelector<HTMLTextAreaElement>(".composer-input")!;
    input.value = "hello";
    enter(input);
    await flush();
    click(root.querySelector(".new-conversation"));
    await flush();
    expect(invoke.mock.calls[2]).toEqual(["understand_prepare", { input: { kind: "folder", path: "/p" }, runId: expect.any(String) }]);
    expect(root.querySelectorAll(".msg.user")).toHaveLength(0);
    input.value = "again";
    enter(input);
    await flush();
    expect(invoke.mock.calls[3][1]).toMatchObject({ targetId: 8 });
    click(root.querySelector(".change"));
    expect(root.querySelector<HTMLElement>(".understand-picker")!.hidden).toBe(false);
  });

  it("shows clone failures verbatim in the picker", async () => {
    invoke.mockRejectedValue("git clone failed:\nfatal: could not read from remote repository");
    await renderUnderstand(root);
    click(root.querySelector('.target-kind [data-kind="git"]'));
    expect(root.querySelector(".target-hint")?.textContent).toBe(GIT_HINT);
    root.querySelector<HTMLInputElement>(".target-path")!.value = "https://git.example.com/team/foo.git";
    click(root.querySelector(".load"));
    await flush();
    expect(invoke).toHaveBeenCalledWith("understand_prepare", {
      input: { kind: "git", url: "https://git.example.com/team/foo.git" },
      runId: expect.any(String),
    });
    const error = root.querySelector<HTMLElement>(".understand-picker .chat-note.error")!;
    expect(error.hidden).toBe(false);
    expect(error.getAttribute("role")).toBe("alert");
    expect(error.textContent).toContain("fatal: could not read from remote repository");
  });

  it("fills the path from the native picker", async () => {
    const { open } = await import("@tauri-apps/plugin-dialog");
    vi.mocked(open).mockResolvedValueOnce("/home/me/project");
    await renderUnderstand(root);
    click(root.querySelector(".choose"));
    await flush();
    expect(open).toHaveBeenCalledWith({ directory: true, multiple: false });
    expect(root.querySelector<HTMLInputElement>(".target-path")!.value).toBe("/home/me/project");
    click(root.querySelector('.target-kind [data-kind="file"]'));
    expect(root.querySelector(".choose")?.textContent).toBe("Choose file…");
    vi.mocked(open).mockResolvedValueOnce(null);
    click(root.querySelector(".choose"));
    await flush();
    expect(open).toHaveBeenLastCalledWith({ directory: false, multiple: false });
    expect(root.querySelector<HTMLInputElement>(".target-path")!.value).toBe("/home/me/project");
  });
});

describe("reading suggestions", () => {
  const found: Suggestion[] = [
    {
      title: "The Man Who Solved the Market",
      author: "Gregory Zuckerman",
      score: 4.18,
      source_url: "https://www.goodreads.com/book/show/43889703",
      score_source: "web search snippet",
      why: "A quant-finance story.",
    },
    { title: "Exactly Four", author: "X", score: 4.0, source_url: "https://www.goodreads.com/book/show/2", score_source: "goodreads page", why: "" },
    { title: "Low", author: "Y", score: 3.9, source_url: "https://www.goodreads.com/book/show/3", score_source: "goodreads page", why: "" },
  ];

  it("renders only suggestions above 4.0 with score and source link, and adds one", async () => {
    invoke.mockImplementation(async (cmd: string, args: Record<string, unknown>) => {
      if (cmd === "get_books") return books;
      if (cmd === "get_progress") return progressView();
      if (cmd === "suggest_books") {
        (args.onEvent as Channel).onmessage({ kind: "progress", line: "Searching the web: books like Bad Blood" });
        return found;
      }
      if (cmd === "add_book") return progressView();
      throw new Error(`unexpected ${cmd}`);
    });
    await renderReading(root);
    click(root.querySelector(".more-suggestions"));
    await flush();
    const cards = [...root.querySelectorAll(".suggestion")];
    expect(cards).toHaveLength(1);
    expect(cards[0].textContent).toContain("The Man Who Solved the Market");
    const link = cards[0].querySelector<HTMLAnchorElement>("a.goodreads.score")!;
    expect(link.textContent).toBe("Goodreads 4.18");
    expect(link.getAttribute("href")).toBe(found[0].source_url);
    expect(cards[0].querySelector(".score-source")?.textContent).toBe("Score from a Goodreads search snippet");
    expect(root.textContent).not.toContain("Exactly Four");
    expect(root.textContent).not.toContain("Goodreads 3.90");
    click(cards[0].querySelector(".add-book"));
    await flush();
    expect(invoke).toHaveBeenCalledWith("add_book", { suggestion: found[0] });
    expect(cards[0].querySelector(".add-book")?.textContent).toBe("Added");
  });

  it("names the snippet source once when every suggestion shares it", async () => {
    const both = [found[0], { ...found[0], title: "The Big Short", source_url: "https://www.goodreads.com/book/show/9" }];
    invoke.mockImplementation(async (cmd: string) => {
      if (cmd === "get_books") return books;
      if (cmd === "get_progress") return progressView();
      if (cmd === "suggest_books") return both;
      throw new Error(`unexpected ${cmd}`);
    });
    await renderReading(root);
    click(root.querySelector(".more-suggestions"));
    await flush();
    expect(root.querySelectorAll(".suggestion")).toHaveLength(2);
    expect(root.querySelectorAll(".suggestion .score-source")).toHaveLength(0);
    expect([...root.querySelectorAll(".suggestions > .score-source")].map((p) => p.textContent)).toEqual([
      "Scores from Goodreads search snippets",
    ]);
  });
  it("says so when nothing passes the filter", async () => {
    invoke.mockImplementation(async (cmd: string) => {
      if (cmd === "get_books") return books;
      if (cmd === "get_progress") return progressView();
      if (cmd === "suggest_books") return found.slice(1);
      throw new Error(`unexpected ${cmd}`);
    });
    await renderReading(root);
    click(root.querySelector(".more-suggestions"));
    await flush();
    expect(root.querySelectorAll(".suggestion")).toHaveLength(0);
    expect(root.querySelector(".suggestions .empty")?.textContent).toContain("above 4.0");
  });
});
