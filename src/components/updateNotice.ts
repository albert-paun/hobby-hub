import { api, type UpdateStatus } from "../api";
import { failureText, savePending } from "../pendingSaves";
import { errorText, h } from "../ui/dom";
/** 20260512143005 -> "2026-05-12 14:30 UTC"; anything else is shown as is. */
export function formatBuild(build: number): string {
  const s = String(build);
  if (!/^\d{14}$/.test(s)) return s;
  return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)} ${s.slice(8, 10)}:${s.slice(10, 12)} UTC`;
}
/**
 * Sidebar block for the local update channel: the running build, and when
 * `npm run release` has published a newer one, "Update ready" with Restart
 * now. Checks at start and whenever the window gains focus; nothing polls.
 */
export function updateNotice(): HTMLElement {
  const box = h("div", { class: "update-notice" });
  let status: UpdateStatus | null = null;
  let restarting = false;
  const draw = (error = "") => {
    box.replaceChildren();
    if (!status) return;
    if (status.ready) {
      const button = h(
        "button",
        { type: "button", class: "btn btn-primary update-restart", disabled: restarting, onclick: () => void restart() },
        restarting ? "Restarting…" : "Restart now",
      );
      box.append(
        h("p", { class: "update-ready", role: "status" }, h("strong", {}, "Update ready")),
        h("p", { class: "update-detail" }, `Build ${formatBuild(status.ready.build)} installs when Hobby Hub closes.`),
        button,
      );
    }
    if (error) box.append(h("p", { class: "update-error", role: "alert" }, error));
    if (status.current_build) box.append(h("p", { class: "build-label" }, `Build ${formatBuild(status.current_build)}`));
  };
  const check = async () => {
    if (restarting) return;
    try {
      status = await api.updateStatus();
      draw();
    } catch {
      // No status means no notice; the app works the same.
    }
  };
  const restart = async () => {
    restarting = true;
    draw();
    try {
      // Unsaved workbench tabs, kept documents and a pending Writing autosave go
      // to disk first; nothing restarts while one of them failed.
      const failed = await savePending();
      if (failed.length > 0) {
        restarting = false;
        draw(`${failureText(failed)}, so Hobby Hub didn't restart.`);
        return;
      }
      await api.updateRestart();
    } catch (e) {
      restarting = false;
      draw(`Update not installed: ${errorText(e)}`);
    }
  };
  void check();
  window.addEventListener("focus", () => void check());
  return box;
}
