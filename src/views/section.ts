import { api, PROGRESS_EVENT, type ExtraNotice, type Notice, type SectionId } from "../api";
import { activityCard } from "../components/activityCard";
import { fillBar } from "../components/progressBar";
import { setText, trackKey, trackProgress } from "../motivation/milestone";
import { courseProgress, learning, loadContentIndex } from "../learning";
import { clear, h } from "../ui/dom";
import { externalLink } from "../ui/icons";

/**
 * Rules to read before starting, such as safety, in a box under the title,
 * with the user's own lines and links from Settings added at the end.
 * Links open in the browser.
 */
export function noticeBox(notice: Notice | null | undefined, extras: ExtraNotice[]): HTMLElement | null {
  const items = [...(notice?.items ?? []), ...extras.flatMap((e) => e.items)];
  const links = extras.flatMap((e) => e.links);
  if (!items.length && !links.length) return null;
  const title = notice?.title ?? "Notes";
  return h(
    "aside",
    { class: "section-notice", "aria-label": title },
    h("h2", {}, title),
    h("ul", {}, items.map((item) => h("li", {}, item))),
    links.length
      ? h(
          "p",
          { class: "notice-links" },
          links.map((l) =>
            h(
              "button",
              { class: "btn btn-quiet", title: `${l.url} opens in your browser`, onclick: () => void api.openLink(l.url) },
              externalLink(12),
              l.label || l.url,
            ),
          ),
        )
      : null,
  );
}

/** Shared renderer for every activity section: an optional notice, then cards grouped by track. */
export async function renderSection(root: HTMLElement, section: SectionId): Promise<void> {
  const [catalog, initial, settings, , index] = await Promise.all([
    api.getCatalog(),
    api.getProgress(),
    api.getSettings().catch(() => null),
    learning.load(),
    loadContentIndex(),
  ]);
  const extras = (settings?.local.notices ?? []).filter((n) => n.section === section);
  const info = catalog.sections.find((s) => s.id === section);
  const activities = catalog.activities.filter((a) => a.section === section);
  const tracks = [...new Set(activities.map((a) => a.track))];
  const body = h("div", { class: "tracks" });
  // Course progress for activities that are set up or have learning state.
  const progressOf = (a: (typeof activities)[number], view: typeof initial) =>
    a.id in view.progress.setup_done || learning.activity(a.id) ? courseProgress(a, learning.get(), index) : undefined;
  const draw = (view: typeof initial) => {
    clear(body);
    const sets = trackProgress(catalog, view);
    for (const track of tracks) {
      const set = sets.get(trackKey({ section, track }))!;
      const label = setText(set);
      body.append(
        h(
          "section",
          { class: "track" },
          h("h2", {}, track),
          // The track is a set: how much of it is finished.
          h("span", { class: "track-set" }, label),
          fillBar(set.total > 0 ? set.finished / set.total : 0, `${track}: ${label}`),
          h(
            "div",
            { class: "card-grid" },
            activities.filter((a) => a.track === track).map((a) => activityCard(a, view, catalog, progressOf(a, view))),
          ),
        ),
      );
    }
  };
  draw(initial);
  const onProgress = (ev: Event) => {
    if (!body.isConnected) return window.removeEventListener(PROGRESS_EVENT, onProgress);
    draw((ev as CustomEvent<typeof initial>).detail);
  };
  window.addEventListener(PROGRESS_EVENT, onProgress);
  clear(root);
  const notice = noticeBox(info?.notice, extras);
  root.append(h("h1", {}, info?.title ?? section), ...(notice ? [notice] : []), body);
}
