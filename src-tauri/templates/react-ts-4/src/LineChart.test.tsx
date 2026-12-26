import { render, screen } from "@testing-library/react";
import { expect, test } from "vitest";
import { LineChart } from "./LineChart.tsx";
// Part 4: an SVG line chart. The first value is at the left edge, the last
// at the right; the lowest value is at the bottom, the highest at the top.
function points(): number[][] {
  const line = document.querySelector("polyline");
  const text = line?.getAttribute("points") ?? "";
  return text.trim().split(/\s+/).map((pair) => pair.split(",").map(Number));
}
test("LineChart is an svg image named by its label", () => {
  render(<LineChart values={[1, 2, 3]} width={300} height={100} label="Mean temperature" />);
  const chart = screen.getByRole("img", { name: "Mean temperature" });
  expect(chart.tagName.toLowerCase()).toBe("svg");
  expect(chart.getAttribute("viewBox")).toBe("0 0 300 100");
});
test("LineChart draws one point per value in a polyline", () => {
  render(<LineChart values={[4, 8, 6, 5]} width={300} height={100} label="Mean temperature" />);
  expect(points()).toHaveLength(4);
});
test("LineChart puts the lowest value at the bottom and the highest at the top", () => {
  render(<LineChart values={[5, 10, 0]} width={300} height={100} label="Mean temperature" />);
  const want = [[0, 50], [150, 0], [300, 100]];
  points().forEach(([x, y], i) => {
    expect(x).toBeCloseTo(want[i]![0]!);
    expect(y).toBeCloseTo(want[i]![1]!);
  });
});
test("LineChart draws a flat line across the middle when every value is the same", () => {
  render(<LineChart values={[3, 3]} width={200} height={80} label="Mean temperature" />);
  expect(points().map(([, y]) => y)).toEqual([40, 40]);
});
