import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { expect, test } from "vitest";
import { useAddStation, useStationsQuery } from "./queries.ts";
import { json, stubFetch } from "./test-fetch.ts";
// Part 3: the stations as a query, and adding one as a mutation.
const stations = [{ id: 1, code: "HILL1", name: "Alpine Hill", latitude: 46.5, longitude: 8 }];
const bay = { code: "BAY6", name: "Grey Bay", latitude: 51.5, longitude: -0.1 };
function wrapper() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
}
test("queries: useStationsQuery returns the stations from the API", async () => {
  const fetch = stubFetch(() => json(200, stations));
  const { result } = renderHook(() => useStationsQuery(), { wrapper: wrapper() });
  await waitFor(() => expect(result.current.isSuccess).toBe(true));
  expect(result.current.data).toEqual(stations);
  expect(fetch.mock.calls[0]?.[1]?.signal).toBeInstanceOf(AbortSignal);
});
test("queries: useAddStation posts the station and fetches the list again", async () => {
  const fetch = stubFetch((_url, init) =>
    init?.method === "POST" ? json(201, { id: 6, ...bay }) : json(200, stations),
  );
  const { result } = renderHook(() => ({ list: useStationsQuery(), add: useAddStation() }), {
    wrapper: wrapper(),
  });
  await waitFor(() => expect(result.current.list.isSuccess).toBe(true));
  await act(() => result.current.add.mutateAsync(bay));
  const post = fetch.mock.calls.find((call) => call[1]?.method === "POST");
  expect(post?.[0]).toBe("/api/stations");
  expect(JSON.parse(String(post?.[1]?.body))).toEqual(bay);
  const gets = () => fetch.mock.calls.filter((call) => call[1]?.method !== "POST").length;
  await waitFor(() => expect(gets()).toBe(2));
});
