import { afterAll, describe, expect, it } from "vitest";
const zone = process.env.TZ;
process.env.TZ = "Europe/Berlin";
import { fallenRecords, recordRows, records } from "../motivation/records";
import { session } from "./fixtures";

afterAll(() => {
  if (zone === undefined) delete process.env.TZ;
  else process.env.TZ = zone;
});
const at = (m: number, d: number, hh = 20) => new Date(2026, m - 1, d, hh).getTime();
const work = (start: number, more: Parameters<typeof session>[0] = {}) => session({ start, end: start + 3_600_000, active_min: 30, steps: { "rust-book": 1 }, ...more });

describe("records", () => {
  it("is empty before any working session", () => {
    expect(records([])).toEqual({ bestWeek: null, mostPages: null, longest: null });
    expect(records([session({ start: at(3, 2), active_min: 5 })])).toEqual({ bestWeek: null, mostPages: null, longest: null });
    expect(recordRows(records([]))).toEqual([]);
  });
  it("takes the week with the most evenings, ties to more active minutes", () => {
    const r = records([
      // Week of 2 March: 2 evenings, 60 minutes.
      work(at(3, 2)),
      work(at(3, 3)),
      // Week of 9 March: 2 evenings, 100 minutes.
      work(at(3, 9), { active_min: 50 }),
      work(at(3, 11), { active_min: 50 }),
      // Two sessions in one evening are one evening.
      work(at(3, 16)),
      work(at(3, 16, 23)),
    ]);
    expect(r.bestWeek).toEqual({ week: "2026-W11", monday: "2026-03-09", evenings: 2, minutes: 100 });
  });
  it("adds the pages of one evening and keeps the longest session", () => {
    const r = records([work(at(3, 2), { pages: ["a", "b", "c"] }), work(at(3, 2, 23), { pages: ["d", "e", "f", "g"] }), work(at(3, 4), { pages: ["h"], active_min: 85 })]);
    expect(r.mostPages).toEqual({ pages: 7, date: "2026-03-02" });
    expect(r.longest).toEqual({ minutes: 85, date: "2026-03-04" });
    expect(recordRows(r)).toEqual([
      ["Best week", "2 evenings \u00b7 week of 2 Mar"],
      ["Most pages in an evening", "7 \u00b7 2 Mar"],
      ["Longest working session", "1 h 25 min \u00b7 4 Mar"],
    ]);
  });
  it("says a record fell only when an earlier one existed and was beaten", () => {
    const first = work(at(3, 2), { pages: ["a", "b"], active_min: 40 });
    // The very first session sets all three, but none "fell".
    expect(fallenRecords([first], first)).toEqual([]);
    const equal = work(at(3, 9), { pages: ["c", "d"], active_min: 40 });
    expect(fallenRecords([first, equal], equal)).toEqual([]);
    const better = work(at(3, 16), { pages: ["e", "f", "g", "h", "i", "j"], active_min: 41 });
    expect(fallenRecords([first, equal, better], better)).toEqual(["New record: most pages in an evening (6)", "New record: longest working session (41 min)"]);
    // A second evening in the same week beats the best week of 1.
    const again = work(at(3, 17), { pages: ["k"], active_min: 10 });
    expect(fallenRecords([first, equal, better, again], again)).toEqual(["New record: best week (2 evenings)"]);
  });
});
