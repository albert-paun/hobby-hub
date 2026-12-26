// Part 4: parses a CSV file off the page's thread. The page posts the file's
// text; this worker answers with what parseCsv read, or { error }.
//
// Build the importer into src/importer first with npm run wasm, then:
//   import init, { parseCsv } from "./importer/importer.js";
//   await init() once, before the first message is handled;
//   self.onmessage = (e: MessageEvent<string>) => self.postMessage(...).
export {};
