import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { pool } from "../src/db.ts";
import { addReadings, createStation, findStation, listStations } from "../src/stations.ts";
import { migrate, truncate } from "./helpers.ts";

before(migrate);
beforeEach(truncate);
after(() => pool.end());

const hill = { code: "HILL1", name: "Alpine Hill", latitude: 46.5, longitude: 8 };
const harbour = { code: "HARB2", name: "Cape Harbour", latitude: -33.9, longitude: 18.4 };

test("stations: createStation returns the new row with numbers as numbers", async () => {
  const s = await createStation(hill);
  assert.equal(typeof s.id, "number");
  assert.deepEqual({ ...s, id: 0 }, { ...hill, id: 0 });
});

test("stations: listStations orders by code", async () => {
  await createStation(hill);
  await createStation(harbour);
  const codes = (await listStations()).map((s) => s.code);
  assert.deepEqual(codes, ["HARB2", "HILL1"]);
});

test("stations: findStation finds by code and returns null otherwise", async () => {
  const made = await createStation(hill);
  assert.deepEqual(await findStation("HILL1"), made);
  assert.equal(await findStation("NOPE"), null);
  // A parameterized query treats this as a code, not as SQL.
  assert.equal(await findStation("x' or '1'='1"), null);
});

test("stations: the schema rejects a latitude above 90", async () => {
  await assert.rejects(createStation({ ...hill, latitude: 91 }), { code: "23514" });
});

test("readings: addReadings inserts every reading in one statement", async () => {
  const s = await createStation(hill);
  const readings = [0, 1, 2].map((h) => ({
    takenAt: new Date(Date.UTC(2025, 0, 1, h)),
    temperatureC: -1.5 + h,
    rainfallMm: h === 2 ? 0.4 : 0,
  }));
  assert.equal(await addReadings(s.id, readings), 3);
  const { rows } = await pool.query(
    "select temperature_c::float8 as t from readings where station_id = $1 order by taken_at",
    [s.id],
  );
  assert.deepEqual(rows.map((r) => r.t), [-1.5, -0.5, 0.5]);
});
