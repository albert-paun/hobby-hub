import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { buildApp } from "../src/app.ts";
import { pool } from "../src/db.ts";
import { february, importRows, january } from "./fixtures.ts";
import { migrate, truncate } from "./helpers.ts";
// Part 2: GET /transactions lists the newest first, a page at a time, with
// a keyset cursor: ?limit=<n>&before=<the previous page's next>.
const app = buildApp();
before(migrate);
beforeEach(truncate);
after(async () => {
  await app.close();
  await pool.end();
});
async function page(query: string) {
  const res = await app.inject({ method: "GET", url: `/transactions${query}` });
  assert.equal(res.statusCode, 200, res.body);
  return res.json() as { items: { id: number; date: string; description: string; amount_cents: number; category: string | null; account: string }[]; next: string | null };
}
test("GET /transactions lists the newest first with every field", async () => {
  await importRows(app, january);
  const { items } = await page("");
  assert.equal(items.length, 5);
  assert.equal(items[0].date, "2025-01-20");
  assert.equal(items[0].description, "Cafe Aroma");
  assert.equal(items[0].amount_cents, -450);
  assert.equal(items[0].category, null);
  assert.equal(items[0].account, "current");
  assert.equal(typeof items[0].id, "number");
  assert.equal(items.at(-1)?.date, "2025-01-01");
});
test("GET /transactions pages with a cursor and sees every row once", async () => {
  await importRows(app, january);
  await importRows(app, february);
  const seen: number[] = [];
  let query = "?limit=3";
  for (let pages = 0; pages < 10; pages++) {
    const { items, next } = await page(query);
    assert.ok(items.length <= 3);
    seen.push(...items.map((t) => t.id));
    if (next === null) break;
    query = `?limit=3&before=${encodeURIComponent(next)}`;
  }
  assert.equal(seen.length, 8);
  assert.equal(new Set(seen).size, 8);
});
test("GET /transactions answers 400 to a bad cursor or limit", async () => {
  for (const query of ["?before=nonsense", "?limit=0", "?limit=1001"]) {
    const res = await app.inject({ method: "GET", url: `/transactions${query}` });
    assert.equal(res.statusCode, 400, query);
  }
});
