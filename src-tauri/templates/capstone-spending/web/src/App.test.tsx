import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { expect, test } from "vitest";
import App from "./App.tsx";
import { json, stubFetch } from "./test-fetch.ts";
// The app as main.tsx renders it, inside a QueryClientProvider. Only
// /api/health answers here; any other request gets a 404.
function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}
test("App says hello and asks the API", async () => {
  const fetch = stubFetch((url) =>
    url === "/api/health" ? json(200, { status: "ok", database: "ok" }) : json(404, { message: "not in this test" }),
  );
  render(<App />, { wrapper });
  expect(screen.getByText("Hello from Hobby Hub!")).toBeTruthy();
  expect(await screen.findByText("API: ok")).toBeTruthy();
  expect(fetch.mock.calls.some((call) => String(call[0]) === "/api/health")).toBe(true);
});
