import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { expect, test } from "vitest";
import { dashboardReducer, initialDashboard } from "./dashboardReducer.ts";
import { useDaily } from "./queries.ts";
import { json, stubFetch } from "./test-fetch.ts";
import { formatTemperature, UnitsProvider, useUnits } from "./units.tsx";
// Part 4: units in a context, the dashboard's state in a reducer, and a
// custom Hook for one station's days.
test("units: formatTemperature shows Celsius or Fahrenheit to one decimal", () => {
  expect(formatTemperature(21.44, "C")).toBe("21.4 °C");
  expect(formatTemperature(21.44, "F")).toBe("70.6 °F");
  expect(formatTemperature(-40, "F")).toBe("-40.0 °F");
});
test("units: useUnits gives the provider's units and a way to change them", () => {
  const { result } = renderHook(() => useUnits(), { wrapper: UnitsProvider });
  expect(result.current.units).toBe("C");
  act(() => result.current.setUnits("F"));
  expect(result.current.units).toBe("F");
});
test("units: useUnits outside a UnitsProvider throws a clear error", () => {
  expect(() => renderHook(() => useUnits())).toThrow("useUnits must be used inside a UnitsProvider");
});
test("reducer: select, setDays and reset", () => {
  expect(initialDashboard).toEqual({ selected: null, days: 7 });
  const picked = dashboardReducer(initialDashboard, { type: "select", code: "HILL1" });
  expect(picked).toEqual({ selected: "HILL1", days: 7 });
  const month = dashboardReducer(picked, { type: "setDays", days: 30 });
  expect(month).toEqual({ selected: "HILL1", days: 30 });
  expect(dashboardReducer(month, { type: "reset" })).toEqual(initialDashboard);
  expect(picked).not.toBe(initialDashboard);
});
test("queries: useDaily waits for a station, then fetches its days", async () => {
  const days = [{ day: "2025-01-01", minC: -3, maxC: 4.5, meanC: 0.8, rainfallMm: 1.2, movingMeanC: 0.8 }];
  const fetch = stubFetch(() => json(200, days));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const initialProps: { code: string | null } = { code: null };
  const { result, rerender } = renderHook(({ code }) => useDaily(code), { wrapper, initialProps });
  expect(fetch).not.toHaveBeenCalled();
  rerender({ code: "HILL1" });
  await waitFor(() => expect(result.current.isSuccess).toBe(true));
  expect(result.current.data).toEqual(days);
  expect(fetch.mock.calls[0]?.[0]).toBe("/api/stations/HILL1/daily");
});
