import type { FastifyInstance } from "fastify";
import { pool } from "../db.ts";

export async function health(app: FastifyInstance) {
  app.get("/health", async () => {
    await pool.query("select 1");
    return { status: "ok", database: "ok" };
  });
}
