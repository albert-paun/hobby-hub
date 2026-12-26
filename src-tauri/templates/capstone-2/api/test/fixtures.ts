import type { FastifyInstance } from "fastify";
// Made-up rows as the importer sends them: whole cents, negative for money out.
export const january = [
  { date: "2025-01-01", description: "SALARY EXAMPLE EMPLOYER LTD", amount_cents: 250000 },
  { date: "2025-01-02", description: "Rent, Flat 2", amount_cents: -110000 },
  { date: "2025-01-03", description: "CORNER GROCER", amount_cents: -2310 },
  { date: "2025-01-03", description: "CORNER GROCER", amount_cents: -2310 },
  { date: "2025-01-20", description: "Cafe Aroma", amount_cents: -450 },
];
export const february = [
  { date: "2025-02-01", description: "SALARY EXAMPLE EMPLOYER LTD", amount_cents: 250000 },
  { date: "2025-02-02", description: "Rent, Flat 2", amount_cents: -110000 },
  { date: "2025-02-14", description: "Riverside Cinema", amount_cents: -1800 },
];
/** POSTs rows to /imports for the account "current" and returns the reply. */
export function importRows(app: FastifyInstance, rows: unknown[], account = "current") {
  return app.inject({ method: "POST", url: "/imports", payload: { account, rows } });
}
