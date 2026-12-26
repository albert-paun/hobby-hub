import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { buildApp } from "../src/app.ts";
import { pool } from "../src/db.ts";
import { february, importRows, january } from "./fixtures.ts";
import { migrate, truncate } from "./helpers.ts";
// Part 2: GET /summary/monthly adds up each month and keeps a running
// balance across the months, with a window function.
const app = buildApp();
before(migrate);
beforeEach(truncate);
after(async () => {
  await app.close();
  await pool.end();
});
test("GET /summary/monthly adds up each month with a running balance", async () => {
  await importRows(app, january);
  await importRows(app, february);
  const res = await app.inject({ method: "GET", url: "/summary/monthly" });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.json(), {
    months: [
      { month: "2025-01", income_cents: 250000, spent_cents: 115070, net_cents: 134930, balance_cents: 134930 },
      { month: "2025-02", income_cents: 250000, spent_cents: 111800, net_cents: 138200, balance_cents: 273130 },
    ],
  });
});
test("GET /summary/monthly is empty with no transactions", async () => {
  const res = await app.inject({ method: "GET", url: "/summary/monthly" });
  assert.deepEqual(res.json(), { months: [] });
});
