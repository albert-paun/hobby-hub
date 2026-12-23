import { beforeEach, describe, expect, it, vi } from "vitest";
const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn(() => Promise.resolve()) }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn(() => Promise.resolve(null)) }));
import type { UpdateStatus } from "../api";
import { formatBuild, updateNotice } from "../components/updateNotice";
import { setPendingSave } from "../pendingSaves";
const flush = () => new Promise((r) => setTimeout(r, 0));
const ready = {
  build: 20260512143005,
  version: "0.1.0",
  commit: "abc1234",
  file: "Hobby Hub-20260512143005.zip",
  sha256: "00",
};
function status(over: Partial<UpdateStatus> = {}): UpdateStatus {
  return { current_build: 20260501090000, current_commit: "f84eba1", managed: true, ready: null, ...over };
}
beforeEach(() => {
  invoke.mockReset();
  document.body.replaceChildren();
});
describe("update notice", () => {
  it("formats release build ids", () => {
    expect(formatBuild(20260512143005)).toBe("2026-05-12 14:30 UTC");
    expect(formatBuild(7)).toBe("7");
  });
  it("shows only the build when nothing is published", async () => {
    invoke.mockResolvedValue(status());
    const box = updateNotice();
    await flush();
    expect(invoke).toHaveBeenCalledWith("update_status");
    expect(box.textContent).toBe("Build 2026-05-01 09:00 UTC");
    expect(box.querySelector(".update-restart")).toBeNull();
  });
  it("is empty for builds made outside npm run release", async () => {
    invoke.mockResolvedValue(status({ current_build: 0, managed: false }));
    const box = updateNotice();
    await flush();
    expect(box.childElementCount).toBe(0);
  });
  it("rechecks on focus and offers Restart now", async () => {
    let published = false;
    invoke.mockImplementation(async () => status(published ? { ready } : {}));
    const box = updateNotice();
    await flush();
    expect(box.querySelector(".update-ready")).toBeNull();
    published = true;
    window.dispatchEvent(new Event("focus"));
    await flush();
    expect(box.querySelector(".update-ready")?.textContent).toBe("Update ready");
    expect(box.querySelector(".update-detail")?.textContent).toBe("Build 2026-05-12 14:30 UTC installs when Hobby Hub closes.");
    expect(box.querySelector(".update-restart")?.textContent).toBe("Restart now");
  });
  it("restarts through update_restart and shows a failure", async () => {
    invoke.mockImplementation(async (cmd: string) => {
      if (cmd === "update_status") return status({ ready });
      throw "ready.zip does not match its SHA-256; not installed";
    });
    const box = updateNotice();
    await flush();
    (box.querySelector(".update-restart") as HTMLButtonElement).click();
    expect(box.querySelector(".update-restart")?.textContent).toBe("Restarting…");
    await flush();
    expect(invoke).toHaveBeenCalledWith("update_restart");
    expect(box.querySelector(".update-error")?.textContent).toBe(
      "Update not installed: ready.zip does not match its SHA-256; not installed",
    );
    expect((box.querySelector(".update-restart") as HTMLButtonElement).disabled).toBe(false);
  });

  it("writes pending saves before restarting", async () => {
    const order: string[] = [];
    invoke.mockImplementation(async (cmd: string) => {
      order.push(cmd);
      return cmd === "update_status" ? status({ ready }) : undefined;
    });
    setPendingSave("test", async () => {
      await flush();
      order.push("saved");
      return [];
    });
    const box = updateNotice();
    await flush();
    (box.querySelector(".update-restart") as HTMLButtonElement).click();
    await flush();
    await flush();
    setPendingSave("test", null);
    expect(order).toEqual(["update_status", "saved", "update_restart"]);
  });
  it("does not restart while a save failed, and says which", async () => {
    invoke.mockImplementation(async (cmd: string) => (cmd === "update_status" ? status({ ready }) : undefined));
    setPendingSave("test", async () => [{ path: "activities/rust-book/src/main.rs", reason: "disk full" }]);
    const box = updateNotice();
    await flush();
    (box.querySelector(".update-restart") as HTMLButtonElement).click();
    await flush();
    await flush();
    setPendingSave("test", null);
    expect(invoke).not.toHaveBeenCalledWith("update_restart");
    expect(box.querySelector(".update-error")?.textContent).toBe("Couldn't save main.rs: disk full, so Hobby Hub didn't restart.");
    expect((box.querySelector(".update-restart") as HTMLButtonElement).disabled).toBe(false);
  });
});
