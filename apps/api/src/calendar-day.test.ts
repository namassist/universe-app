import { describe, expect, test } from "bun:test";

import { isCalendarDay } from "./calendar-day";

describe("isCalendarDay", () => {
  test("a real day in YYYY-MM-DD", () => {
    expect(isCalendarDay("2026-12-02")).toBe(true);
    expect(isCalendarDay("2024-02-29")).toBe(true);
  });

  test("a day the calendar does not have", () => {
    expect(isCalendarDay("2026-02-30")).toBe(false);
    expect(isCalendarDay("2025-02-29")).toBe(false);
    expect(isCalendarDay("2026-13-01")).toBe(false);
    expect(isCalendarDay("2026-04-31")).toBe(false);
  });

  test("anything but YYYY-MM-DD", () => {
    expect(isCalendarDay("02/03/2026")).toBe(false);
    expect(isCalendarDay("2026-2-3")).toBe(false);
    expect(isCalendarDay("2026-12-02T00:00:00Z")).toBe(false);
    expect(isCalendarDay("")).toBe(false);
  });
});
