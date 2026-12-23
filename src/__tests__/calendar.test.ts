import { afterAll, describe, expect, it } from "vitest";
// Dates are read in a European zone with daylight saving time.
const zone = process.env.TZ;
process.env.TZ = "Europe/Berlin";
import {
  addDays,
  dayLabel,
  durationText,
  eveningDate,
  goalFor,
  isWorking,
  mondayOf,
  monthKey,
  monthTitle,
  previousMonth,
  shortDate,
  weekDots,
  weekEvenings,
  weekKey,
  weekLabel,
} from "../motivation/calendar";
import { session } from "./fixtures";

afterAll(() => {
  if (zone === undefined) delete process.env.TZ;
  else process.env.TZ = zone;
});
/** Local time in Berlin. */
const at = (y: number, m: number, d: number, hh = 0, mm = 0) => new Date(y, m - 1, d, hh, mm).getTime();
const worked = (start: number) => session({ start, end: start + 3_600_000, steps: { "rust-book": 1 } });

describe("calendar", () => {
  it("reads times in the test's zone", () => {
    expect(new Date(Date.UTC(2026, 0, 15, 12)).getHours()).toBe(13);
    expect(new Date(Date.UTC(2026, 6, 15, 12)).getHours()).toBe(14);
  });
  it("runs days from 04:00 to 04:00, so a 00:30 session counts for the evening before", () => {
    expect(eveningDate(at(2026, 3, 3, 0, 30))).toBe("2026-03-02");
    expect(eveningDate(at(2026, 3, 3, 3, 59))).toBe("2026-03-02");
    expect(eveningDate(at(2026, 3, 3, 4, 0))).toBe("2026-03-03");
    expect(eveningDate(at(2026, 3, 1, 1, 0))).toBe("2026-02-28");
    expect(eveningDate(at(2027, 1, 1, 2, 0))).toBe("2026-12-31");
  });
  it("counts ISO weeks over a year end", () => {
    expect(weekKey("2026-12-31")).toBe("2026-W53");
    expect(weekKey("2027-01-01")).toBe("2026-W53");
    expect(weekKey("2027-01-04")).toBe("2027-W01");
    expect(weekKey("2025-12-29")).toBe("2026-W01");
    expect(weekKey("2026-03-02")).toBe("2026-W10");
    expect(mondayOf("2027-01-03")).toBe("2026-12-28");
  });
  it("keeps whole days across the daylight saving changes", () => {
    // 29 March 2026: 02:00 jumps to 03:00. 03:30 still belongs to Saturday's evening.
    expect(eveningDate(at(2026, 3, 29, 3, 30))).toBe("2026-03-28");
    expect(eveningDate(at(2026, 3, 29, 4, 0))).toBe("2026-03-29");
    // 25 October 2026: 03:00 goes back to 02:00.
    expect(eveningDate(at(2026, 10, 25, 1, 30))).toBe("2026-10-24");
    expect(addDays("2026-03-28", 1)).toBe("2026-03-29");
    expect(addDays("2026-10-24", 2)).toBe("2026-10-26");
    const dots = weekDots([worked(at(2026, 3, 28, 22, 0))], at(2026, 3, 29, 20, 0));
    expect(dots.map((d) => d.date)).toEqual(["2026-03-23", "2026-03-24", "2026-03-25", "2026-03-26", "2026-03-27", "2026-03-28", "2026-03-29"]);
    expect(dots.map((d) => d.evening)).toEqual([false, false, false, false, false, true, false]);
    expect(dots.map((d) => d.today)).toEqual([false, false, false, false, false, false, true]);
  });
  it("counts a session as working with a step, check, page, finish or piece, or 10 active minutes", () => {
    expect(isWorking(session({ active_min: 9 }))).toBe(false);
    expect(isWorking(session({ active_min: 10 }))).toBe(true);
    expect(isWorking(session({ pages: ["rust-book/ch01-03-hello-cargo"] }))).toBe(true);
    expect(isWorking(session({ checks: 1 }))).toBe(true);
    expect(isWorking(session({ finished: ["rust-book"] }))).toBe(true);
    expect(isWorking(session({ writing: ["on-cities"] }))).toBe(true);
    expect(isWorking(session({ steps: { bandit: 0 } }))).toBe(false);
  });
  it('says "Tonight" from 17:00 to 03:59 and "Today" from 04:00', () => {
    expect(dayLabel(at(2026, 3, 5, 17, 0))).toBe("Tonight");
    expect(dayLabel(at(2026, 3, 5, 23, 59))).toBe("Tonight");
    expect(dayLabel(at(2026, 3, 6, 3, 59))).toBe("Tonight");
    expect(dayLabel(at(2026, 3, 6, 4, 0))).toBe("Today");
    expect(dayLabel(at(2026, 3, 6, 16, 59))).toBe("Today");
  });
  it('says "New week" only on a Monday without an evening', () => {
    const monday = at(2026, 3, 2, 19, 30);
    expect(weekLabel([], monday)).toBe("New week");
    expect(weekLabel([worked(at(2026, 3, 2, 18, 0))], monday)).toBe("This week");
    // Thursday of an empty week.
    expect(weekLabel([], at(2026, 3, 5, 19, 30))).toBe("This week");
    // Monday 02:00 is still Sunday's evening.
    expect(weekLabel([], at(2026, 3, 2, 2, 0))).toBe("This week");
    // Last week's evenings are not this week's.
    expect(weekEvenings([worked(at(2026, 3, 1, 20, 0))], "2026-W10")).toBe(0);
    expect(weekEvenings([worked(at(2026, 3, 2, 20, 0)), worked(at(2026, 3, 2, 22, 0)), worked(at(2026, 3, 4, 20, 0))], "2026-W10")).toBe(2);
  });
  it("carries a goal into later weeks until it changes; 0 is no goal", () => {
    expect(goalFor({ "2026-W10": 3 }, "2026-W12")).toBe(3);
    expect(goalFor({ "2026-W10": 3 }, "2026-W09")).toBe(0);
    expect(goalFor({ "2026-W10": 3, "2026-W11": 0 }, "2026-W12")).toBe(0);
    expect(goalFor({ "2026-W52": 2, "2027-W01": 4 }, "2027-W02")).toBe(4);
  });
  it("names months, days and durations", () => {
    expect(monthKey("2026-11-30")).toBe("2026-11");
    expect(previousMonth("2027-01")).toBe("2026-12");
    expect(monthTitle("2026-11")).toBe("November 2026");
    expect(shortDate("2026-12-03")).toBe("3 Dec");
    expect(durationText(42)).toBe("42 min");
    expect(durationText(85)).toBe("1 h 25 min");
    expect(durationText(120)).toBe("2 h");
  });
});
