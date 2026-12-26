import type { FastifyInstance } from "fastify";
import { pool } from "../db.ts";
// Part 5: GET /transactions/:id/suggestion. Read the transaction, then POST
// its description and amount_cents as JSON to `${MODEL_URL}/suggest`
// (default http://127.0.0.1:8001) with
// signal: AbortSignal.timeout(MODEL_TIMEOUT_MS, default 500), and answer
// { category, confidence, source: "model" }. When the model is not running,
// is too slow or answers an error, answer
// { category: null, confidence: 0, source: "none" }; 404 for an unknown id.
// Read both variables on each request. Register this plugin in src/app.ts.
export async function suggest(app: FastifyInstance) {
  void app;
  void pool;
}
