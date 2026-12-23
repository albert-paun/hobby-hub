import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(), Channel: class {} }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));
import { createStatusBar, MESSAGE_MS } from "../workbench/statusBar";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("status bar", () => {
  it("the save slot shows Saved, Saving… and a clickable error until replaced", () => {
    const bar = createStatusBar("/home/me/HobbyHub/activities/demo", () => {});
    const save = bar.el.querySelector<HTMLElement>(".sb-save")!;
    bar.setSaveState({ kind: "clean" });
    expect(save.textContent).toBe("Saved");
    bar.setSaveState({ kind: "saving" });
    expect(save.textContent).toBe("Saving\u2026");
    const onClick = vi.fn();
    bar.setSaveState({ kind: "error", text: "Couldn't save main.rs: disk full", onClick });
    expect(save.classList.contains("error")).toBe(true);
    // Messages do not touch the save slot.
    bar.setMessage("Couldn't show the page");
    vi.advanceTimersByTime(MESSAGE_MS * 2);
    expect(save.textContent).toBe("Couldn't save main.rs: disk full");
    save.querySelector<HTMLElement>(".sb-save-retry")!.click();
    expect(onClick).toHaveBeenCalledTimes(1);
    bar.setSaveState({ kind: "none" });
    expect(save.textContent).toBe("");
    expect(save.classList.contains("error")).toBe(false);
  });

  it("a message sits left of the cursor and clears after 8 s or at the next message", () => {
    const bar = createStatusBar("/home/me/HobbyHub/activities/demo", () => {});
    const kids = [...bar.el.children].map((e) => e.className);
    expect(kids.indexOf("sb-message")).toBe(kids.indexOf("sb-cursor") - 1);
    const message = bar.el.querySelector<HTMLElement>(".sb-message")!;
    bar.setMessage("No such file", true);
    expect(message.textContent).toBe("No such file");
    expect(message.classList.contains("error")).toBe(true);
    vi.advanceTimersByTime(MESSAGE_MS - 1000);
    bar.setMessage("Course page loaded");
    expect(message.textContent).toBe("Course page loaded");
    expect(message.classList.contains("error")).toBe(false);
    // The timer restarts with the new message.
    vi.advanceTimersByTime(MESSAGE_MS - 1);
    expect(message.textContent).toBe("Course page loaded");
    vi.advanceTimersByTime(1);
    expect(message.textContent).toBe("");
  });
  it("shows the folder as display_path resolves it, with the full path in the tooltip", async () => {
    const full = "/home/me/HobbyHub/activities/demo";
    const bar = createStatusBar(full, () => {}, async () => "~/HobbyHub/activities/demo");
    const folder = bar.el.querySelector<HTMLElement>(".sb-folder")!;
    // Nothing until resolved, so the full path never flashes.
    expect(folder.textContent).toBe("");
    await vi.waitFor(() => expect(folder.textContent).toBe("~/HobbyHub/activities/demo"));
    expect(folder.title).toBe(full);
    const failing = createStatusBar(full, () => {}, () => Promise.reject(new Error("no")));
    await vi.waitFor(() => expect(failing.el.querySelector(".sb-folder")!.textContent).toBe(full));
  });
});
