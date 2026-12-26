import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { buildApp } from "../src/app.ts";
import { pool } from "../src/db.ts";
import { migrate } from "./helpers.ts";

const app = buildApp();
before(migrate);
after(async () => {
  await app.close();
  await pool.end();
});

test("GET /health answers ok from the database", async () => {
  const res = await app.inject({ method: "GET", url: "/health" });
  assert.equal(res.statusCode, 200);
  assert.equal(res.json().status, "ok");
});
