// Writes made-up hourly weather readings in the Weather API's CSV format:
// station_code,taken_at,temperature_c,rainfall_mm. The same numbers come
// out every time (a seeded random generator).
// usage: node scripts/make-readings.mjs [rows] [file]
// The default, 500000 rows in data/readings-large.csv, is about 20 MB;
// data/.gitignore keeps that file out of git.
import { createWriteStream } from "node:fs";
import { fileURLToPath } from "node:url";

const rows = Number(process.argv[2] ?? 500000);
const file = process.argv[3] ?? fileURLToPath(new URL("../data/readings-large.csv", import.meta.url));
if (!Number.isInteger(rows) || rows < 1) {
  console.error("rows must be a whole number above 0");
  process.exit(1);
}

// mulberry32: a small seeded generator, good enough for sample data.
let seed = 20250101;
function random() {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

const stations = [
  ["HILL1", 4],
  ["HARB2", 17],
  ["VALE3", 14],
  ["MOOR4", -2],
  ["CITY5", 27],
];
const start = Date.UTC(2025, 0, 1);
const out = createWriteStream(file);
out.write("station_code,taken_at,temperature_c,rainfall_mm\n");
for (let i = 0; i < rows; i++) {
  const [code, base] = stations[i % stations.length];
  const hour = Math.floor(i / stations.length);
  const takenAt = new Date(start + hour * 3600 * 1000).toISOString().replace(".000Z", "Z");
  const daily = 5 * Math.sin(((hour % 24) - 9) * (Math.PI / 12));
  const temperature = (base + daily + (random() - 0.5) * 4).toFixed(1);
  const rain = random() < 0.15 ? (random() * 6).toFixed(1) : "0.0";
  out.write(`${code},${takenAt},${temperature},${rain}\n`);
}
out.end(() => console.log(`wrote ${rows} readings to ${file}`));
