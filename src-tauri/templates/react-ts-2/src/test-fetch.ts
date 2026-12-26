import { vi } from "vitest";
// For tests: replaces fetch with a mock that answers with `answer`, and
// returns the mock so a test can read the calls it got. Vitest puts the real
// fetch back after each test (unstubGlobals in vite.config.ts).
type Answer = (url: string, init: RequestInit | undefined) => Response | Promise<Response>;
export function stubFetch(answer: Answer) {
  const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => answer(String(input), init));
  vi.stubGlobal("fetch", fetch);
  return fetch;
}
// A JSON answer, as the Weather API sends.
export function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}
