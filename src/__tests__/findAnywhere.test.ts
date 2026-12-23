import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { startFindAnywhere } from "../findAnywhere";
let stop: () => void = () => {};
beforeEach(() => {
  stop = startFindAnywhere();
});
afterEach(() => {
  stop();
  window.getSelection()?.removeAllRanges();
  document.body.replaceChildren();
});
const press = (target: Element, key: string, init: KeyboardEventInit = {}) => {
  const ev = new KeyboardEvent("keydown", { key, metaKey: true, bubbles: true, cancelable: true, ...init });
  target.dispatchEvent(ev);
  return ev;
};
const pointer = (el: Element) => el.dispatchEvent(new Event("pointerdown", { bubbles: true }));
const mainWith = (html: string) => {
  const main = document.body.appendChild(document.createElement("main"));
  main.className = "content";
  main.innerHTML = html;
  return main;
};
const workbench = () =>
  mainWith(
    [
      '<div class="workbench">',
      '<div class="title-bar"><button id="title">Back</button></div>',
      '<div class="explorer"><button id="file">main.rs</button></div>',
      '<div class="tabs"><button id="tab">main.rs</button></div>',
      '<div class="monaco-editor"><textarea id="code"></textarea></div>',
      '<aside class="lesson"><p>Lesson text: run cargo</p></aside>',
      '<section class="panel"><div class="panel-tabs"><button id="check-tab">Check</button></div>',
      '<div class="panel-bodies"><div class="panel-body panel-fixed" id="check"><p>Check output: cargo run</p></div>',
      '<div class="panel-body" hidden><div class="xterm"><textarea id="term"></textarea></div></div></div></section>',
      '<footer class="status-bar"><span id="status">Ln 1</span></footer>',
      "</div>",
    ].join(""),
  );
const bar = () => document.querySelector(".find-dock .find-bar");
const input = () => document.querySelector<HTMLInputElement>(".find-dock .find-input")!;
const count = () => document.querySelector(".find-dock .find-count")?.textContent;
const typeInto = (value: string) => {
  input().value = value;
  input().dispatchEvent(new Event("input"));
};
describe("Cmd+F everywhere", () => {
  it("opens the find over the page on ordinary screens and finds its text", () => {
    const main = mainWith("<h1>Settings</h1><label>Your name <input value='cargo'></label><p>cargo cargo</p>");
    const ev = press(document.body, "f");
    expect(ev.defaultPrevented).toBe(true);
    expect(main.firstElementChild?.classList.contains("find-dock")).toBe(true);
    expect(document.activeElement).toBe(input());
    typeInto("cargo");
    expect(count()).toBe("1 of 2");
  });
  it("leaves Cmd+F to the editor, terminals and Writing, and to handlers that took it", () => {
    mainWith('<div class="monaco-editor"><textarea id="m"></textarea></div><div class="xterm"><textarea id="x"></textarea></div><div class="writing-layout"><textarea id="w"></textarea></div>');
    for (const id of ["m", "x", "w"]) {
      const ev = press(document.getElementById(id)!, "f");
      expect(ev.defaultPrevented).toBe(false);
      expect(bar()).toBeNull();
    }
    const taken = new KeyboardEvent("keydown", { key: "f", metaKey: true, bubbles: true, cancelable: true });
    taken.preventDefault();
    document.body.dispatchEvent(taken);
    expect(bar()).toBeNull();
  });
  it("ignores other modifiers", () => {
    mainWith("<p>text</p>");
    press(document.body, "f", { shiftKey: true });
    press(document.body, "f", { altKey: true });
    press(document.body, "f", { ctrlKey: true });
    press(document.body, "f", { metaKey: false });
    expect(bar()).toBeNull();
  });
  it("Cmd+F inside the open bar focuses it and selects the query", () => {
    mainWith("<p>alpha</p><button id='b'>x</button>");
    press(document.body, "f");
    typeInto("alpha");
    document.getElementById("b")!.focus();
    press(document.getElementById("b")!, "f");
    expect(document.querySelectorAll(".find-bar")).toHaveLength(1);
    expect(document.activeElement).toBe(input());
    const ev = press(input(), "f");
    expect(ev.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(input());
    expect([input().selectionStart, input().selectionEnd]).toEqual([0, 5]);
  });
  it("Cmd+G and Cmd+Shift+G move between matches while the bar is open", () => {
    mainWith("<p>one one one</p>");
    expect(press(document.body, "g").defaultPrevented).toBe(false);
    press(document.body, "f");
    typeInto("one");
    expect(count()).toBe("1 of 3");
    press(input(), "g");
    expect(count()).toBe("2 of 3");
    press(document.body, "g");
    expect(count()).toBe("3 of 3");
    press(document.body, "G", { shiftKey: true });
    expect(count()).toBe("2 of 3");
  });
  it("a route change closes the bar", () => {
    mainWith("<p>text</p>");
    press(document.body, "f");
    expect(bar()).not.toBeNull();
    window.dispatchEvent(new HashChangeEvent("hashchange"));
    expect(bar()).toBeNull();
    expect(document.querySelector(".find-dock")).toBeNull();
  });
  it("in the workbench, searches the Lesson column from the explorer, tabs, title bar and status bar", () => {
    const main = workbench();
    for (const id of ["title", "file", "tab", "status"]) {
      const el = document.getElementById(id)!;
      pointer(el);
      press(el, "f");
      const lesson = main.querySelector(".lesson")!;
      expect(lesson.firstElementChild?.classList.contains("find-dock")).toBe(true);
      expect(main.firstElementChild?.classList.contains("find-dock")).toBe(false);
      typeInto("cargo");
      expect(count()).toBe("1 of 1");
      window.dispatchEvent(new HashChangeEvent("hashchange"));
    }
  });
  it("in the workbench, searches the Check tab after the bottom panel was used, and skips the editor and terminal", () => {
    const main = workbench();
    pointer(document.getElementById("check-tab")!);
    press(document.getElementById("check-tab")!, "f");
    expect(main.querySelector("#check")!.firstElementChild?.classList.contains("find-dock")).toBe(true);
    typeInto("output");
    expect(count()).toBe("1 of 1");
    // Back in the Lesson column, the find moves there.
    const lesson = main.querySelector(".lesson")!;
    pointer(lesson);
    press(lesson, "f");
    expect(document.querySelectorAll(".find-bar")).toHaveLength(1);
    expect(lesson.firstElementChild?.classList.contains("find-dock")).toBe(true);
    window.dispatchEvent(new HashChangeEvent("hashchange"));
    for (const id of ["code", "term"]) {
      expect(press(document.getElementById(id)!, "f").defaultPrevented).toBe(false);
      expect(bar()).toBeNull();
    }
  });
});
