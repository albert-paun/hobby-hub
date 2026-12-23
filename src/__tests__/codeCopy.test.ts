import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { addCopyButtons, COPY_FEEDBACK_MS, copyText } from "../ui/codeCopy";
import { renderMarkdown } from "../ui/markdown";

let root: HTMLElement;
let writeText: ReturnType<typeof vi.fn>;
const render = (md: string) => {
  root.innerHTML = renderMarkdown(md);
  addCopyButtons(root);
};
const button = (i = 0) => root.querySelectorAll<HTMLButtonElement>(".code-copy")[i];
const settle = async () => {
  for (let i = 0; i < 4; i++) await Promise.resolve();
};

beforeEach(() => {
  root = document.createElement("article");
  document.body.append(root);
  writeText = vi.fn(() => Promise.resolve());
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
});
afterEach(() => {
  vi.useRealTimers();
  root.remove();
  Reflect.deleteProperty(navigator, "clipboard");
  Reflect.deleteProperty(document, "execCommand");
});

describe("copy buttons", () => {
  it("wraps every pre in a block with a Copy button, once", () => {
    render("Text\n\n```rust\nfn main() {}\n```\n\nMore\n\n```\nplain\n```\n");
    const blocks = root.querySelectorAll(".code-block");
    expect(blocks).toHaveLength(2);
    for (const b of blocks) {
      expect(b.firstElementChild?.tagName).toBe("PRE");
      const btn = b.querySelector(".code-copy")!;
      expect(btn.getAttribute("aria-label")).toBe("Copy code");
      expect(btn.getAttribute("title")).toBe("Copy");
      expect(btn.querySelector("svg")).not.toBeNull();
      expect(btn.querySelector("[aria-live='polite']")).not.toBeNull();
    }
    addCopyButtons(root);
    expect(root.querySelectorAll(".code-copy")).toHaveLength(2);
  });

  it("copies the code without its final newline", async () => {
    render("```rust\nfn main() {\n    println!(\"hi\");\n}\n```\n");
    button().click();
    await settle();
    expect(writeText).toHaveBeenCalledWith('fn main() {\n    println!("hi");\n}');
  });

  it("copies only the commands of a shell block, without the $", () => {
    const code = (lang: string, text: string) => {
      const el = document.createElement("code");
      el.className = `language-${lang}`;
      el.textContent = text;
      return el;
    };
    const session = "$ cargo new hello\n     Created binary (application) `hello` package\n$ cd hello\n";
    for (const lang of ["console", "shell", "sh", "bash"]) expect(copyText(code(lang, session))).toBe("cargo new hello\ncd hello");
    // Without prompts, or in another language, the whole text.
    expect(copyText(code("console", "cargo run\n"))).toBe("cargo run");
    expect(copyText(code("text", session))).toBe(session.slice(0, -1));
  });

  it("says Copied for a moment, then goes back to the icon", async () => {
    vi.useFakeTimers();
    render("```\nx\n```\n");
    button().click();
    await settle();
    expect(button().classList.contains("copied")).toBe(true);
    expect(button().querySelector(".code-copy-status")?.textContent).toBe("Copied");
    await vi.advanceTimersByTimeAsync(COPY_FEEDBACK_MS);
    expect(button().classList.contains("copied")).toBe(false);
    expect(button().querySelector(".code-copy-status")?.textContent).toBe("");
  });

  it("falls back to a hidden textarea when the clipboard API refuses", async () => {
    writeText.mockImplementation(() => Promise.reject(new Error("denied")));
    let copied = "";
    Object.defineProperty(document, "execCommand", {
      configurable: true,
      value: vi.fn(() => {
        copied = (document.activeElement as HTMLTextAreaElement | null)?.value ?? "";
        return true;
      }),
    });
    render("```\nfallback\n```\n");
    button().focus();
    button().click();
    await settle();
    expect(copied).toBe("fallback");
    expect(document.querySelector(".code-copy-buffer")).toBeNull();
    expect(document.activeElement).toBe(button());
    expect(button().classList.contains("copied")).toBe(true);
  });

  it("says Couldn't copy when nothing works", async () => {
    writeText.mockImplementation(() => Promise.reject(new Error("denied")));
    render("```\nx\n```\n");
    button().click();
    await settle();
    expect(button().classList.contains("copy-failed")).toBe(true);
    expect(button().querySelector(".code-copy-status")?.textContent).toBe("Couldn't copy");
  });
});
