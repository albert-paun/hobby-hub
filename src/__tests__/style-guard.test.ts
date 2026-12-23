// @vitest-environment node
/// <reference types="node" />
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// UI rules: no emoji anywhere in UI, catalog or book text; no CSS gradients.
// Plain typographic symbols such as · → ← … are fine.
const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const SRC = join(ROOT, "src");
const TESTS = join(SRC, "__tests__");

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return path === TESTS ? [] : sourceFiles(path);
    return /\.(ts|css)$/.test(entry.name) ? [path] : [];
  });
}

const FILES = [
  ...sourceFiles(SRC),
  join(ROOT, "index.html"),
  join(ROOT, "src-tauri/catalog/activities.json"),
  join(ROOT, "src-tauri/catalog/skills.json"),
  join(ROOT, "src-tauri/data/books.json"),
];

const EMOJI = /\p{Extended_Pictographic}/u;
const FLAG = /[\u{1F1E6}-\u{1F1FF}]/u;

function offending(pattern: RegExp, files: string[]): string[] {
  const hits: string[] = [];
  for (const file of files) {
    readFileSync(file, "utf8")
      .split("\n")
      .forEach((line, i) => {
        if (pattern.test(line)) hits.push(`${relative(ROOT, file)}:${i + 1}: ${line.trim()}`);
      });
  }
  return hits;
}

describe("style guard", () => {
  it("scans the UI sources, catalog and books", () => {
    const names = FILES.map((f) => relative(ROOT, f));
    expect(names).toContain("src/styles.css");
    expect(names).toContain("src/main.ts");
    expect(names.some((n) => n.startsWith("src/__tests__/"))).toBe(false);
  });

  it("has no emoji", () => {
    expect(offending(EMOJI, FILES)).toEqual([]);
  });

  it("has no flag emoji", () => {
    expect(offending(FLAG, FILES)).toEqual([]);
  });

  it("has no CSS gradients", () => {
    expect(offending(/gradient\(/, FILES.filter((f) => f.endsWith(".css")))).toEqual([]);
  });

  it("allows plain typographic symbols", () => {
    expect(EMOJI.test("Beginner · 1 evening → next ← back …")).toBe(false);
    expect(EMOJI.test("\u{1F512}")).toBe(true);
    expect(FLAG.test("\u{1F1EB}\u{1F1F7}")).toBe(true);
  });
});
