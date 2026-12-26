import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { buildApp } from "../src/app.ts";
import { pool } from "../src/db.ts";
import { httpStatusFor } from "../src/errors.ts";
import { addReadings, createStation } from "../src/stations.ts";
import { migrate, truncate } from "./helpers.ts";

const app = buildApp();
before(migrate);
beforeEach(truncate);
after(async () => {
  await app.close();
  await pool.end();
});

const hill = { code: "HILL1", name: "Alpine Hill", latitude: 46.5, longitude: 8 };
const at = (h: number) => new Date(Date.UTC(2025, 0, 1, h)).toISOString();
const count = async () => Number((await pool.query("select count(*) from readings")).rows[0].count);

test("errors: httpStatusFor maps unique, foreign key and check violations", () => {
  assert.equal(httpStatusFor({ code: "23505" }), 409);
  assert.equal(httpStatusFor({ code: "23503" }), 404);
  assert.equal(httpStatusFor({ code: "23514" }), 400);
  assert.equal(httpStatusFor({ code: "42P01" }), null);
  assert.equal(httpStatusFor(new Error("boom")), null);
});

test("errors: a duplicate station code answers 409", async () => {
  await createStation(hill);
  const res = await app.inject({ method: "POST", url: "/stations", payload: hill });
  assert.equal(res.statusCode, 409);
  assert.equal(typeof res.json().message, "string");
});

test("errors: POST /stations/:code/readings adds a batch in one transaction", async () => {
  await createStation(hill);
  const good = [0, 1].map((h) => ({ takenAt: at(h), temperatureC: h, rainfallMm: 0 }));
  const res = await app.inject({ method: "POST", url: "/stations/HILL1/readings", payload: good });
  assert.equal(res.statusCode, 201);
  assert.deepEqual(res.json(), { added: 2 });
  const repeated = [2, 3, 2].map((h) => ({ takenAt: at(h), temperatureC: h, rainfallMm: 0 }));
  const bad = await app.inject({ method: "POST", url: "/stations/HILL1/readings", payload: repeated });
  assert.equal(bad.statusCode, 409);
  assert.equal(await count(), 2, "the failed batch must leave no rows behind");
  const missing = await app.inject({ method: "POST", url: "/stations/NOPE1/readings", payload: good });
  assert.equal(missing.statusCode, 404);
});

test("errors: DELETE /stations/:code answers 204 and removes its readings", async () => {
  const s = await createStation(hill);
  await addReadings(s.id, [{ takenAt: new Date(at(0)), temperatureC: 1, rainfallMm: 0 }]);
  const res = await app.inject({ method: "DELETE", url: "/stations/HILL1" });
  assert.equal(res.statusCode, 204);
  assert.equal(await count(), 0);
  assert.equal((await app.inject({ method: "DELETE", url: "/stations/HILL1" })).statusCode, 404);
});

test("errors: every reply carries an x-response-time header", async () => {
  for (const url of ["/health", "/stations", "/nowhere"]) {
    const res = await app.inject({ method: "GET", url });
    assert.match(String(res.headers["x-response-time"]), /^\d+(\.\d+)?ms$/, url);
  }
});
