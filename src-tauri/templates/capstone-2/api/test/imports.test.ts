import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { buildApp } from "../src/app.ts";
import { pool } from "../src/db.ts";
import { importRows, january } from "./fixtures.ts";
import { migrate, truncate } from "./helpers.ts";
// Part 2: POST /imports stores rows in one transaction and skips the ones
// it already has, so importing the same file twice changes nothing.
const app = buildApp();
before(migrate);
beforeEach(truncate);
after(async () => {
  await app.close();
  await pool.end();
});
test("POST /imports stores every row and says how many", async () => {
  const res = await importRows(app, january);
  assert.equal(res.statusCode, 201);
  assert.deepEqual(res.json(), { imported: 5, skipped: 0 });
});
test("POST /imports skips rows it already has, but keeps repeats within a file", async () => {
  await importRows(app, january);
  const again = await importRows(app, january);
  assert.equal(again.statusCode, 201);
  assert.deepEqual(again.json(), { imported: 0, skipped: 5 });
  // The same rows for another account are other transactions.
  const other = await importRows(app, january, "savings");
  assert.deepEqual(other.json(), { imported: 5, skipped: 0 });
});
test("POST /imports answers 400 to a bad row and stores nothing", async () => {
  for (const bad of [
    { ...january[0], date: "2025-13-01" },
    { ...january[0], amount_cents: 12.5 },
    { ...january[0], description: "" },
  ]) {
    const res = await importRows(app, [january[1], bad]);
    assert.equal(res.statusCode, 400, JSON.stringify(bad));
  }
  const list = await app.inject({ method: "GET", url: "/transactions" });
  assert.deepEqual(list.json().items, []);
});
