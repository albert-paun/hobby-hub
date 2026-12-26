import { render, screen, within } from "@testing-library/react";
import { expect, test } from "vitest";
import { Preview } from "./Preview.tsx";
// Part 4: before uploading, the import page shows what the importer read.
test("Preview shows the rows and each error with its line", () => {
  render(
    <Preview
      parsed={{
        format: "bank-b",
        rows: [
          { date: "2025-01-03", description: "CORNER GROCER", amount_cents: -2310 },
          { date: "2025-02-01", description: "SALARY EXAMPLE EMPLOYER LTD", amount_cents: 253198 },
        ],
        errors: [{ line: 4, message: '"31.02.2025" is not a date' }],
      }}
    />,
  );
  expect(screen.getByText(/bank-b/)).toBeTruthy();
  expect(screen.getByText(/2 rows/)).toBeTruthy();
  const table = screen.getByRole("table");
  expect(within(table).getAllByRole("row")).toHaveLength(3);
  expect(within(table).getByText("-23.10")).toBeTruthy();
  expect(within(table).getByText("2531.98")).toBeTruthy();
  expect(screen.getByText(/Line 4/).textContent).toContain("is not a date");
});
