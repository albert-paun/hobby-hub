import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { expect, test } from "vitest";
import { AddStationForm } from "./AddStationForm.tsx";
import { json, stubFetch } from "./test-fetch.ts";
// Part 3: a form that adds a station with useAddStation.
function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}
function fillIn() {
  const type = (label: string, value: string) =>
    fireEvent.change(screen.getByLabelText(label), { target: { value } });
  type("Code", "BAY6");
  type("Name", "Grey Bay");
  type("Latitude", "51.5");
  type("Longitude", "-0.1");
  fireEvent.click(screen.getByRole("button", { name: "Add station" }));
}
test("AddStationForm posts the new station with numbers as numbers", async () => {
  const fetch = stubFetch((_url, init) =>
    init?.method === "POST" ? json(201, { id: 6 }) : json(200, []),
  );
  render(<AddStationForm />, { wrapper });
  fillIn();
  await waitFor(() => expect(fetch.mock.calls.some((call) => call[1]?.method === "POST")).toBe(true));
  const post = fetch.mock.calls.find((call) => call[1]?.method === "POST");
  expect(JSON.parse(String(post?.[1]?.body))).toEqual({
    code: "BAY6",
    name: "Grey Bay",
    latitude: 51.5,
    longitude: -0.1,
  });
});
test("AddStationForm shows the API's message when the code is taken", async () => {
  const taken = 'duplicate key value violates unique constraint "stations_code_key"';
  stubFetch(() => json(409, { message: taken }));
  render(<AddStationForm />, { wrapper });
  fillIn();
  expect((await screen.findByRole("alert")).textContent).toContain(taken);
});
