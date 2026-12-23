import { api, type WritingItem } from "../api";
import { randomTopic } from "../data/topics";
import { setPendingSave } from "../pendingSaves";
import { clear, errorText, h } from "../ui/dom";
import { createFindBar, textareaBackend, type FindBar } from "../ui/findBar";
import { check, plus } from "../ui/icons";

export const AUTOSAVE_MS = 800;
/** Reading speed for the "min read" estimate. */
const WORDS_PER_MINUTE = 230;
const MAX_SLUG_LEN = 80;

export function countWords(text: string): number {
  const trimmed = text.trim();
  return trimmed ? trimmed.split(/\s+/).length : 0;
}

/** Same rules as writing::slugify in Rust. */
export function slugify(title: string): string {
  let slug = "";
  for (const c of title.toLowerCase()) {
    if (/^[a-z0-9]$/.test(c)) slug += c;
    else if (slug && !slug.endsWith("-")) slug += "-";
  }
  return slug.slice(0, MAX_SLUG_LEN).replace(/^-+|-+$/g, "");
}

export function composeText(title: string, body: string): string {
  return title.trim() ? `# ${title.trim()}\n\n${body}` : body;
}

export function parseText(text: string): { title: string; body: string } {
  if (!text.startsWith("# ")) return { title: "", body: text };
  const nl = text.indexOf("\n");
  if (nl === -1) return { title: text.slice(2).trim(), body: "" };
  return { title: text.slice(2, nl).trim(), body: text.slice(nl + 1).replace(/^\n/, "") };
}

function uniqueName(base: string, taken: string[]): string {
  if (!taken.includes(base)) return base;
  let n = 2;
  while (taken.includes(`${base}-${n}`)) n++;
  return `${base}-${n}`;
}

export async function renderWriting(root: HTMLElement): Promise<void> {
  let drafts: WritingItem[] = await api.listWriting();
  const ownTopics = (await api.getSettings().catch(() => null))?.profile.writing_topics ?? [];
  let current: string | null = null;
  let finished = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const plural = (n: number) => `${n} ${n === 1 ? "word" : "words"}`;
  const title = h("input", { type: "text", class: "writing-title", placeholder: "Title", "aria-label": "Title" });
  const editor = h("textarea", {
    class: "writing-body",
    spellcheck: "true",
    placeholder: "Start writing",
    "aria-label": "Essay",
  });
  const words = h("span", { class: "word-count" });
  const saveState = h("span", { class: "save-state", role: "status" });
  const draftList = h("ul", { class: "drafts" });
  const finishedButton = h("button", { class: "btn btn-quiet finished-toggle", "aria-pressed": "false" });
  // Delete asks once in place: "Delete this draft?" then Delete or Cancel.
  const deleteButton = h("button", { class: "btn btn-quiet delete-draft", onclick: () => askDelete(true) }, "Delete draft");
  const confirmDelete = h("button", { class: "btn btn-quiet btn-danger confirm-delete", onclick: () => void remove() }, "Delete");
  const cancelDelete = h("button", { class: "btn btn-quiet cancel-delete", onclick: () => askDelete(false) }, "Cancel");
  const deleteConfirm = h("span", { class: "delete-confirm", hidden: true }, "Delete this draft?", confirmDelete, cancelDelete);
  const topicButton = h(
    "button",
    {
      class: "btn btn-quiet topic-button",
      onclick: () => {
        title.value = randomTopic(Math.random, ownTopics);
        updateTopic();
        editor.focus();
      },
    },
    "Suggest a topic",
  );

  const updateCount = () => {
    const n = countWords(editor.value);
    words.textContent = `${plural(n)} · ${Math.max(1, Math.round(n / WORDS_PER_MINUTE))} min read`;
  };
  const updateFinished = () => {
    finishedButton.replaceChildren(...(finished ? [check(14), "Finished"] : ["Mark as finished"]));
    finishedButton.setAttribute("aria-pressed", String(finished));
    finishedButton.classList.toggle("is-done", finished);
    // Finished essays count for points, so only unfinished drafts can go.
    deleteButton.hidden = !current || finished || !deleteConfirm.hidden;
  };
  function askDelete(on: boolean) {
    deleteConfirm.hidden = !on;
    updateFinished();
    (on ? cancelDelete : deleteButton).focus();
  }
  const updateTopic = () => {
    topicButton.hidden = Boolean(title.value || editor.value);
  };
  // The body grows with its text; the canvas scrolls instead of the textarea.
  const fit = () => {
    editor.style.height = "auto";
    editor.style.height = `${editor.scrollHeight}px`;
  };
  const drawDrafts = () => {
    clear(draftList);
    if (!drafts.length) draftList.append(h("li", { class: "muted empty" }, "No drafts yet."));
    for (const d of drafts) {
      draftList.append(
        h(
          "li",
          {},
          h(
            "button",
            { class: `draft${d.name === current ? " active" : ""}`, onclick: () => open(d.name) },
            h("span", { class: "draft-title" }, d.title || "Untitled"),
            h("span", { class: "draft-meta" }, d.finished ? `${plural(d.words)} · Finished` : plural(d.words)),
          ),
        ),
      );
    }
  };

  /** Returns the error when the draft could not be saved. */
  const save = async (): Promise<string | null> => {
    clearTimeout(timer);
    timer = undefined;
    if (!title.value.trim() && !editor.value.trim()) return null;
    if (!current) {
      current = uniqueName(slugify(title.value) || "untitled", drafts.map((d) => d.name));
    }
    try {
      await api.saveWriting(current, composeText(title.value, editor.value));
      saveState.textContent = "Saved";
      drafts = await api.listWriting();
      drawDrafts();
      updateFinished();
      return null;
    } catch (e) {
      saveState.textContent = `Not saved: ${errorText(e)}`;
      return errorText(e);
    }
  };
  const scheduleSave = () => {
    saveState.textContent = "Saving…";
    clearTimeout(timer);
    timer = setTimeout(save, AUTOSAVE_MS);
  };
  // A draft still waiting for its autosave is written before Restart now.
  setPendingSave("writing", async () => {
    const error = timer ? await save() : null;
    return error === null ? [] : [{ path: `${current ?? "draft"}.md`, reason: error }];
  });
  const show = (name: string | null, text: { title: string; body: string }, isFinished: boolean) => {
    current = name;
    finished = isFinished;
    deleteConfirm.hidden = true;
    title.value = text.title;
    editor.value = text.body;
    saveState.textContent = "";
    updateCount();
    updateFinished();
    updateTopic();
    drawDrafts();
    fit();
  };
  const open = async (name: string) => {
    if (timer) await save();
    const parsed = parseText(await api.loadWriting(name));
    show(name, parsed, drafts.find((d) => d.name === name)?.finished ?? false);
  };
  const fresh = async () => {
    if (timer) await save();
    show(null, { title: "", body: "" }, false);
    title.focus();
  };
  const remove = async () => {
    const name = current;
    if (!name) return;
    clearTimeout(timer);
    timer = undefined;
    try {
      await api.deleteWriting(name);
      drafts = await api.listWriting();
      deleteConfirm.hidden = true;
      show(null, { title: "", body: "" }, false);
    } catch (e) {
      deleteConfirm.hidden = true;
      updateFinished();
      saveState.textContent = errorText(e);
    }
  };

  title.addEventListener("input", () => {
    updateTopic();
    scheduleSave();
  });
  editor.addEventListener("input", () => {
    updateCount();
    updateTopic();
    fit();
    scheduleSave();
  });
  finishedButton.addEventListener("click", async () => {
    await save();
    if (!current) {
      saveState.textContent = "Write something first.";
      return;
    }
    try {
      await api.setWritingFinished(current, !finished);
      finished = !finished;
      updateFinished();
      drafts = await api.listWriting();
      drawDrafts();
    } catch (e) {
      saveState.textContent = errorText(e);
    }
  });

  const layout = h(
    "div",
    { class: "writing-layout" },
    h(
      "aside",
      { class: "writing-side" },
      h("h1", {}, "Writing"),
      h("button", { class: "btn new-draft", onclick: () => void fresh() }, plus(14), "New draft"),
      draftList,
    ),
    h(
      "div",
      { class: "writing-canvas" },
      h(
        "div",
        { class: "writing-topline" },
        saveState,
        h("span", { class: "spacer" }),
        words,
        finishedButton,
        deleteButton,
        deleteConfirm,
      ),
      h("div", { class: "writing-column" }, title, topicButton, editor),
    ),
  );

  // Cmd+N starts a new draft while this view is open.
  const onKey = (ev: KeyboardEvent) => {
    if (!layout.isConnected) return window.removeEventListener("keydown", onKey);
    if (ev.metaKey && !ev.shiftKey && !ev.altKey && ev.key.toLowerCase() === "n") {
      ev.preventDefault();
      void fresh();
    }
  };
  window.addEventListener("keydown", onKey);
  // Cmd+F finds in the essay. The listener is on the view's own element, so
  // it goes when the view does.
  let find: FindBar | null = null;
  layout.addEventListener("keydown", (ev) => {
    if (!ev.metaKey || ev.shiftKey || ev.altKey || ev.key.toLowerCase() !== "f") return;
    ev.preventDefault();
    if (find) return find.focus();
    find = createFindBar(layout, textareaBackend(editor), () => {
      find = null;
    });
  });

  updateCount();
  updateFinished();
  updateTopic();
  drawDrafts();
  clear(root);
  root.append(layout);
  fit();
}
