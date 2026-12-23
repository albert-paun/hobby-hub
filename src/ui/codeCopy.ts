// Copy buttons on the code blocks of a bundled course page. The button fades
// in on hover or keyboard focus (styles.css, .code-copy) and says Copied for
// a moment after a click.
import { h } from "./dom";
import { check, copy } from "./icons";

/** How long "Copied" or "Couldn't copy" shows. */
export const COPY_FEEDBACK_MS = 1500;
const SHELL = ["language-console", "language-shell", "language-sh", "language-bash"];

/**
 * The text a block's button copies: the code without its final newline.
 * In a shell block with `$ ` prompts, only the prompt lines, without the
 * `$ `, so a pasted `cargo run` runs as it is.
 */
export function copyText(code: Element): string {
  const text = (code.textContent ?? "").replace(/\n$/, "");
  if (!SHELL.some((c) => code.classList.contains(c))) return text;
  const commands = text.split("\n").filter((l) => l.startsWith("$ "));
  return commands.length > 0 ? commands.map((l) => l.slice(2)).join("\n") : text;
}

/** The clipboard API, else a hidden textarea and execCommand, which WebKit allows from a click. */
async function writeClipboard(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    return;
  } catch {
    // fall back below
  }
  const active = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const area = h("textarea", { class: "code-copy-buffer", "aria-hidden": "true", readonly: true, tabindex: "-1" });
  area.value = text;
  document.body.append(area);
  let ok: boolean;
  try {
    area.focus();
    area.select();
    ok = typeof document.execCommand === "function" && document.execCommand("copy");
  } finally {
    area.remove();
    active?.focus();
  }
  if (!ok) throw new Error("copy refused");
}

/** Wraps every `pre` under `root` in a div.code-block with a Copy button. */
export function addCopyButtons(root: HTMLElement): void {
  for (const pre of root.querySelectorAll("pre")) {
    if (pre.parentElement?.classList.contains("code-block")) continue;
    const code = pre.querySelector("code") ?? pre;
    const status = h("span", { class: "code-copy-status", "aria-live": "polite" });
    const button = h("button", { class: "code-copy", type: "button", "aria-label": "Copy code", title: "Copy" }, copy(14), status);
    let timer: ReturnType<typeof setTimeout> | null = null;
    const show = (ok: boolean) => {
      if (timer) clearTimeout(timer);
      button.classList.toggle("copied", ok);
      button.classList.toggle("copy-failed", !ok);
      button.replaceChildren(ok ? check(14) : copy(14), status);
      status.textContent = ok ? "Copied" : "Couldn't copy";
      timer = setTimeout(() => {
        timer = null;
        button.classList.remove("copied", "copy-failed");
        button.replaceChildren(copy(14), status);
        status.textContent = "";
      }, COPY_FEEDBACK_MS);
    };
    button.addEventListener("click", () => {
      writeClipboard(copyText(code)).then(
        () => show(true),
        () => show(false),
      );
    });
    const block = h("div", { class: "code-block" });
    pre.replaceWith(block);
    block.append(pre, button);
  }
}
