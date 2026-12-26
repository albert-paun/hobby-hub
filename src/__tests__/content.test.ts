// @vitest-environment node
/// <reference types="node" />
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { marked, type Token } from "marked";
import { describe, expect, it } from "vitest";
import type { Catalog, CourseManifest } from "../api";
import { BROWSER_ONLY, resolveCourseUrl, slugify } from "../workbench/coursePane";

// The bundled course text in src-tauri/content (scripts/fetch-course-content.py).
const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const CONTENT = join(ROOT, "src-tauri/content");
const index: CourseManifest[] = readdirSync(CONTENT, { withFileTypes: true })
  .filter((d) => d.isDirectory())
  .map((d) => JSON.parse(readFileSync(join(CONTENT, d.name, "manifest.json"), "utf8")) as CourseManifest);
const catalog = JSON.parse(readFileSync(join(ROOT, "src-tauri/catalog/activities.json"), "utf8")) as Catalog;
const pageText = (m: CourseManifest, page: string) => readFileSync(join(CONTENT, m.id, "pages", `${page}.md`), "utf8");

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]));
}

/** Heading ids as the reader makes them, plus <a id> anchors kept from the books. */
function anchors(md: string): Set<string> {
  const plain = (tokens: Token[]): string =>
    tokens
      .map((t) => ("tokens" in t && t.tokens ? plain(t.tokens) : "text" in t ? String(t.text) : ""))
      .join("");
  const ids = new Set<string>();
  const seen = new Map<string, number>();
  for (const t of marked.lexer(md)) {
    if (t.type !== "heading") continue;
    const base = slugify(plain(t.tokens ?? []));
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    ids.add(n ? `${base}-${n}` : base);
  }
  for (const m of md.matchAll(/<a id="([^"]+)"><\/a>/g)) ids.add(m[1]);
  return ids;
}

describe("bundled course content", () => {
  it("has the five sources", () => {
    expect(index.map((m) => m.id).sort()).toEqual(["bandit", "opensource-guide", "rust-book", "rust-by-example", "rust-wasm-book"]);
  });

  it("every contents page exists and is fully converted", () => {
    for (const m of index) {
      for (const t of m.toc) {
        const text = pageText(m, t.page);
        expect(text.trim().length, `${m.id}/${t.page}`).toBeGreaterThan(0);
        for (const marker of ["{{#", "<Listing", "ANCHOR"]) expect(text.includes(marker), `${m.id}/${t.page} has ${marker}`).toBe(false);
      }
    }
  });

  it("keeps every licence file", () => {
    for (const m of index) {
      expect(m.licence_files.length, m.id).toBeGreaterThan(0);
      for (const f of m.licence_files) expect(existsSync(join(CONTENT, m.id, f)), `${m.id}/${f}`).toBe(true);
    }
    const sources = readFileSync(join(CONTENT, "SOURCES.md"), "utf8");
    for (const m of index) expect(sources).toContain(m.commit);
  });

  it("stays small", () => {
    const bytes = walk(CONTENT).reduce((sum, f) => sum + statSync(f).size, 0);
    expect(bytes).toBeLessThanOrEqual(3.5 * 1024 * 1024);
  });

  it("every catalog read and Docs link under a bundled course resolves to a page and anchor", () => {
    let checked = 0;
    for (const a of catalog.activities) {
      const urls = [...a.steps.map((s) => s.read), ...a.links.map((l) => l.url)].filter((u): u is string => !!u);
      for (const url of urls) {
        const m = index.find((s) => url.split("#")[0].startsWith(s.base_url));
        if (!m) continue;
        const ref = resolveCourseUrl(index, url);
        expect(ref, `${a.id}: ${url}`).not.toBeNull();
        if (ref!.anchor) expect(anchors(pageText(m, ref!.page)).has(ref!.anchor), `${a.id}: ${url}`).toBe(true);
        checked++;
      }
    }
    expect(checked).toBeGreaterThanOrEqual(15);
  });

  it("the Rust Book activities read chapter 1, then chapter 3", () => {
    const pages = (id: string) =>
      catalog.activities.find((a) => a.id === id)!.steps.map((s) => s.read && resolveCourseUrl(index, s.read)?.page).filter(Boolean);
    expect(pages("rust-book")).toEqual(["ch01-00-getting-started", "ch01-02-hello-world", "ch01-03-hello-cargo"]);
    expect(pages("rust-book-ch3")[0]).toBe("ch03-00-common-programming-concepts");
    expect(pages("rust-book-ch3")).toContain("ch03-01-variables-and-mutability");
  });

  it("the browser-only hosts match the Rust list", () => {
    const rust = readFileSync(join(ROOT, "src-tauri/src/webpane.rs"), "utf8");
    const block = rust.match(/pub const BROWSER_ONLY: &\[&str\] = &\[([^\]]*)\]/)![1];
    expect([...block.matchAll(/"([^"]+)"/g)].map((m) => m[1])).toEqual(BROWSER_ONLY);
  });
});
