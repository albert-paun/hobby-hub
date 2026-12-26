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
const reading = (day: number, hour: number, temperatureC: number, rainfallMm = 0) => ({
  takenAt: new Date(Date.UTC(2025, 0, day, hour)),
  temperatureC,
  rainfallMm,
});
// Three days at HILL1: means 1, 5 and 0.
async function threeDays() {
  const s = await createStation(hill);
  await addReadings(s.id, [
    reading(1, 6, 0),
    reading(1, 18, 2, 1.5),
    reading(2, 6, 4),
    reading(2, 18, 6),
    reading(3, 6, -1, 0.2),
    reading(3, 23, 1),
  ]);
}
const daily = async () => (await app.inject({ method: "GET", url: "/stations/HILL1/daily" })).json();

test("summaries: daily min, max, mean and rainfall per UTC day", async () => {
  await threeDays();
  const days = await daily();
  assert.deepEqual(
    days.map(({ day, minC, maxC, meanC, rainfallMm }: Record<string, unknown>) => ({ day, minC, maxC, meanC, rainfallMm })),
    [
      { day: "2025-01-01", minC: 0, maxC: 2, meanC: 1, rainfallMm: 1.5 },
      { day: "2025-01-02", minC: 4, maxC: 6, meanC: 5, rainfallMm: 0 },
      { day: "2025-01-03", minC: -1, maxC: 1, meanC: 0, rainfallMm: 0.2 },
    ],
  );
  assert.equal((await app.inject({ method: "GET", url: "/stations/NOPE1/daily" })).statusCode, 404);
});

test("summaries: a 7-day moving mean over the daily means", async () => {
  await threeDays();
  assert.deepEqual(
    (await daily()).map((d: { movingMeanC: number }) => d.movingMeanC),
    [1, 3, 2],
  );
});

test("summaries: keyset pages of /readings cover every reading once", async () => {
  await threeDays();
  const seen: string[] = [];
  let url = "/readings?limit=4";
  for (let page = 0; page < 5; page++) {
    const res = await app.inject({ method: "GET", url });
    assert.equal(res.statusCode, 200);
    const { items, next } = res.json();
    assert.ok(items.length <= 4);
    seen.push(...items.map((r: { stationCode: string; takenAt: string }) => `${r.stationCode} ${r.takenAt}`));
    if (next === null) break;
    url = `/readings?limit=4&after=${encodeURIComponent(next)}`;
  }
  assert.equal(seen.length, 6);
  assert.equal(new Set(seen).size, 6);
  assert.deepEqual(seen, [...seen].sort());
});

test("summaries: a cursor that cannot be read answers 400", async () => {
  const res = await app.inject({ method: "GET", url: "/readings?after=not-a-cursor" });
  assert.equal(res.statusCode, 400);
});
