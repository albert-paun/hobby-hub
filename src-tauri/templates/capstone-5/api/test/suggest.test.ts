import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { buildApp } from "../src/app.ts";
import { pool } from "../src/db.ts";
import { importRows, january } from "./fixtures.ts";
import { migrate, truncate } from "./helpers.ts";
// Part 5: GET /transactions/:id/suggestion asks the model server for a
// category, and still answers when the model is down or slow. Each test
// starts a pretend model server on 127.0.0.1 and points MODEL_URL at it.
const app = buildApp();
before(migrate);
beforeEach(truncate);
after(async () => {
  await app.close();
  await pool.end();
});
type Handler = (req: IncomingMessage, body: string, res: ServerResponse) => void;
async function fakeModel(handler: Handler) {
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => handler(req, body, res));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    close: () => {
      server.closeAllConnections();
      return new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
async function grocerId(): Promise<number> {
  await importRows(app, january);
  const { items } = (await app.inject({ method: "GET", url: "/transactions" })).json();
  return items.find((t: { description: string }) => t.description === "CORNER GROCER").id;
}
test("suggestion: the API asks the model and passes on its answer", async () => {
  const asked: unknown[] = [];
  const model = await fakeModel((req, body, res) => {
    asked.push({ method: req.method, url: req.url, body: JSON.parse(body) });
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ category: "groceries", confidence: 0.93 }));
  });
  process.env.MODEL_URL = model.url;
  try {
    const res = await app.inject({ method: "GET", url: `/transactions/${await grocerId()}/suggestion` });
    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.json(), { category: "groceries", confidence: 0.93, source: "model" });
    assert.deepEqual(asked, [
      { method: "POST", url: "/suggest", body: { description: "CORNER GROCER", amount_cents: -2310 } },
    ]);
  } finally {
    await model.close();
  }
});
test("suggestion: the API answers without one when the model is not running", async () => {
  const model = await fakeModel(() => {});
  await model.close();
  process.env.MODEL_URL = model.url;
  const res = await app.inject({ method: "GET", url: `/transactions/${await grocerId()}/suggestion` });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.json(), { category: null, confidence: 0, source: "none" });
});
test("suggestion: the API gives up on a slow model after MODEL_TIMEOUT_MS", async () => {
  const model = await fakeModel(() => {});
  process.env.MODEL_URL = model.url;
  process.env.MODEL_TIMEOUT_MS = "200";
  try {
    const start = Date.now();
    const res = await app.inject({ method: "GET", url: `/transactions/${await grocerId()}/suggestion` });
    assert.ok(Date.now() - start < 2000, "waited too long");
    assert.deepEqual(res.json(), { category: null, confidence: 0, source: "none" });
  } finally {
    delete process.env.MODEL_TIMEOUT_MS;
    await model.close();
  }
});
test("suggestion: 404 for an unknown transaction", async () => {
  const res = await app.inject({ method: "GET", url: "/transactions/999999/suggestion" });
  assert.equal(res.statusCode, 404);
});
