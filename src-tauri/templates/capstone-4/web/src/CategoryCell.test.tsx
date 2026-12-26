import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { expect, test } from "vitest";
import { CategoryCell } from "./CategoryCell.tsx";
import { json, stubFetch } from "./test-fetch.ts";
// Part 4: a category select that saves with PATCH /transactions/:id.
function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}
test("CategoryCell saves the new category", async () => {
  const fetch = stubFetch(() => json(200, { id: 7, category: "groceries" }));
  render(<CategoryCell id={7} category={null} />, { wrapper });
  fireEvent.change(screen.getByLabelText("Category"), { target: { value: "groceries" } });
  expect(await screen.findByText("Saved")).toBeTruthy();
  const [url, init] = fetch.mock.calls[0] ?? [];
  expect(String(url)).toBe("/api/transactions/7");
  expect(init?.method).toBe("PATCH");
  expect(JSON.parse(String(init?.body))).toEqual({ category: "groceries" });
});
