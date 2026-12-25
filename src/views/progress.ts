// Progress: what the learner has built, their skills, records and months.
// One scroll with plain headings, the most concrete first.
import { api, type Activity, type BuiltEntry, type BuiltKind, type Catalog, type CourseDef, type Journal, type Learning, type ProgressView } from "../api";
import { courseBarText } from "../components/courseCard";
import { fillBar } from "../components/progressBar";
import { courseOf, courseView } from "../courses";
import { journal } from "../journal";
import { courseProgress, learning, loadContentIndex } from "../learning";
import { durationText, eveningDate, monthKey, monthName, monthTitle, shortDate } from "../motivation/calendar";
import { now } from "../motivation/clock";
import { monthStats, monthsWithEvenings } from "../motivation/months";
import { recordRows, records } from "../motivation/records";
import { extraKey, feeds, levelAt, skillRows, type SkillRow } from "../motivation/skills";
import { href } from "../router";
import { clear, errorText, h } from "../ui/dom";
import { check, chevronDown, circle, ellipsis } from "../ui/icons";

const KIND_LABELS: Partial<Record<BuiltKind, string>> = {
  program: "Program",
  chips: "Chips",
  device: "Repair",
  geolocation: "Geolocation",
  essay: "Essay",
  pull_request: "Pull request",
  setup: "Setup",
  report: "Report",
  notes: "Notes",
};
export const RECORDS_EMPTY = "Records start from your first session with this version.";
export const BUILT_EMPTY = "When you finish an activity, what you made appears here.";

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
/** Shown entries, newest first. */
export function shelf(j: Journal): BuiltEntry[] {
  return j.built.filter((b) => !b.hidden).sort((a, b) => b.created - a.created);
}
const hostOf = (url: string) => {
  try {
    return new URL(url).host || url;
  } catch {
    return url;
  }
};

/**
 * One Built card: title, kind and date, then what was captured, and the
 * learner's photo, link and note. Its own actions redraw it in place.
 */
export function builtCard(start: BuiltEntry, catalog: Catalog, j: Journal): HTMLElement {
  let entry = start;
  const card = h("article", { class: "card built-card", "data-key": entry.key });
  const activity = entry.activity ? catalog.activities.find((a) => a.id === entry.activity) : undefined;
  const ask = activity?.built?.ask ?? null;
  const wantsPhoto = ask === "photo" || entry.kind === "device" || entry.kind === "geolocation";
  const wantsLink = ask === "link" || entry.kind === "pull_request" || entry.kind === "geolocation";
  let mode: "view" | "link" | "note" | "remove" = "view";
  let photo: string | null = null;
  const status = h("p", { class: "card-status", role: "status" });
  const fail = (e: unknown) => (status.textContent = errorText(e));
  const saved = (next: BuiltEntry) => {
    entry = next;
    mode = "view";
    status.textContent = "";
    draw();
  };
  const addPhoto = async () => {
    try {
      const path = await api.pickPhoto();
      if (!path) return;
      saved(await api.builtSetPhoto(entry.key, path));
      loadPhoto();
    } catch (e) {
      fail(e);
    }
  };
  const loadPhoto = () => {
    if (!entry.photo) return;
    void api
      .builtPhoto(entry.key)
      .then((url) => {
        photo = url;
        card.querySelector<HTMLImageElement>(".built-photo")?.setAttribute("src", url);
      })
      .catch(() => {});
  };
  const menu = () => {
    const items: [string, () => void][] = [
      [entry.photo ? "Replace photo" : "Add a photo", () => void addPhoto()],
      [entry.link ? "Change link" : "Add a link", () => ((mode = "link"), draw())],
      [entry.note ? "Change note" : "Add a note", () => ((mode = "note"), draw())],
      ["Remove from Built", () => ((mode = "remove"), draw())],
    ];
    const list = h(
      "div",
      { class: "built-menu", role: "menu" },
      items.map(([label, run]) =>
        h("button", { class: "built-menu-item", role: "menuitem", onclick: () => (close(), run()) }, label),
      ),
    );
    const close = () => {
      list.remove();
      document.removeEventListener("pointerdown", outside, true);
    };
    const outside = (ev: Event) => {
      if (!list.contains(ev.target as Node)) close();
    };
    document.addEventListener("pointerdown", outside, true);
    card.append(list);
  };
  const editor = (): HTMLElement => {
    if (mode === "remove") {
      return h(
        "p",
        { class: "built-confirm" },
        `Remove ${entry.title} from Built?`,
        h(
          "button",
          {
            class: "btn",
            onclick: async () => {
              try {
                await api.builtHide(entry.key);
                card.remove();
              } catch (e) {
                fail(e);
              }
            },
          },
          "Remove",
        ),
        h("button", { class: "btn btn-quiet", onclick: () => ((mode = "view"), draw()) }, "Cancel"),
      );
    }
    const isLink = mode === "link";
    const input = isLink
      ? h("input", { type: "url", class: "built-input", value: entry.link ?? "", placeholder: "https://example.com/", "aria-label": "Link" })
      : h("textarea", { class: "built-input", rows: 3, "aria-label": "Note", maxlength: 500 });
    if (!isLink) (input as HTMLTextAreaElement).value = entry.note ?? "";
    const save = async (ev: Event) => {
      ev.preventDefault();
      const value = input.value.trim();
      try {
        if (isLink) {
          if (value && !value.startsWith("https://")) return void (status.textContent = "Use a link that starts with https://");
          saved(await api.builtSetLink(entry.key, value || null));
        } else {
          saved(await api.builtSetNote(entry.key, value));
        }
      } catch (e) {
        fail(e);
      }
    };
    queueMicrotask(() => input.focus());
    return h(
      "form",
      { class: "built-edit", onsubmit: (ev: Event) => void save(ev) },
      input,
      h("div", { class: "built-edit-actions" }, h("button", { class: "btn", type: "submit" }, "Save"), h("button", { class: "btn btn-quiet", type: "button", onclick: () => ((mode = "view"), draw()) }, "Cancel")),
    );
  };
  const draw = () => {
    clear(card);
    const date = entry.backfilled ? j.backfill_label : shortDate(eveningDate(entry.created));
    const meta = [KIND_LABELS[entry.kind], date, entry.words ? plural(entry.words, "word", "words") : null].filter(Boolean).join(" \u00b7 ");
    const content: (HTMLElement | null)[] = [
      entry.photo ? h("img", { class: "built-photo", alt: `Photo of ${entry.title}`, src: photo }) : null,
      entry.output ? h("pre", { class: "built-output" }, entry.output) : null,
      entry.code
        ? h("details", { class: "built-code" }, h("summary", {}, entry.code.path), h("pre", {}, entry.code.text))
        : null,
      entry.files.length ? h("p", { class: "built-files" }, entry.files.join(" \u00b7 ")) : null,
      entry.excerpt ? excerptView(entry.excerpt) : null,
    ];
    const captured = content.some(Boolean);
    const summary = activity?.built?.summary;
    const actions =
      mode === "view"
        ? h(
            "div",
            { class: "built-actions" },
            wantsPhoto && !entry.photo ? h("button", { class: "btn btn-quiet", onclick: () => void addPhoto() }, "Add a photo") : null,
            wantsLink && !entry.link ? h("button", { class: "btn btn-quiet", onclick: () => ((mode = "link"), draw()) }, "Add a link") : null,
            h("button", { class: "icon-btn built-more", "aria-label": "More", title: "More", "aria-haspopup": "menu", onclick: menu }, ellipsis(16)),
          )
        : editor();
    const parts: (HTMLElement | null)[] = [
      h("header", {}, h("h3", {}, entry.title)),
      h("p", { class: "built-meta" }, meta),
      ...content,
      !captured && summary ? h("p", { class: "built-summary" }, summary) : null,
      entry.link ? h("button", { class: "link-btn built-link", title: `${entry.link} opens in your browser`, onclick: () => void api.openLink(entry.link!) }, hostOf(entry.link)) : null,
      entry.note ? h("p", { class: "built-note" }, entry.note) : null,
      actions,
      status,
    ];
    card.append(...parts.filter((p): p is HTMLElement => !!p));
  };
  draw();
  loadPhoto();
  return card;
}

/** A Built preview shows about this many characters of its notes. */
export const EXCERPT_CHARS = 320;
/** A line cut shorter than this is left out instead. */
const MIN_CUT = 24;
export interface ExcerptLine {
  text: string;
  heading: boolean;
}
const inline = (t: string) =>
  t
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/(\*\*|__)(.+?)\1/g, "$2")
    .replace(/(^|[^\w*])[*_]([^*_\s][^*_]*?)[*_](?=[^\w*]|$)/g, "$1$2")
    .replace(/`([^`]*)`/g, "$1")
    .trim();
/**
 * Notes markdown as plain lines for a Built preview: headings and list
 * items lose their markers, emphasis and links keep their words, wrapped
 * list lines join their item. Cut to EXCERPT_CHARS at a word, with an
 * ellipsis unless the cut ends a sentence.
 */
export function excerptLines(md: string, max = EXCERPT_CHARS): ExcerptLine[] {
  const lines: ExcerptLine[] = [];
  let joinable = false;
  for (const raw of md.split("\n")) {
    if (!raw.trim()) {
      joinable = false;
      continue;
    }
    const heading = /^\s{0,3}#{1,6}\s+(.*)$/.exec(raw);
    const item = /^\s*(?:[-*+]|\d+[.)])\s+(.*)$/.exec(raw);
    if (heading) {
      lines.push({ text: inline(heading[1].replace(/\s#+\s*$/, "")), heading: true });
      joinable = false;
    } else if (item) {
      lines.push({ text: inline(item[1]), heading: false });
      joinable = true;
    } else if (joinable) {
      const last = lines[lines.length - 1];
      last.text = `${last.text} ${inline(raw)}`.trim();
    } else {
      lines.push({ text: inline(raw.replace(/^\s*>\s?/, "")), heading: false });
      joinable = true;
    }
  }
  const out: ExcerptLine[] = [];
  let left = max;
  for (const line of lines.filter((l) => l.text)) {
    if (left <= 0) break;
    if (line.text.length <= left) {
      out.push(line);
      left -= line.text.length;
      continue;
    }
    const cut = line.text.slice(0, left).replace(/\s+\S*$/, "").replace(/[\s,;:\u2013\u2014-]+$/, "");
    // A stub ("O…") reads as a glitch: the preview ends on the line before.
    if (cut.length >= MIN_CUT || !out.length) out.push({ ...line, text: /[.!?]$/.test(cut) ? cut : `${cut}\u2026` });
    break;
  }
  // A stored cut ("roofs.…") keeps its stop only.
  const last = out[out.length - 1];
  if (last) last.text = last.text.replace(/([.!?])\u2026$/, "$1");
  return out;
}
function excerptView(md: string): HTMLElement | null {
  const lines = excerptLines(md);
  if (!lines.length) return null;
  return h(
    "div",
    { class: "built-excerpt" },
    lines.map((l) => h("p", { class: l.heading ? "built-excerpt-head" : "built-excerpt-line" }, l.text)),
  );
}
function stateText(a: Activity, view: ProgressView, l: Learning, index: Parameters<typeof courseProgress>[2]): string {
  if (view.progress.completed.includes(a.id)) return "Finished";
  if (a.id in view.progress.setup_done || l.activities[a.id]) {
    const p = courseProgress(a, l, index);
    return `${p.stepsDone} of ${p.stepsTotal} steps done`;
  }
  return view.unlocked.includes(a.id) ? "Not started" : "Locked";
}

/**
 * What feeds a skill, for its expanded list: each course with a part that
 * feeds it ("The Rust Book · 4 of 21 chapters finished"), then the singles.
 */
function skillEntries(skill: SkillRow["skill"], catalog: Catalog): ({ kind: "course"; course: CourseDef } | { kind: "single"; activity: Activity })[] {
  const fed = catalog.activities.filter((a) => feeds(skill, a));
  const courses = (catalog.courses ?? []).filter((c) => fed.some((a) => courseOf(a, catalog)?.id === c.id));
  return [
    ...courses.map((course) => ({ kind: "course" as const, course })),
    ...fed.filter((a) => !courseOf(a, catalog)).map((activity) => ({ kind: "single" as const, activity })),
  ];
}
/** A started skill: one line that expands in place to every level and its activities. */
function skillRowView(row: SkillRow, catalog: Catalog, view: ProgressView, l: Learning, index: Parameters<typeof courseProgress>[2]): HTMLElement {
  const { skill } = row;
  const detail = h("div", { class: "progress-skill-detail", hidden: true });
  const chevron = h("span", { class: "progress-skill-chevron", "aria-hidden": "true" }, chevronDown(14));
  const toggle = h(
    "button",
    { class: "progress-skill-summary", "aria-expanded": "false", title: `Every ${skill.title} level` },
    h("span", { class: "progress-skill-name" }, skill.title),
    h("span", { class: "progress-skill-level" }, row.level > 0 ? `Level ${row.level}` : ""),
    fillBar(row.fraction, row.distance ?? `${skill.title} level ${row.level}`),
    h("span", { class: "progress-skill-distance" }, row.distance ?? ""),
    h("span", { class: "progress-skill-can" }, row.can ? `Level ${row.level + 1}: ${row.can}` : ""),
    chevron,
  );
  toggle.addEventListener("click", () => {
    const open = detail.hidden;
    detail.hidden = !open;
    toggle.setAttribute("aria-expanded", String(open));
    if (!open || detail.childElementCount) return;
    const computed = levelAt(skill, row.units);
    detail.append(
      h(
        "ol",
        { class: "skill-levels" },
        skill.levels.map((lv, i) => {
          const n = i + 1;
          const state = n <= Math.max(row.level, computed) ? "reached" : n === row.level + 1 ? "next" : "later";
          return h("li", { class: `skill-level-row ${state}` }, state === "reached" ? check(14) : circle(14), h("span", {}, `Level ${n}`), h("span", { class: "muted" }, lv.can));
        }),
      ),
      h(
        "ul",
        { class: "skill-activities" },
        skillEntries(skill, catalog).map((e) =>
          e.kind === "course"
            ? h(
                "li",
                { class: "skill-course" },
                h("a", { href: href(e.course.section, e.course.id) }, e.course.title),
                h("span", { class: "muted" }, courseBarText(courseView(e.course, catalog, view, l))),
              )
            : h("li", {}, h("span", {}, e.activity.title), h("span", { class: "muted" }, stateText(e.activity, view, l, index))),
        ),
      ),
    );
  });
  return h("li", { class: "progress-skill" }, toggle, detail);
}

/** "December so far", "November", or "November 2025" for another year. */
export function monthLabel(key: string, today: string): string {
  if (key === monthKey(today)) return `${monthName(key)} so far`;
  return key.slice(0, 4) === today.slice(0, 4) ? monthName(key) : monthTitle(key);
}

export async function renderProgress(root: HTMLElement): Promise<void> {
  const [catalog, view, , index, j] = await Promise.all([api.getCatalog(), api.getProgress(), learning.load(), loadContentIndex(), journal.fresh()]);
  const l = learning.get();
  const today = eveningDate(now());
  const sections: HTMLElement[] = [];

  const items = shelf(j);
  const ideas = catalog.activities.flatMap((a) => (a.extras ?? []).filter((e) => e.kind === "idea" && j.extras[extraKey(a, e.id)]?.revealed));
  sections.push(
    h(
      "section",
      { class: "progress-section built" },
      h("h2", {}, "Built"),
      items.length ? h("div", { class: "built-grid" }, items.map((b) => builtCard(b, catalog, j))) : h("p", { class: "muted" }, BUILT_EMPTY),
      ideas.length
        ? h(
            "p",
            { class: "built-ideas" },
            h("span", { class: "muted" }, "Ideas you can build now: "),
            ideas.flatMap((e, i) => [i > 0 ? " \u00b7 " : null, h("span", { title: e.text }, e.title)]),
          )
        : null,
    ),
  );

  const rows = skillRows(catalog, { learning: l, view, journal: j });
  if (rows.length) {
    const started = rows.filter((r) => r.started);
    const later = rows.filter((r) => !r.started);
    sections.push(
      h(
        "section",
        { class: "progress-section skills" },
        h("h2", {}, "Skills"),
        started.length ? h("ul", { class: "skill-list" }, started.map((r) => skillRowView(r, catalog, view, l, index))) : null,
        later.length ? h("p", { class: "skills-later" }, `Not started: ${later.map((r) => r.skill.title).join(", ")}`) : null,
      ),
    );
  }

  const recs = recordRows(records(j.sessions));
  sections.push(
    h(
      "section",
      { class: "progress-section records" },
      h("h2", {}, "Records"),
      recs.length
        ? h(
            "dl",
            { class: "record-list" },
            recs.map(([label, value]) => h("div", { class: "record" }, h("dt", {}, label), h("dd", {}, value))),
          )
        : h("p", { class: "muted" }, RECORDS_EMPTY),
    ),
  );

  const months = monthsWithEvenings(j);
  if (months.length) {
    sections.push(
      h(
        "section",
        { class: "progress-section months" },
        h("h2", {}, "Months"),
        h(
          "ul",
          { class: "month-list" },
          months.map((key) => {
            const m = monthStats(j, key);
            const parts = [plural(m.evenings, "evening", "evenings"), m.minutes ? durationText(m.minutes) : null, m.steps ? plural(m.steps, "step", "steps") : null, m.built ? `${m.built} built` : null];
            return h(
              "li",
              { class: "month-row", "data-month": key },
              h("span", { class: "month-name" }, monthLabel(key, today)),
              h("span", { class: "month-stats" }, parts.filter(Boolean).join(" \u00b7 ")),
              h("a", { class: "btn btn-quiet", href: href("progress", key) }, `See ${monthName(key)}`),
            );
          }),
        ),
      ),
    );
  }
  clear(root);
  root.append(h("div", { class: "progress-page" }, h("h1", {}, "Progress"), ...sections));
}
