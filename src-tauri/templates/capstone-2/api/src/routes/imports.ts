import type { FastifyInstance } from "fastify";
import { pool } from "../db.ts";
// Part 2: POST /imports, GET /transactions and GET /summary/monthly.
// Register this plugin in src/app.ts. The tests in test/ say what each must
// answer; npm test -w api runs them.
export async function imports(app: FastifyInstance) {
  void app;
  void pool;
}
