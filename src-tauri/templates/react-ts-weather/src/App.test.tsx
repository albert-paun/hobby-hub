import { render, screen } from "@testing-library/react";
import { expect, test } from "vitest";
import App from "./App.tsx";
test("App says hello", () => {
  render(<App />);
  expect(screen.getByText("Hello from Hobby Hub!")).toBeTruthy();
});
