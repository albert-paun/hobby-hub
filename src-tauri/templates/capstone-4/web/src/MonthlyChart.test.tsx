import { render } from "@testing-library/react";
import { expect, test } from "vitest";
import { MonthlyChart } from "./MonthlyChart.tsx";
// Part 4: an SVG bar chart of the spending in each month, no chart library.
const months = [
  { month: "2025-01", income_cents: 250000, spent_cents: 115070, net_cents: 134930, balance_cents: 134930 },
  { month: "2025-02", income_cents: 250000, spent_cents: 111800, net_cents: 138200, balance_cents: 273130 },
];
test("MonthlyChart draws a bar for each month, tallest for the most spent", () => {
  const { container } = render(<MonthlyChart months={months} />);
  const svg = container.querySelector("svg");
  expect(svg?.getAttribute("role")).toBe("img");
  expect(svg?.getAttribute("aria-label")).toBeTruthy();
  const bars = [...container.querySelectorAll("rect")];
  expect(bars).toHaveLength(2);
  const height = (bar: Element) => Number(bar.getAttribute("height"));
  expect(height(bars[0])).toBeGreaterThan(height(bars[1]));
  const titles = [...container.querySelectorAll("rect title, title")].map((el) => el.textContent);
  expect(titles).toContain("2025-01: spent 1150.70");
});
