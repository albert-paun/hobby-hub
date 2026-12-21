// A chat surface: message log plus composer dock. User messages sit on the
// right in a filled bubble, Claude's on the left under a "Claude" label.
import { api } from "../api";
import { errorText, h } from "../ui/dom";
import { copy, stop, x } from "../ui/icons";
import { renderMarkdown } from "../ui/markdown";

/** Autoscroll follows new text only while the log is this close to the bottom. */
const STICK_PX = 80;
const MAX_INPUT_PX = 160;
const HINT = "Enter to send · Shift+Enter for a new line";

export interface LiveReply {
  /** One muted line saying what Claude is doing right now. */
  setActivity(text: string): void;
  /** The whole answer so far, as markdown. */
  append(markdownSoFar: string): void;
  done(): void;
  stopped(): void;
  error(message: string): void;
}

export interface ChatOptions {
  onSend(text: string): void;
  onStop(): void;
  placeholder: string;
  /** Called when the mode tag is cleared with its x. */
  onModeClear?(): void;
  /** Shown above the input at all times, e.g. starter chips. */
  actions?: HTMLElement;
}

export interface Chat {
  el: HTMLElement;
  addUser(text: string): void;
  addAssistant(): LiveReply;
  /** A finished Claude-side message that did not come from Claude (e.g. a greeting). */
  addClaude(markdown: string, ...extra: Node[]): HTMLElement;
  addNote(text: string, kind: "info" | "error"): void;
  clear(): void;
  setBusy(on: boolean): void;
  focus(): void;
  /** A tag above the input, e.g. "Checking your understanding"; null removes it. */
  setMode(label: string | null, placeholder?: string): void;
}

export function createChat(opts: ChatOptions): Chat {
  let busy = false;
  let raf = 0;

  const log = h("div", { class: "chat-log", role: "log", "aria-live": "polite" });
  const nearBottom = () => log.scrollHeight - log.scrollTop - log.clientHeight < STICK_PX;
  const scrollToBottom = () => {
    if (raf) return;
    const schedule = window.requestAnimationFrame ?? ((cb: FrameRequestCallback) => window.setTimeout(cb, 16));
    raf = schedule(() => {
      raf = 0;
      log.scrollTop = log.scrollHeight;
    });
  };
  /** Run a change to the log, keeping the view pinned if it was at the bottom. */
  const grow = (change: () => void, force = false) => {
    const stick = force || nearBottom();
    change();
    if (stick) scrollToBottom();
  };

  // Links in Claude's answers open in the browser; following them inside the
  // app would replace the app's own page.
  log.addEventListener("click", (ev) => {
    const link = (ev.target as Element | null)?.closest(".msg.claude a");
    if (!link) return;
    ev.preventDefault();
    const href = link.getAttribute("href") ?? "";
    if (/^(https?:|mailto:)/i.test(href)) api.openLink(href).catch((e) => addNote(errorText(e), "error"));
  });

  const copyButton = (getText: () => string) => {
    const state = h("span", { class: "copy-state", role: "status" });
    const button = h(
      "button",
      {
        class: "btn btn-quiet icon-btn copy",
        title: "Copy",
        "aria-label": "Copy",
        onclick: () => {
          navigator.clipboard
            .writeText(getText())
            .then(() => (state.textContent = "Copied"))
            .catch(() => (state.textContent = "Could not copy"))
            .finally(() => window.setTimeout(() => (state.textContent = ""), 1500));
        },
      },
      copy(14),
    );
    return h("div", { class: "msg-actions" }, button, state);
  };

  const claudeMessage = () => {
    const body = h("div", { class: "msg-body" });
    const el = h("div", { class: "msg claude" }, h("div", { class: "msg-name" }, "Claude"), body);
    return { el, body };
  };

  function addUser(text: string) {
    grow(() => log.append(h("div", { class: "msg user" }, h("div", { class: "bubble" }, text))), true);
  }

  function addClaude(markdown: string, ...extra: Node[]): HTMLElement {
    const { el, body } = claudeMessage();
    body.innerHTML = renderMarkdown(markdown);
    el.append(...extra);
    grow(() => log.append(el));
    return el;
  }

  function addNote(text: string, kind: "info" | "error") {
    const attrs = kind === "error" ? { class: "chat-note error", role: "alert" } : { class: "chat-note" };
    grow(() => log.append(h("p", attrs, text)), true);
  }

  function addAssistant(): LiveReply {
    const { el, body } = claudeMessage();
    const thinking = h("div", { class: "thinking", "aria-label": "Claude is thinking" }, h("span"), h("span"), h("span"));
    const activityText = h("span", { class: "activity-text" });
    const activity = h("div", { class: "activity", hidden: true }, h("span", { class: "spinner", "aria-hidden": "true" }), activityText);
    el.insertBefore(thinking, body);
    el.insertBefore(activity, body);
    let text = "";
    let finished = false;
    grow(() => log.append(el), true);

    const settle = () => {
      finished = true;
      thinking.remove();
      activity.remove();
    };
    const status = (line: string, cls = "msg-status") => grow(() => el.append(h("p", { class: cls }, line)));
    return {
      setActivity(line) {
        if (finished) return;
        thinking.hidden = true;
        grow(() => {
          activityText.textContent = line;
          activity.hidden = false;
        });
      },
      append(md) {
        if (finished) return;
        text = md;
        thinking.remove();
        grow(() => (body.innerHTML = renderMarkdown(md)));
      },
      done() {
        if (finished) return;
        settle();
        if (text.trim()) el.append(copyButton(() => text));
        else status("Claude had nothing to say.");
      },
      stopped() {
        if (finished) return;
        settle();
        status("Stopped.");
        if (text.trim()) el.append(copyButton(() => text));
      },
      error(message) {
        if (finished) return;
        settle();
        if (!text.trim()) el.remove();
        else el.append(copyButton(() => text));
        addNote(message, "error");
      },
    };
  }

  // Composer
  const modeLabel = h("span", { class: "composer-mode-label" });
  const mode = h(
    "div",
    { class: "composer-mode", hidden: true },
    modeLabel,
    h(
      "button",
      {
        class: "btn btn-quiet icon-btn mode-clear",
        title: "Clear",
        "aria-label": "Clear mode",
        onclick: () => {
          setMode(null);
          opts.onModeClear?.();
          input.focus();
        },
      },
      x(14),
    ),
  );
  const input = h("textarea", {
    class: "composer-input",
    rows: 1,
    placeholder: opts.placeholder,
    spellcheck: "true",
    "aria-label": "Message",
  });
  const autosize = () => {
    input.style.height = "auto";
    input.style.height = `${Math.min(input.scrollHeight, MAX_INPUT_PX)}px`;
  };
  const send = h("button", { class: "btn btn-primary send", onclick: () => (busy ? opts.onStop() : submit()) });
  const drawSend = () => {
    send.replaceChildren(...(busy ? [stop(14), "Stop"] : ["Send"]));
    send.classList.toggle("stop", busy);
  };
  function submit() {
    if (busy) return;
    const text = input.value.trim();
    if (!text) return;
    input.value = "";
    autosize();
    opts.onSend(text);
  }
  input.addEventListener("input", autosize);
  input.addEventListener("keydown", (ev) => {
    if (ev.key === "Enter" && !ev.shiftKey && !ev.isComposing) {
      ev.preventDefault();
      submit();
    }
  });
  drawSend();

  function setMode(label: string | null, placeholder?: string) {
    mode.hidden = label === null;
    modeLabel.textContent = label ?? "";
    input.placeholder = label === null ? opts.placeholder : (placeholder ?? opts.placeholder);
  }

  const el = h(
    "div",
    { class: "chat" },
    log,
    h(
      "div",
      { class: "composer-dock" },
      opts.actions ?? null,
      mode,
      h("div", { class: "composer" }, input, send),
      h("p", { class: "composer-hint" }, HINT),
    ),
  );

  return {
    el,
    addUser,
    addAssistant,
    addClaude,
    addNote,
    clear: () => log.replaceChildren(),
    setBusy(on) {
      busy = on;
      drawSend();
    },
    focus: () => input.focus(),
    setMode,
  };
}
