// @vitest-environment node
/// <reference types="node" />
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { CourseManifest } from "../api";
import { resolveCourseUrl } from "../workbench/coursePane";
// content::resolve in src-tauri/src/content.rs is held to the same two files.
const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const CONTENT = join(ROOT, "src-tauri/content");
const index: CourseManifest[] = readdirSync(CONTENT, { withFileTypes: true })
  .filter((d) => d.isDirectory())
  .map((d) => JSON.parse(readFileSync(join(CONTENT, d.name, "manifest.json"), "utf8")) as CourseManifest)
  .sort((a, b) => a.id.localeCompare(b.id));
type Case = { url: string; expect: [string, string] | null };
const cases = (name: string) => JSON.parse(readFileSync(join(ROOT, "src/__tests__/fixtures", name), "utf8")) as Case[];
const resolved = (url: string): [string, string] | null => {
  const ref = resolveCourseUrl(index, url);
  return ref ? [ref.source, ref.page] : null;
};
describe("resolveCourseUrl", () => {
  it("matches the hand-written cases", () => {
    const all = cases("resolve-expected.json");
    expect(all.length).toBeGreaterThanOrEqual(20);
    for (const c of all) expect(resolved(c.url), c.url).toEqual(c.expect);
  });
  it("matches every catalog URL in resolve-catalog.json", () => {
    const all = cases("resolve-catalog.json");
    expect(all).toHaveLength(399);
    for (const c of all) expect(resolved(c.url), c.url).toEqual(c.expect);
  });
});
