import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(), Channel: class {} }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));
import { savePending } from "../pendingSaves";
import { createAutosave, diskEdit, plainReason, POLL_MS, SAVE_DELAY_MS, sha256Hex, type Autosave, type AutosaveIO, type SaveState } from "../workbench/autosave";
import { clearKept, takeKept } from "../workbench/lifecycle";
import type { CodeEditor } from "../workbench/monaco";

const A = "activities/demo/src/main.rs";
const B = "activities/demo/src/lib.rs";
const C = "activities/demo/notes.md";
const hash = async (t: string) => `h(${t})`;

/** A CodeEditor stand-in: text, a version per edit, the saved version. */
function fakeEditor() {
  const docs = new Map<string, { text: string; version: number; saved: number }>();
  let active: string | null = null;
  let nextVersion = 1;
  const applied: string[] = [];
  const editor: CodeEditor & { edit(path: string, text: string): void; applied: string[] } = {
    applied,
    openDocument(path, text) {
      if (!docs.has(path)) {
        const v = nextVersion++;
        docs.set(path, { text, version: v, saved: v });
      }
      active = path;
    },
    closeDocument(path) {
      docs.delete(path);
      if (active === path) active = null;
    },
    activePath: () => active,
    getText: (path) => docs.get(path)?.text ?? "",
    versionId: (path) => docs.get(path)?.version ?? -1,
    applyDiskText(path, text) {
      const d = docs.get(path)!;
      d.text = text.replace(/^\uFEFF/, "");
      d.version = nextVersion++;
      d.saved = d.version;
      applied.push(path);
    },
    markSaved(path) {
      const d = docs.get(path);
      if (d) d.saved = d.version;
    },
    markUnsaved(path) {
      const d = docs.get(path);
      if (d) d.saved = -1;
    },
    isDirty: (path) => {
      const d = docs.get(path);
      return !!d && d.saved !== d.version;
    },
    dirtyPaths: () => [...docs].filter(([, d]) => d.saved !== d.version).map(([p]) => p),
    layout() {},
    focus() {},
    reveal() {},
    trigger() {},
    dispose() {},
    edit(path, text) {
      const d = docs.get(path)!;
      d.text = text;
      d.version = nextVersion++;
    },
  };
  return editor;
}

interface PendingWrite {
  path: string;
  text: string;
  base?: string;
  resolve(): void;
  reject(e: unknown): void;
}

/** Disk contents plus every write; writes stay pending until settled by the test. */
function fakeIO(files: Record<string, string>) {
  const disk = new Map(Object.entries(files));
  const writes: PendingWrite[] = [];
  const reads: string[] = [];
  let auto: "none" | "ok" = "ok";
  let failWith: string | null = null;
  const io: AutosaveIO = {
    read: async (path) => {
      reads.push(path);
      const text = disk.get(path);
      if (text === undefined) throw `${path}: No such file or directory (os error 2)`;
      return text;
    },
    write: (path, text, base) =>
      new Promise<void>((resolve, reject) => {
        const w: PendingWrite = {
          path,
          text,
          base,
          resolve: () => {
            disk.set(path, text);
            resolve();
          },
          reject,
        };
        writes.push(w);
        if (failWith !== null) reject(failWith);
        else if (auto === "ok") {
          // The Rust guard: a stale base is refused.
          const now = disk.get(path);
          if (base !== undefined && now === undefined) reject("deleted on disk");
          else if (base !== undefined && `h(${now})` !== base) reject("changed on disk");
          else w.resolve();
        }
      }),
    hash,
  };
  return {
    io,
    disk,
    writes,
    reads,
    manual: () => (auto = "none"),
    automatic: () => (auto = "ok"),
    fail: (reason: string | null) => (failWith = reason),
  };
}

function setup(files: Record<string, string> = { [A]: "a0", [B]: "b0", [C]: "c0" }) {
  const editor = fakeEditor();
  const fs = fakeIO(files);
  const states: SaveState[] = [];
  const messages: string[] = [];
  const closed: string[] = [];
  const opened: string[] = [];
  const conflictHost = document.createElement("div");
  const autosave = createAutosave(editor, fs.io, {
    setSaveState: (s) => states.push(s),
    setMessage: (t) => messages.push(t),
    conflictHost,
    open: (p) => opened.push(p),
    close: (p) => closed.push(p),
  });
  const openDoc = async (path: string) => {
    const text = await fs.io.read(path);
    await autosave.track(path, text);
    editor.openDocument(path, text);
    autosave.activate(path);
  };
  const slot = () => {
    const s = states.at(-1);
    return s?.kind === "error" ? s.text : s?.kind;
  };
  return { editor, fs, autosave, states, messages, closed, opened, conflictHost, openDoc, slot };
}

let live: Autosave[] = [];
const tick = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};

beforeEach(() => {
  vi.useFakeTimers();
  clearKept();
  live = [];
});
afterEach(() => {
  for (const a of live) a.disposeAndFlush("cleanup");
  clearKept();
  vi.useRealTimers();
});

function track<T extends { autosave: Autosave }>(t: T): T {
  live.push(t.autosave);
  return t;
}

describe("autosave", () => {
  it("hashes like Rust: lowercase hex SHA-256 of the UTF-8 bytes", async () => {
    vi.useRealTimers();
    expect(await sha256Hex("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    expect(await sha256Hex("\uFEFFé")).toMatch(/^[0-9a-f]{64}$/);
  });

  it("saves 1000 ms after the last change, with base", async () => {
    const t = track(setup());
    await t.openDoc(A);
    t.editor.edit(A, "a1");
    t.autosave.changed(A);
    expect(t.slot()).toBe("saving");
    await vi.advanceTimersByTimeAsync(600);
    t.editor.edit(A, "a2");
    t.autosave.changed(A);
    await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS - 1);
    expect(t.fs.writes).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1);
    await tick();
    expect(t.fs.writes.map((w) => [w.path, w.text, w.base])).toEqual([[A, "a2", "h(a0)"]]);
    expect(t.editor.isDirty(A)).toBe(false);
    expect(t.slot()).toBe("clean");
  });

  it("saves at once on blur and when the active tab switches", async () => {
    const t = track(setup());
    await t.openDoc(A);
    await t.openDoc(B);
    t.editor.edit(B, "b1");
    t.autosave.changed(B);
    t.autosave.saveDirty();
    await tick();
    expect(t.fs.writes.map((w) => w.text)).toEqual(["b1"]);
    t.editor.edit(B, "b2");
    t.autosave.changed(B);
    t.editor.openDocument(A, "");
    t.autosave.activate(A);
    await tick();
    expect(t.fs.writes.map((w) => w.text)).toEqual(["b1", "b2"]);
    expect(t.fs.writes[1].base).toBe("h(b1)");
    // The window losing focus saves too.
    t.editor.edit(A, "a1");
    t.autosave.changed(A);
    window.dispatchEvent(new Event("blur"));
    await tick();
    expect(t.fs.writes.map((w) => w.text)).toEqual(["b1", "b2", "a1"]);
  });

  it("keeps one write in flight per file, plus one queued with the latest text", async () => {
    const t = track(setup());
    await t.openDoc(A);
    t.fs.manual();
    t.editor.edit(A, "a1");
    void t.autosave.save(A);
    await tick();
    t.editor.edit(A, "a2");
    void t.autosave.save(A);
    t.editor.edit(A, "a3");
    void t.autosave.save(A);
    await tick();
    expect(t.fs.writes).toHaveLength(1);
    t.fs.writes[0].resolve();
    await tick();
    expect(t.fs.writes.map((w) => [w.text, w.base])).toEqual([
      ["a1", "h(a0)"],
      ["a3", "h(a1)"],
    ]);
    // Typing during the write kept the document dirty until its own write.
    expect(t.editor.isDirty(A)).toBe(true);
    t.fs.writes[1].resolve();
    await tick();
    expect(t.editor.isDirty(A)).toBe(false);
    expect(t.fs.writes).toHaveLength(2);
  });

  it("flushAll waits for writes in flight", async () => {
    const t = track(setup());
    await t.openDoc(A);
    t.fs.manual();
    t.editor.edit(A, "a1");
    void t.autosave.save(A);
    let done = false;
    const flushed = t.autosave.flushAll().then((r) => {
      done = true;
      return r;
    });
    await tick();
    expect(done).toBe(false);
    t.fs.writes[0].resolve();
    expect(await flushed).toEqual({ failed: [], conflicted: [] });
    expect(t.fs.writes).toHaveLength(1);
  });

  it("a file changed on disk becomes a conflict; flushAll reports it without writing", async () => {
    const t = track(setup());
    await t.openDoc(A);
    t.fs.disk.set(A, "theirs");
    t.editor.edit(A, "mine");
    await t.autosave.save(A);
    expect(t.fs.disk.get(A)).toBe("theirs");
    expect(t.conflictHost.querySelector(".conflict-text")?.textContent).toBe("main.rs changed on disk.");
    expect([...t.conflictHost.querySelectorAll("button")].map((b) => b.textContent)).toEqual(["Load the disk version", "Keep mine"]);
    // Autosave pauses for it.
    t.editor.edit(A, "mine 2");
    t.autosave.changed(A);
    await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS);
    const result = await t.autosave.flushAll();
    expect(result).toEqual({ failed: [], conflicted: [A] });
    expect(t.fs.writes).toHaveLength(1);
    expect(t.autosave.blockedText(result, "Run")).toBe("main.rs changed on disk. Choose a version first.");
    // Keep mine writes without base.
    t.conflictHost.querySelector<HTMLElement>(".conflict-keep")!.click();
    await tick();
    expect(t.fs.writes[1]).toMatchObject({ text: "mine 2", base: undefined });
    expect(t.fs.disk.get(A)).toBe("mine 2");
    expect(t.conflictHost.hidden).toBe(true);
    expect(await t.autosave.flushAll()).toEqual({ failed: [], conflicted: [] });
  });

  it("Load the disk version replaces the text and ends the conflict", async () => {
    const t = track(setup());
    await t.openDoc(A);
    t.fs.disk.set(A, "theirs");
    t.editor.edit(A, "mine");
    await t.autosave.save(A);
    t.conflictHost.querySelector<HTMLElement>(".conflict-load")!.click();
    await tick();
    expect(t.editor.getText(A)).toBe("theirs");
    expect(t.editor.isDirty(A)).toBe(false);
    expect(t.conflictHost.hidden).toBe(true);
    t.editor.edit(A, "next");
    await t.autosave.save(A);
    expect(t.fs.writes.at(-1)).toMatchObject({ text: "next", base: "h(theirs)" });
  });

  it("a deleted file offers Save it again and Close", async () => {
    const t = track(setup());
    await t.openDoc(A);
    t.fs.disk.delete(A);
    t.editor.edit(A, "mine");
    await t.autosave.save(A);
    expect(t.conflictHost.querySelector(".conflict-text")?.textContent).toBe("main.rs was deleted or moved on disk.");
    t.conflictHost.querySelector<HTMLElement>(".conflict-close")!.click();
    expect(t.closed).toEqual([A]);
    t.conflictHost.querySelector<HTMLElement>(".conflict-save")!.click();
    await tick();
    expect(t.fs.disk.get(A)).toBe("mine");
  });

  it("a failed write retries after 2, 5 and 10 s, then waits for the next edit or flush", async () => {
    const t = track(setup());
    await t.openDoc(A);
    t.fs.fail("disk full");
    t.editor.edit(A, "a1");
    await t.autosave.save(A);
    expect(t.slot()).toBe("Couldn't save main.rs: disk full");
    expect(t.editor.isDirty(A)).toBe(true);
    for (const [wait, count] of [
      [1999, 1],
      [1, 2],
      [5000, 3],
      [10000, 4],
      [60000, 4],
    ] as const) {
      await vi.advanceTimersByTimeAsync(wait);
      expect(t.fs.writes, `after ${wait}`).toHaveLength(count);
    }
    t.fs.fail(null);
    t.editor.edit(A, "a2");
    t.autosave.changed(A);
    await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS);
    await tick();
    expect(t.fs.writes).toHaveLength(5);
    expect(t.slot()).toBe("clean");
  });

  it("flushAll during a backoff makes one attempt and does not wait for the timer", async () => {
    const t = track(setup());
    await t.openDoc(A);
    t.fs.fail("disk full");
    t.editor.edit(A, "a1");
    await t.autosave.save(A);
    expect(t.fs.writes).toHaveLength(1);
    const result = await t.autosave.flushAll();
    expect(t.fs.writes).toHaveLength(2);
    expect(result).toEqual({ failed: [{ path: A, reason: "disk full" }], conflicted: [] });
    // Run is blocked on it.
    expect(t.autosave.blockedText(result, "Run")).toBe("main.rs isn't saved (disk full), so Run didn't start.");
    expect(t.autosave.blockedText(result, "the check")).toBe("main.rs isn't saved (disk full), so the check didn't start.");
    expect(t.autosave.blockedText({ failed: result.failed, conflicted: [B] }, "Run")).toBe("2 files aren't saved, so Run didn't start.");
    expect(t.autosave.blockedText({ failed: [], conflicted: [] }, "Run")).toBeNull();
  });
  it("puts common write errors in plain words, without the path or the error number", () => {
    const p = "activities/rust-book/scratch.txt";
    expect(plainReason(p, `${p}: Permission denied (os error 13)`)).toBe("the file is read-only");
    expect(plainReason(p, `${p}: Read-only file system (os error 30)`)).toBe("the file is read-only");
    expect(plainReason(p, `${p}: No space left on device (os error 28)`)).toBe("the disk is full");
    expect(plainReason(p, `${p}: No such file or directory (os error 2)`)).toBe("the folder is missing");
    expect(plainReason(p, `${p}: Too many open files (os error 24)`)).toBe("Too many open files");
    expect(plainReason(p, "disk full")).toBe("disk full");
  });

  it("a save error stays in the slot through other files' saves, and counts files", async () => {
    const t = track(setup());
    await t.openDoc(A);
    await t.openDoc(B);
    await t.openDoc(C);
    t.fs.fail("disk full");
    t.editor.edit(A, "a1");
    await t.autosave.save(A);
    t.fs.fail(null);
    t.editor.edit(C, "c1");
    await t.autosave.save(C);
    expect(t.slot()).toBe("Couldn't save main.rs: disk full");
    t.fs.fail("disk full");
    t.editor.edit(B, "b1");
    await t.autosave.save(B);
    expect(t.slot()).toBe("Couldn't save 2 files");
    // A click opens the first failed file and retries it.
    t.fs.fail(null);
    const s = t.states.at(-1);
    if (s?.kind !== "error") throw new Error("no error state");
    s.onClick();
    await tick();
    expect(t.opened).toEqual([A]);
    expect(t.slot()).toBe("Couldn't save lib.rs: disk full");
  });

  it("leaving keeps dirty, failed and conflicted files; reopening restores them", async () => {
    const t = setup();
    await t.openDoc(A);
    await t.openDoc(B);
    await t.openDoc(C);
    // B fails, C is in conflict, A is just dirty.
    t.fs.fail("disk full");
    t.editor.edit(B, "b1");
    await t.autosave.save(B);
    t.fs.fail(null);
    t.fs.disk.set(C, "theirs");
    t.editor.edit(C, "c1");
    await t.autosave.save(C);
    t.editor.edit(A, "a1");
    t.fs.fail("disk full");
    const before = t.fs.writes.length;
    t.autosave.disposeAndFlush("demo");
    await tick();
    // Background writes with base for the two that are not in conflict.
    expect(t.fs.writes.slice(before).map((w) => [w.path, w.text, w.base])).toEqual([
      [A, "a1", "h(a0)"],
      [B, "b1", "h(b0)"],
    ]);
    t.fs.fail(null);
    // Quit tries them once more; only C, in conflict, is still unsaved.
    expect(await savePending()).toEqual([{ path: C, reason: "changed on disk" }]);
    expect(t.fs.disk.get(A)).toBe("a1");
    expect(t.fs.disk.get(B)).toBe("b1");
    const t2 = track(setup());
    t2.fs.disk.set(C, "theirs");
    const kept = await takeKept("demo");
    expect([...kept.keys()]).toEqual([C]);
    const restorable = await t2.autosave.restorable(kept);
    for (const [path, entry] of restorable) {
      t2.editor.openDocument(path, entry.text);
      t2.autosave.adopt(path, entry);
    }
    expect(t2.editor.isDirty(C)).toBe(true);
    expect(t2.conflictHost.querySelector(".conflict-text")?.textContent).toBe("notes.md changed on disk.");
    expect(await t2.autosave.flushAll()).toEqual({ failed: [], conflicted: [C] });
  });

  it("the kept saver reports what is still unsaved", async () => {
    const t = setup();
    await t.openDoc(A);
    await t.openDoc(C);
    t.fs.disk.set(C, "theirs");
    t.editor.edit(C, "c1");
    await t.autosave.save(C);
    t.fs.fail("disk full");
    t.editor.edit(A, "a1");
    t.autosave.disposeAndFlush("demo");
    await tick();
    expect(await savePending()).toEqual([
      { path: A, reason: "disk full" },
      { path: C, reason: "changed on disk" },
    ]);
  });

  it("leaving while a write is in flight: one more write after it lands, with its hash as base, and no conflict", async () => {
    const t = setup();
    await t.openDoc(A);
    t.fs.manual();
    t.editor.edit(A, "a1");
    void t.autosave.save(A);
    await tick();
    expect(t.fs.writes).toHaveLength(1);
    t.editor.edit(A, "a2");
    t.autosave.disposeAndFlush("demo");
    await tick();
    // Nothing runs beside the first write.
    expect(t.fs.writes).toHaveLength(1);
    t.fs.automatic();
    t.fs.writes[0].resolve();
    await tick();
    expect(t.fs.writes.map((w) => [w.text, w.base])).toEqual([
      ["a1", "h(a0)"],
      ["a2", "h(a1)"],
    ]);
    expect(t.fs.disk.get(A)).toBe("a2");
    expect((await takeKept("demo")).size).toBe(0);
  });

  it("leaving while a write is in flight with no newer text writes nothing more", async () => {
    const t = setup();
    await t.openDoc(A);
    t.fs.manual();
    t.editor.edit(A, "a1");
    void t.autosave.save(A);
    await tick();
    t.autosave.disposeAndFlush("demo");
    t.fs.writes[0].resolve();
    await tick();
    expect(t.fs.writes).toHaveLength(1);
    expect((await takeKept("demo")).size).toBe(0);
    expect(await savePending()).toEqual([]);
  });

  it("reopening drops a kept entry whose text is already on disk", async () => {
    const t = setup();
    await t.openDoc(A);
    t.fs.disk.set(A, "theirs");
    t.editor.edit(A, "mine");
    await t.autosave.save(A);
    t.autosave.disposeAndFlush("demo");
    const kept = await takeKept("demo");
    expect([...kept.keys()]).toEqual([A]);
    const t2 = track(setup({ [A]: "mine" }));
    expect((await t2.autosave.restorable(kept)).size).toBe(0);
  });

  it("the disk poll loads a change into a clean document", async () => {
    const t = track(setup());
    await t.openDoc(A);
    t.fs.disk.set(A, "checked out");
    await vi.advanceTimersByTimeAsync(POLL_MS);
    await tick();
    expect(t.editor.getText(A)).toBe("checked out");
    expect(t.editor.isDirty(A)).toBe(false);
    t.editor.edit(A, "next");
    await t.autosave.save(A);
    expect(t.fs.writes.at(-1)).toMatchObject({ text: "next", base: "h(checked out)" });
  });

  it("the disk poll drops its result when the document changed during the read", async () => {
    const t = track(setup());
    await t.openDoc(A);
    t.fs.disk.set(A, "theirs");
    const read = t.fs.io.read;
    t.fs.io.read = async (path) => {
      const text = await read(path);
      t.editor.edit(A, "typed meanwhile");
      return text;
    };
    await vi.advanceTimersByTimeAsync(POLL_MS);
    await tick();
    expect(t.editor.applied).toEqual([]);
    expect(t.editor.getText(A)).toBe("typed meanwhile");
  });

  it("a BOM file stays stable across polls", async () => {
    const t = track(setup({ [A]: "\uFEFFfn main() {}\r\n" }));
    await t.openDoc(A);
    await vi.advanceTimersByTimeAsync(POLL_MS * 3);
    await tick();
    expect(t.fs.reads.filter((p) => p === A).length).toBeGreaterThanOrEqual(3);
    expect(t.editor.applied).toEqual([]);
    expect(t.fs.writes).toHaveLength(0);
  });

  it("a file gone from disk is reported once and polling stops", async () => {
    const t = track(setup());
    await t.openDoc(A);
    t.fs.disk.delete(A);
    await vi.advanceTimersByTimeAsync(POLL_MS);
    await tick();
    expect(t.messages).toEqual(["main.rs no longer exists on disk"]);
    const reads = t.fs.reads.length;
    await vi.advanceTimersByTimeAsync(POLL_MS * 3);
    expect(t.fs.reads.length).toBe(reads);
    // Editing it later saves into the deleted-file conflict.
    t.editor.edit(A, "a1");
    await t.autosave.save(A);
    expect(await t.autosave.flushAll()).toEqual({ failed: [], conflicted: [A] });
  });
});

describe("disk edit", () => {
  const apply = (mine: string, disk: string) => {
    const e = diskEdit(mine, disk);
    return mine.slice(0, e.start) + e.text + mine.slice(e.end);
  };
  it("replaces only the middle that differs, so a cursor outside it stays", () => {
    const mine = "fn main() {\n    let x = 1;\n}\n";
    const disk = "fn main() {\n    let x = 2;\n}\n";
    const e = diskEdit(mine, disk);
    expect(mine.slice(e.start, e.end)).toBe("1");
    expect(e.text).toBe("2");
    // A cursor at the start of line 1 or on the last line is outside the edit.
    expect(e.start).toBeGreaterThan(mine.indexOf("let"));
    expect(e.end).toBeLessThan(mine.lastIndexOf("}"));
    expect(apply(mine, disk)).toBe(disk);
  });
  it("drops the BOM and never splits a CRLF or a surrogate pair", () => {
    expect(apply("abc", "\uFEFFabXc")).toBe("abXc");
    const e = diskEdit("a\r\nb", "a\nb");
    expect(apply("a\r\nb", "a\nb")).toBe("a\nb");
    expect(e.start).toBeLessThanOrEqual(1);
    expect(apply("x\u{1F600}y", "x\u{1F601}y")).toBe("x\u{1F601}y");
    const s = diskEdit("x\u{1F600}y", "x\u{1F601}y");
    expect(s.start).toBe(1);
    expect(s.end).toBe(3);
    expect(diskEdit("same", "same")).toEqual({ start: 4, end: 4, text: "" });
  });
});
