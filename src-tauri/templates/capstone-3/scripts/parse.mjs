// Runs the importer's WebAssembly build in Node on a bank export and prints
// what it read. npm run parse builds it first (wasm-pack --release).
// usage: npm run parse -- [file]   (default data/bank-a.csv)
import { readFile } from "node:fs/promises";
import init, { parseCsv } from "../web/src/importer/importer.js";
const file = process.argv[2] ?? "data/bank-a.csv";
const text = await readFile(file, "utf8");
await init({ module_or_path: await readFile(new URL("../web/src/importer/importer_bg.wasm", import.meta.url)) });
const start = performance.now();
let parsed;
try {
  parsed = parseCsv(text);
} catch (e) {
  console.error(`${file}: ${e instanceof Error ? e.message : e}`);
  process.exit(1);
}
const ms = performance.now() - start;
const cents = parsed.rows.reduce((sum, r) => sum + r.amount_cents, 0);
console.log(`${file}: ${parsed.format}, ${parsed.rows.length} rows, ${parsed.errors.length} errors`);
console.log(`total: ${(cents / 100).toFixed(2)}`);
for (const e of parsed.errors.slice(0, 5)) console.log(`line ${e.line}: ${e.message}`);
console.log(`parsed in ${ms.toFixed(1)} ms`);
