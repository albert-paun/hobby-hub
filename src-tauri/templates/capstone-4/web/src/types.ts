// The categories the app offers, the same ones data/make-sample.py uses.
export const CATEGORIES = [
  "income",
  "housing",
  "groceries",
  "eating out",
  "transport",
  "utilities",
  "entertainment",
  "health",
] as const;
// What the importer's parseCsv returns (see importer/src/lib.rs).
export type Row = { date: string; description: string; amount_cents: number };
export type Parsed = { format: string; rows: Row[]; errors: { line: number; message: string }[] };
// What GET /transactions and GET /summary/monthly answer.
export type Transaction = Row & { id: number; category: string | null; account: string };
export type Month = { month: string; income_cents: number; spent_cents: number; net_cents: number; balance_cents: number };
