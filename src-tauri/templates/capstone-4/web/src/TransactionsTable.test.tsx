import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { expect, test } from "vitest";
import { TransactionsTable } from "./TransactionsTable.tsx";
import { json, stubFetch } from "./test-fetch.ts";
// Part 4: the newest transactions, then older pages with the API's cursor.
function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}
const t = (id: number, description: string) => ({
  id,
  date: "2025-01-03",
  description,
  amount_cents: -2310,
  category: null,
  account: "current",
});
test("TransactionsTable lists transactions and loads older ones", async () => {
  const fetch = stubFetch((url) =>
    url.includes("before=")
      ? json(200, { items: [t(1, "Older shop")], next: null })
      : json(200, { items: [t(3, "Newest shop"), t(2, "Middle shop")], next: "2025-01-03_2" }),
  );
  render(<TransactionsTable />, { wrapper });
  expect(await screen.findByText("Newest shop")).toBeTruthy();
  expect(screen.getByText("Middle shop")).toBeTruthy();
  expect(String(fetch.mock.calls[0]?.[0])).toMatch(/^\/api\/transactions/);
  fireEvent.click(screen.getByRole("button", { name: "Older" }));
  expect(await screen.findByText("Older shop")).toBeTruthy();
  expect(String(fetch.mock.calls.at(-1)?.[0])).toContain("before=2025-01-03_2");
  expect(screen.getByText("Newest shop")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Older" })).toBeNull();
});
