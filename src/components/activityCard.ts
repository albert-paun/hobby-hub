import { api, LEVEL_LABELS, type Activity, type Catalog, type ProgressView } from "../api";
import { navigate } from "../router";
import { errorText, h, type Child } from "../ui/dom";
import { check, lock } from "../ui/icons";

/** "Beginner · 1-2 evenings · +30 points", each part kept on one line. */
export function metaLine(activity: Activity): Child[] {
  const parts = [LEVEL_LABELS[activity.level], activity.time, `+${activity.points} points`];
  return parts.flatMap((part, i) => [i > 0 ? " · " : null, h("span", { class: "meta-part" }, part)]);
}

/** "Unlocks when you finish Project 1: Boolean logic", or "Unlocks at 40 points". */
export function lockLabel(activity: Activity, catalog: Catalog, view: ProgressView): string {
  if (activity.after && !view.progress.completed.includes(activity.after)) {
    const before = catalog.activities.find((a) => a.id === activity.after);
    return `Unlocks when you finish ${before?.title ?? activity.after}`;
  }
  return `Unlocks at ${activity.unlock_points} points`;
}
/** One activity: what it is, Start / Continue and Mark done. Locked cards have no buttons. */
export function activityCard(activity: Activity, view: ProgressView, catalog: Catalog): HTMLElement {
  const unlocked = view.unlocked.includes(activity.id);
  const done = view.progress.completed.includes(activity.id);
  const isSetUp = activity.id in view.progress.setup_done;
  const header = [h("h3", {}, activity.title), h("p", { class: "meta" }, metaLine(activity)), h("p", { class: "blurb" }, activity.blurb)];
  if (!unlocked) {
    return h(
      "article",
      { class: "card activity locked", "data-id": activity.id },
      header,
      h("p", { class: "lock" }, lock(), lockLabel(activity, catalog, view)),
    );
  }
  const status = h("p", { class: "card-status", role: "status" });
  const openButton = h(
    "button",
    { class: "btn btn-primary", onclick: () => navigate("workbench", activity.id) },
    isSetUp ? "Continue" : "Start",
  );
  const doneButton = h(
    "button",
    {
      class: `btn btn-quiet done-toggle${done ? " is-done" : ""}`,
      "aria-pressed": done ? "true" : "false",
      onclick: async () => {
        try {
          await api.setActivityDone(activity.id, !done);
        } catch (e) {
          status.textContent = errorText(e);
        }
      },
    },
    done ? [check(), "Done"] : "Mark done",
  );
  return h(
    "article",
    { class: `card activity${done ? " is-done" : ""}`, "data-id": activity.id },
    header,
    h("div", { class: "card-actions" }, openButton, doneButton),
    status,
  );
}
