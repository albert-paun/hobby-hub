import { fireEvent, render, screen } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import { StationCard } from "./StationCard.tsx";
import type { Station } from "./types.ts";
// Part 1: StationCard shows one station from the Weather API.
const station: Station = { id: 1, code: "HILL1", name: "Alpine Hill", latitude: 46.5, longitude: 8 };
test("StationCard shows the station's name and code", () => {
  render(<StationCard station={station} selected={false} onSelect={() => {}} />);
  expect(screen.getByRole("heading", { name: "Alpine Hill" })).toBeTruthy();
  expect(screen.getByText("HILL1")).toBeTruthy();
});
test("StationCard calls onSelect with the station's code", () => {
  const onSelect = vi.fn();
  render(<StationCard station={station} selected={false} onSelect={onSelect} />);
  fireEvent.click(screen.getByRole("button", { name: "Select" }));
  expect(onSelect).toHaveBeenCalledWith("HILL1");
});
test("StationCard marks the selected station with aria-pressed", () => {
  render(<StationCard station={station} selected onSelect={() => {}} />);
  const button = screen.getByRole("button", { name: "Select" });
  expect(button.getAttribute("aria-pressed")).toBe("true");
});
