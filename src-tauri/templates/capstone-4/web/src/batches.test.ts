import { expect, test, vi } from "vitest";
import { uploadInBatches } from "./batches.ts";
import type { Row } from "./types.ts";
// Part 4: rows go to POST /imports in batches, as the API takes at most 1000.
const rows: Row[] = Array.from({ length: 1201 }, (_, i) => ({
  date: "2025-01-01",
  description: `row ${i}`,
  amount_cents: -i,
}));
test("uploadInBatches posts 500 rows at a time and adds up the results", async () => {
  const post = vi.fn(async (batch: Row[]) => ({ imported: batch.length - 1, skipped: 1 }));
  expect(await uploadInBatches(rows, post)).toEqual({ imported: 1198, skipped: 3 });
  expect(post.mock.calls.map((call) => call[0].length)).toEqual([500, 500, 201]);
  expect(post.mock.calls[1][0][0].description).toBe("row 500");
});
test("uploadInBatches stops at a failed batch and says which one", async () => {
  const post = vi.fn(async (batch: Row[]) => {
    if (batch[0].description === "row 500") throw new Error("the API answered 400");
    return { imported: batch.length, skipped: 0 };
  });
  await expect(uploadInBatches(rows, post)).rejects.toThrow("batch 2 of 3");
  expect(post).toHaveBeenCalledTimes(2);
});
