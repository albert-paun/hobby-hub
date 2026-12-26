import { after, test } from "node:test";
import assert from "node:assert/strict";
import { Writable } from "node:stream";
import { buildApp } from "../src/app.ts";
import { loadConfig, loggerOptions } from "../src/config.ts";
import { pool } from "../src/db.ts";

after(() => pool.end());

test("config: defaults to 127.0.0.1, port 3000 and level info", () => {
  assert.deepEqual(loadConfig({}), { host: "127.0.0.1", port: 3000, logLevel: "info" });
  assert.deepEqual(loadConfig({ HOST: "localhost", PORT: "8080", LOG_LEVEL: "debug" }), {
    host: "localhost",
    port: 8080,
    logLevel: "debug",
  });
});

test("config: a port that is not a whole number from 1 to 65535 is an error naming PORT", () => {
  for (const PORT of ["0", "65536", "80.5", "eighty", ""]) {
    assert.throws(() => loadConfig({ PORT }), /PORT/, PORT);
  }
});

test("config: an unknown LOG_LEVEL is an error naming LOG_LEVEL", () => {
  assert.throws(() => loadConfig({ LOG_LEVEL: "loud" }), /LOG_LEVEL/);
});

test("logging: requests are logged with a reqId and a redacted authorization header", async () => {
  let text = "";
  const stream = new Writable({
    write(chunk, _encoding, done) {
      text += chunk.toString();
      done();
    },
  });
  const app = buildApp({ logger: { ...loggerOptions("info"), stream } });
  await app.inject({ method: "GET", url: "/health", headers: { authorization: "Bearer not-for-logs" } });
  await app.close();
  const entries = text.trim().split("\n").map((line) => JSON.parse(line));
  const incoming = entries.find((e) => e.msg === "incoming request");
  const completed = entries.find((e) => e.msg === "request completed");
  assert.ok(incoming && completed, text);
  assert.equal(incoming.req.headers.authorization, "[Redacted]");
  assert.equal(completed.reqId, incoming.reqId);
  assert.ok(!text.includes("not-for-logs"));
  const quiet = buildApp({ logger: { ...loggerOptions("warn"), stream } });
  text = "";
  await quiet.inject({ method: "GET", url: "/health" });
  await quiet.close();
  assert.equal(text, "");
});
