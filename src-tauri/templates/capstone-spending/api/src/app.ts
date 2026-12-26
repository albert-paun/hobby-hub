import Fastify from "fastify";
import type { FastifyServerOptions } from "fastify";
import { health } from "./routes/health.ts";
// Builds the app without listening, so tests can call it with app.inject().
// Each part of the course registers its routes here.
export function buildApp(options: FastifyServerOptions = {}) {
  const app = Fastify(options);
  app.register(health);
  return app;
}
