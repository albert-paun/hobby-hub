import {
  api,
  MIN_GOODREADS_AVG,
  PROGRESS_EVENT,
  isSnippetSource,
  type Book,

  type ProgressView,
  type Suggestion,
} from "../api";
import { clear, errorText, h } from "../ui/dom";
import { check } from "../ui/icons";

/** Names for common language codes; any other code shows as itself. */
export const LANGUAGE_NAMES: Record<string, string> = {
  ar: "Arabic",
  de: "German",
  es: "Spanish",
  fr: "French",
  it: "Italian",
  ja: "Japanese",
  ko: "Korean",
  nl: "Dutch",
  pl: "Polish",
  pt: "Portuguese",
  ru: "Russian",
  sv: "Swedish",
  tr: "Turkish",
  uk: "Ukrainian",
  zh: "Chinese",
};
export const languageName = (code: string): string => LANGUAGE_NAMES[code] ?? code;
export const NO_LANGUAGES = "Add the languages you are learning in Settings to see graded readers.";

export function aboveThreshold<T extends { goodreads_avg: number }>(items: T[]): T[] {
  return items.filter((b) => b.goodreads_avg > MIN_GOODREADS_AVG);
}

const SNIPPET_LABEL = "Score from a Goodreads search snippet";

const scoreText = (score: number) => `Goodreads ${score.toFixed(2)}`;

function snippetNote(source: string): HTMLElement | null {
  return isSnippetSource(source) ? h("p", { class: "score-source" }, SNIPPET_LABEL) : null;
}

function goodreadsLink(url: string, status: HTMLElement, label: string, extraClass = ""): HTMLElement {
  return h(
    "a",
    {
      href: url,
      class: `goodreads${extraClass}`,
      onclick: (ev: Event) => {
        ev.preventDefault();
        api.openLink(url).catch((e) => (status.textContent = errorText(e)));
      },
    },
    label,
  );
}

export async function renderReading(root: HTMLElement): Promise<void> {
  const [library, initial, settings] = await Promise.all([api.getBooks(), api.getProgress(), api.getSettings().catch(() => null)]);
  const languages = settings?.profile.languages ?? [];
  const seedBooks = library.books;
  // Seed list plus books added from suggestions, never anything at or below 4.0.
  const shelfBooks = (view: ProgressView) => {
    const ids = new Set(seedBooks.map((b) => b.id));
    return aboveThreshold([...seedBooks, ...view.progress.added_books.filter((b) => !ids.has(b.id))]);
  };
  const readers = aboveThreshold(library.graded_readers);
  const status = h("p", { class: "status", role: "status" });
  const shelf = h("div", { class: "card-grid books" });
  const graded = h("section", { class: "graded" });

  const bookCard = (b: Book, view: ProgressView) => {
    const done = b.already_read || view.progress.finished_books.includes(b.id);
    const action = b.already_read
      ? h("span", { class: "read-badge" }, check(14), "Read")
      : h(
          "button",
          {
            class: `btn btn-quiet read-toggle${done ? " is-done" : ""}`,
            "aria-pressed": String(done),
            onclick: () => api.setBookFinished(b.id, !done).catch((e) => (status.textContent = errorText(e))),
          },
          ...(done ? [check(14), "Read"] : ["Mark as read"]),
        );
    return h(
      "article",
      { class: `card book${done ? " is-done" : ""}`, "data-id": b.id },
      h("h3", {}, b.title),
      h("p", { class: "author" }, b.author),
      b.why ? h("p", { class: "blurb" }, b.why) : null,
      snippetNote(b.score_source),
      h("div", { class: "card-actions" }, goodreadsLink(b.goodreads_url, status, scoreText(b.goodreads_avg), " score"), h("span", { class: "spacer" }), action),
    );
  };

  const drawGraded = (view: ProgressView) => {
    clear(graded);
    const currentId = view.progress.current_graded;
    const current = readers.find((r) => r.id === currentId);
    graded.append(
      h("h2", {}, "Graded readers"),
      h(
        "p",
        { class: "reading-now" },
        h("span", { class: "muted" }, "Reading now: "),
        current
          ? [
              h("strong", {}, current.title),
              " ",
              h(
                "button",
                { class: "btn btn-quiet put-down", onclick: () => api.setCurrentGraded(null).catch((e) => (status.textContent = errorText(e))) },
                "Put it down",
              ),
            ]
          : h("span", { class: "muted" }, "nothing yet, pick one below"),
      ),
      ...(languages.length ? [] : [h("p", { class: "muted no-languages" }, NO_LANGUAGES)]),
      ...languages.map((lang) =>
        h(
          "div",
          { class: "graded-shelf", "data-lang": lang },
          h("h3", {}, languageName(lang)),
          readers.some((r) => r.language === lang) ? null : h("p", { class: "muted" }, `No graded readers for ${languageName(lang)} yet.`),
          h(
            "ul",
            { class: "graded-list" },
            readers
              .filter((r) => r.language === lang)
              .map((r) =>
                h(
                  "li",
                  { class: r.id === currentId ? "active" : "" },
                  h("div", { class: "graded-text" }, h("span", { class: "graded-title" }, r.title), h("span", { class: "graded-meta" }, `${r.author} · ${r.level}`)),
                  goodreadsLink(r.goodreads_url, status, scoreText(r.goodreads_avg), " score"),
                  r.id === currentId
                    ? h("span", { class: "read-badge" }, "Reading now")
                    : h(
                        "button",
                        { class: "btn btn-quiet", onclick: () => api.setCurrentGraded(r.id).catch((e) => (status.textContent = errorText(e))) },
                        "Read this one",
                      ),
                ),
              ),
          ),
        ),
      ),
    );
  };

  const draw = (view: ProgressView) => {
    clear(shelf);
    shelf.append(...shelfBooks(view).map((b) => bookCard(b, view)));
    drawGraded(view);
  };
  draw(initial);

  const onProgress = (ev: Event) => {
    if (!shelf.isConnected) return window.removeEventListener(PROGRESS_EVENT, onProgress);
    draw((ev as CustomEvent<ProgressView>).detail);
  };
  window.addEventListener(PROGRESS_EVENT, onProgress);

  const suggestions = h("section", { class: "suggestions", hidden: true });
  const suggestionCard = (s: Suggestion, noteOnCard: boolean) => {
    const add = h(
      "button",
      {
        class: "btn add-book",
        onclick: () => {
          add.disabled = true;
          api
            .addBook(s)
            .then(() => add.replaceChildren(check(14), "Added"))
            .catch((e) => {
              add.disabled = false;
              status.textContent = errorText(e);
            });
        },
      },
      "Add to my list",
    );
    return h(
      "article",
      { class: "card book suggestion" },
      h("h3", {}, s.title),
      h("p", { class: "author" }, s.author),
      s.why ? h("p", { class: "blurb" }, s.why) : null,
      noteOnCard ? snippetNote(s.score_source) : null,
      h("div", { class: "card-actions" }, goodreadsLink(s.source_url, status, scoreText(s.score), " score"), h("span", { class: "spacer" }), add),
    );
  };

  const showSuggestions = (found: Suggestion[]) => {
    const passing = found.filter((s) => s.score > MIN_GOODREADS_AVG);
    // When every score came from a search snippet, say so once above the grid.
    const allSnippets = passing.length > 1 && passing.every((s) => isSnippetSource(s.score_source));
    clear(suggestions);
    suggestions.hidden = false;
    suggestions.append(
      h("h2", {}, "Suggestions"),
      ...(allSnippets ? [h("p", { class: "score-source" }, "Scores from Goodreads search snippets")] : []),
      passing.length
        ? h("div", { class: "card-grid books" }, passing.map((s) => suggestionCard(s, !allSnippets)))
        : h("p", { class: "muted empty" }, "None of the books Claude found passed the Goodreads check (above 4.0). Try again later."),
    );
  };
  const more = h(
    "button",
    {
      class: "btn btn-primary more-suggestions",
      onclick: () => {
        more.disabled = true;
        status.textContent = "Claude is searching Goodreads for books you would like. This can take a few minutes…";
        api
          .suggestBooks((e) => {
            if (e.kind === "progress") status.textContent = `Claude is searching… ${e.line}`;
          })
          .then((found) => {
            status.textContent = "";
            showSuggestions(found);
          })
          .catch((e) => (status.textContent = errorText(e)))
          .finally(() => (more.disabled = false));
      },
    },
    "More suggestions",
  );

  clear(root);
  root.append(
    h("h1", {}, "Reading"),
    h("div", { class: "suggest" }, more, status),
    suggestions,
    h("section", { class: "my-list" }, h("h2", {}, "Your list"), shelf),
    graded,
  );
}
