// Part 4: the import page. Pick a CSV file, parse it in importer.worker.ts
// (new Worker(new URL("./importer.worker.ts", import.meta.url),
// { type: "module" })), show <Preview />, then send the rows to
// POST /api/imports with uploadInBatches and say how many were imported.
// The tests run in jsdom, which has no Worker: start it only when
// typeof Worker !== "undefined".
export function ImportPage() {
  return <p>Import: not written yet.</p>;
}
