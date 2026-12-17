/**
 * Peringkat Operator's periods, without a browser.
 *
 *   cd apps/web && bun test lib/leaderboard-period.test.ts
 */

import { describe, expect, test } from "bun:test";

import {
  customPeriodError,
  isoDay,
  monthPeriod,
  openPeriod,
  periodKindOf,
  pickerView,
  readPeriod,
  weekPeriod,
} from "./leaderboard-period";

describe("periods", () => {
  test("isoDay is the clock's own calendar day", () => {
    expect(isoDay(new Date(2026, 9, 31, 23, 50))).toBe("2026-10-31");
  });

  test("a week runs Monday to Sunday, whichever day was picked", () => {
    const week = { from: "2026-10-26", to: "2026-11-01" };
    expect(weekPeriod("2026-10-26")).toEqual(week);
    expect(weekPeriod("2026-10-31")).toEqual(week);
    /* Sunday is the week's last day, not the next week's first. */
    expect(weekPeriod("2026-11-01")).toEqual(week);
  });

  test("a month runs first to last day, leap years included", () => {
    expect(monthPeriod("2026-10")).toEqual({
      from: "2026-10-01",
      to: "2026-10-31",
    });
    expect(monthPeriod("2028-02")).toEqual({
      from: "2028-02-01",
      to: "2028-02-29",
    });
  });

  test("a custom range must run forwards and fit the API's limit", () => {
    expect(customPeriodError("2026-10-01", "2026-10-31")).toBeNull();
    expect(customPeriodError("2026-10-31", "2026-10-31")).toBeNull();
    expect(customPeriodError("2026-10-31", "2026-10-01")).toBe("reversed");
    expect(customPeriodError("2026-01-01", "2027-01-01")).toBeNull();
    expect(customPeriodError("2026-01-01", "2027-01-02")).toBe("too-long");
  });

  test("an address reads a period the API would read, or none", () => {
    expect(readPeriod("2026-10-01", "2026-10-31")).toEqual({
      from: "2026-10-01",
      to: "2026-10-31",
    });
    for (const [from, to] of [
      ["2026-10-01", undefined],
      [undefined, "2026-10-31"],
      ["2026-02-30", "2026-03-05"],
      ["2026-10-31", "2026-10-01"],
      ["2026-01-01", "2027-01-02"],
      ["0000-01-01", "0000-01-31"],
      ["today", "2026-10-31"],
    ])
      expect(readPeriod(from, to)).toBeNull();
  });

  test("the kind is inferred from the dates", () => {
    expect(periodKindOf({ from: "2026-10-01", to: "2026-10-31" })).toBe(
      "month"
    );
    /* Monday 26 October to Sunday 1 November. */
    expect(periodKindOf({ from: "2026-10-26", to: "2026-11-01" })).toBe("week");
    expect(periodKindOf({ from: "2026-10-27", to: "2026-11-02" })).toBe(
      "custom"
    );
    expect(periodKindOf({ from: "2026-10-01", to: "2026-10-30" })).toBe(
      "custom"
    );
  });

  test("a kind opens on its current period, custom on what was showing", () => {
    const showing = { from: "2026-03-02", to: "2026-03-09" };
    expect(openPeriod("week", showing, "2026-10-28")).toEqual({
      from: "2026-10-26",
      to: "2026-11-01",
    });
    expect(openPeriod("month", showing, "2026-10-28")).toEqual({
      from: "2026-10-01",
      to: "2026-10-31",
    });
    expect(openPeriod("custom", showing, "2026-10-28")).toEqual(showing);
  });
});

describe("what the period picker shows", () => {
  const october = { from: "2026-10-01", to: "2026-10-31" };

  test("the address's period, its kind inferred", () => {
    expect(pickerView(october, null)).toEqual({
      kind: "month",
      period: october,
      error: null,
    });
  });

  test("a custom range over a whole month stays a custom range", () => {
    expect(
      pickerView(october, { kind: "custom", period: october, at: october })
    ).toEqual({ kind: "custom", period: october, error: null });
  });

  test("a refused range stays in the picker with its reason", () => {
    const period = { from: "2026-10-31", to: "2026-10-01" };
    expect(
      pickerView(october, { kind: "custom", period, at: october })
    ).toEqual({ kind: "custom", period, error: "reversed" });
  });

  test("a pick made over another address is forgotten", () => {
    const november = { from: "2026-11-01", to: "2026-11-30" };
    expect(
      pickerView(november, { kind: "custom", period: october, at: october })
    ).toEqual({ kind: "month", period: november, error: null });
  });
});
