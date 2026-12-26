import { renderHook, waitFor } from "@testing-library/react";
import { expect, test } from "vitest";
import { json, stubFetch } from "./test-fetch.ts";
import { useStations } from "./useStations.ts";
// Part 2: a Hook that loads the stations in an Effect.
const stations = [{ id: 1, code: "HILL1", name: "Alpine Hill", latitude: 46.5, longitude: 8 }];
test("useStations loads the stations", async () => {
  stubFetch(() => json(200, stations));
  const { result } = renderHook(() => useStations());
  expect(result.current.loading).toBe(true);
  await waitFor(() => expect(result.current.loading).toBe(false));
  expect(result.current.stations).toEqual(stations);
  expect(result.current.error).toBeNull();
});
test("useStations reports the API's error message", async () => {
  stubFetch(() => json(500, { message: "Database is down" }));
  const { result } = renderHook(() => useStations());
  await waitFor(() => expect(result.current.loading).toBe(false));
  expect(result.current.error).toBe("Database is down");
  expect(result.current.stations).toEqual([]);
});
test("useStations aborts its request when the component unmounts", () => {
  const fetch = stubFetch(() => json(200, stations));
  const { unmount } = renderHook(() => useStations());
  unmount();
  expect(fetch.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
});
