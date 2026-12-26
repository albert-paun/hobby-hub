// Runs the csv-stats WebAssembly module in Node on a readings CSV and prints
// what it found. `npm run parse` in web/ builds csv-stats first.
// usage: node scripts/parse.mjs [file]   (default data/sample.csv)
import { readFile } from "node:fs/promises";
import init, * as csv from "../csv-stats/pkg/csv_stats.js";

const file = process.argv[2] ?? new URL("../data/sample.csv", import.meta.url);
const text = await readFile(file, "utf8");
await init({ module_or_path: await readFile(new URL("../csv-stats/pkg/csv_stats_bg.wasm", import.meta.url)) });

if (typeof csv.summary !== "function") {
  console.error("csv-stats exports no summary function yet: add it to csv-stats/src/lib.rs.");
  process.exit(1);
}
const s = csv.summary(text);
console.log(`rows: ${s.rows}, stations: ${s.stations}`);
console.log(
  `mean: ${s.meanC.toFixed(1)} °C, min: ${s.minC.toFixed(1)} °C, max: ${s.maxC.toFixed(1)} °C, rainfall: ${s.rainfallMm.toFixed(1)} mm`,
);
if (typeof csv.temperatures === "function") {
  const t = csv.temperatures(text);
  console.log(`temperatures: a ${t.constructor.name} of ${t.length}`);
}
