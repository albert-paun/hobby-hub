import type { FastifyServerOptions } from "fastify";

export interface Config {
  host: string;
  port: number;
  logLevel: string;
}
export type LoggerOptions = Exclude<FastifyServerOptions["logger"], boolean | undefined>;

// Part 6: read HOST, PORT and LOG_LEVEL from env, with defaults, and throw
// an Error that names the variable when a value is wrong.
export function loadConfig(env: Record<string, string | undefined>): Config {
  throw new Error("loadConfig is not written yet");
}

// Part 6: the logger options for this level, with the authorization header
// redacted from every logged request.
export function loggerOptions(level: string): LoggerOptions {
  throw new Error("loggerOptions is not written yet");
}
