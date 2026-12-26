import { expect, test } from "vitest";
import { ApiError, dailySummary, listStations } from "./api.ts";
import { json, stubFetch } from "./test-fetch.ts";
// Part 2: typed calls to the Weather API through Vite's /api proxy.
const stations = [{ id: 1, code: "HILL1", name: "Alpine Hill", latitude: 46.5, longitude: 8 }];
test("api: listStations fetches /api/stations and returns the stations", async () => {
  const fetch = stubFetch(() => json(200, stations));
  expect(await listStations()).toEqual(stations);
  expect(fetch.mock.calls[0]?.[0]).toBe("/api/stations");
});
test("api: an error answer becomes an ApiError with the status and the API's message", async () => {
  stubFetch(() => json(404, { message: "No station has the code NOPE1" }));
  const error: unknown = await listStations().catch((e: unknown) => e);
  expect(error).toBeInstanceOf(ApiError);
  expect(error instanceof ApiError && error.status).toBe(404);
  expect(error instanceof ApiError && error.message).toBe("No station has the code NOPE1");
});
test("api: the signal goes to fetch, so the request can be aborted", async () => {
  const fetch = stubFetch(() => json(200, stations));
  const controller = new AbortController();
  await listStations(controller.signal);
  expect(fetch.mock.calls[0]?.[1]?.signal).toBe(controller.signal);
});
test("api: dailySummary fetches one station's days", async () => {
  const days = [{ day: "2025-01-01", minC: -3, maxC: 4.5, meanC: 0.8, rainfallMm: 1.2, movingMeanC: 0.8 }];
  const fetch = stubFetch(() => json(200, days));
  expect(await dailySummary("HILL1")).toEqual(days);
  expect(fetch.mock.calls[0]?.[0]).toBe("/api/stations/HILL1/daily");
});
