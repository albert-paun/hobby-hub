import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { buildApp } from "../src/app.ts";
import { pool } from "../src/db.ts";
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

test("routes: GET /stations lists the stations", async () => {
  await createStation(hill);
  const res = await app.inject({ method: "GET", url: "/stations" });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.json().map((s: { code: string }) => s.code), ["HILL1"]);
});

test("routes: POST /stations creates a station and answers 201", async () => {
  const res = await app.inject({ method: "POST", url: "/stations", payload: hill });
  assert.equal(res.statusCode, 201);
  assert.equal(res.json().code, "HILL1");
  assert.equal(typeof res.json().id, "number");
});

test("routes: POST /stations answers 400 for a body that breaks the schema", async () => {
  for (const payload of [
    { ...hill, code: "hill 1" },
    { ...hill, latitude: 91 },
    { code: "HILL1", name: "Alpine Hill" },
  ]) {
    const res = await app.inject({ method: "POST", url: "/stations", payload });
    assert.equal(res.statusCode, 400, JSON.stringify(payload));
  }
});

test("routes: GET /stations/:code answers the station or 404", async () => {
  await createStation(hill);
  assert.equal((await app.inject({ method: "GET", url: "/stations/HILL1" })).json().name, "Alpine Hill");
  assert.equal((await app.inject({ method: "GET", url: "/stations/NOPE1" })).statusCode, 404);
});

test("routes: GET /stations/:code/readings pages with a validated limit", async () => {
  const s = await createStation(hill);
  await addReadings(
    s.id,
    [0, 1, 2].map((h) => ({ takenAt: new Date(Date.UTC(2025, 0, 1, h)), temperatureC: h, rainfallMm: 0 })),
  );
  const res = await app.inject({ method: "GET", url: "/stations/HILL1/readings?limit=2" });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.json(), [
    { takenAt: "2025-01-01T00:00:00.000Z", temperatureC: 0, rainfallMm: 0 },
    { takenAt: "2025-01-01T01:00:00.000Z", temperatureC: 1, rainfallMm: 0 },
  ]);
  for (const limit of ["0", "1001", "ten"]) {
    const bad = await app.inject({ method: "GET", url: `/stations/HILL1/readings?limit=${limit}` });
    assert.equal(bad.statusCode, 400, limit);
  }
});
