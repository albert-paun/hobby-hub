import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { buildApp } from "../src/app.ts";
import { pool } from "../src/db.ts";
import { importRows, january } from "./fixtures.ts";
import { migrate, truncate } from "./helpers.ts";
// Part 4: PATCH /transactions/:id sets or clears a transaction's category.
const app = buildApp();
before(migrate);
beforeEach(truncate);
after(async () => {
  await app.close();
  await pool.end();
});
test("PATCH /transactions/:id sets the category and clears it with null", async () => {
  await importRows(app, january);
  const { items } = (await app.inject({ method: "GET", url: "/transactions" })).json();
  const id = items[0].id;
  const set = await app.inject({ method: "PATCH", url: `/transactions/${id}`, payload: { category: "eating out" } });
  assert.equal(set.statusCode, 200);
  assert.equal(set.json().category, "eating out");
  assert.equal(set.json().id, id);
  const cleared = await app.inject({ method: "PATCH", url: `/transactions/${id}`, payload: { category: null } });
  assert.equal(cleared.json().category, null);
});
test("PATCH /transactions/:id answers 404 for an unknown id and 400 for a bad body", async () => {
  const missing = await app.inject({ method: "PATCH", url: "/transactions/999999", payload: { category: "rent" } });
  assert.equal(missing.statusCode, 404);
  const bad = await app.inject({ method: "PATCH", url: "/transactions/1", payload: {} });
  assert.equal(bad.statusCode, 400);
});
