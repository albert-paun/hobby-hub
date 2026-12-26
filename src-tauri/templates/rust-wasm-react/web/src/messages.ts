// What the page and the worker send each other: the page sends a CSV file's
// text, the worker answers with a Reply.
export interface Summary {
  rows: number;
  stations: number;
  meanC: number;
  minC: number;
  maxC: number;
  rainfallMm: number;
}
export type Reply = { ok: true; summary: Summary; ms: number } | { ok: false; error: string };
