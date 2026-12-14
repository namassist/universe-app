import { describe, expect, test } from "bun:test";
import { parseFilters, FTW_FILTER_SPEC } from "@universe/contracts";

import {
  currentHalf,
  isRangeInvalid,
  resolveFtwHalves,
  resolveFtwRange,
  siteToday,
} from "../ftw-clock";

/** A local-time moment: the site clock is the server's local one. */
const at = (y: number, m: number, d: number, h: number, min = 0) =>
  new Date(y, m - 1, d, h, min, 0);

const filters = (query: Record<string, string>) =>
  parseFilters(FTW_FILTER_SPEC, (name) => query[name]);

describe("today across midnight", () => {
  test("23:59 is still the day, 00:00 is the next", () => {
    expect(siteToday(at(2026, 12, 14, 23, 59))).toBe("2026-12-14");
    expect(siteToday(at(2026, 12, 15, 0, 0))).toBe("2026-12-15");
  });

  test("the presets move with it, across a month end", () => {
    const f = (preset: string, now: Date) =>
      resolveFtwRange(filters({ date: preset }).date, now);
    expect(f("today", at(2026, 12, 31, 23, 59))).toEqual({
      from: "2026-12-31",
      to: "2026-12-31",
    });
    expect(f("today", at(2027, 1, 1, 0, 1))).toEqual({
      from: "2027-01-01",
      to: "2027-01-01",
    });
    expect(f("yesterday", at(2027, 1, 1, 0, 1))).toEqual({
      from: "2026-12-31",
      to: "2026-12-31",
    });
    expect(f("last.7", at(2026, 12, 14, 9))).toEqual({
      from: "2026-12-08",
      to: "2026-12-14",
    });
    expect(f("last.30", at(2027, 1, 5, 9))).toEqual({
      from: "2026-12-07",
      to: "2027-01-05",
    });
  });

  test("an absent date is today; a day or a range reads as written", () => {
    const now = at(2026, 12, 14, 9);
    expect(resolveFtwRange(filters({}).date, now)).toEqual({
      from: "2026-12-14",
      to: "2026-12-14",
    });
    expect(
      resolveFtwRange(filters({ date: "on.2026-11-02" }).date, now)
    ).toEqual({ from: "2026-11-02", to: "2026-11-02" });
    expect(
      resolveFtwRange(
        filters({ date: "between.2026-11-02,2026-11-09" }).date,
        now
      )
    ).toEqual({ from: "2026-11-02", to: "2026-11-09" });
  });
});

describe("the current upload half across noon", () => {
  test("11:59 is half 1, 12:00 is half 2", () => {
    expect(currentHalf(at(2026, 12, 14, 11, 59))).toBe("1");
    expect(currentHalf(at(2026, 12, 14, 12, 0))).toBe("2");
    expect(currentHalf(at(2026, 12, 14, 0, 0))).toBe("1");
    expect(currentHalf(at(2026, 12, 14, 23, 59))).toBe("2");
  });

  test("the default Shift is the half the site is in", () => {
    expect(resolveFtwHalves(filters({}).shift, at(2026, 12, 14, 9))).toEqual([
      "1",
    ]);
    expect(resolveFtwHalves(filters({}).shift, at(2026, 12, 14, 15))).toEqual([
      "2",
    ]);
  });

  test("all, both halves, and none-of read as no narrowing or the other half", () => {
    const now = at(2026, 12, 14, 9);
    expect(resolveFtwHalves(filters({ shift: "all" }).shift, now)).toBeNull();
    expect(
      resolveFtwHalves(filters({ shift: "in.1,2" }).shift, now)
    ).toBeNull();
    expect(resolveFtwHalves(filters({ shift: "in.9" }).shift, now)).toEqual([
      "1",
    ]);
    expect(resolveFtwHalves(filters({ shift: "in.2" }).shift, now)).toEqual([
      "2",
    ]);
    expect(resolveFtwHalves(filters({ shift: "notin.1" }).shift, now)).toEqual([
      "2",
    ]);
  });
});

describe("the grammar of the two fields", () => {
  test("all is refused on Tanggal and falls back to today", () => {
    expect(filters({ date: "all" }).date).toEqual({
      type: "date",
      operator: "today",
      value: "",
    });
  });

  test("a range problem is told apart from a malformed value", () => {
    expect(isRangeInvalid("between.2026-12-14,2026-12-01")).toBe(true);
    expect(isRangeInvalid("between.2026-01-01,2026-12-01")).toBe(true);
    expect(isRangeInvalid("between.2026-11-01,2027-01-01")).toBe(false); // 62 days
    expect(isRangeInvalid("between.2026-11-01,2027-01-02")).toBe(true); // 63 days
    expect(isRangeInvalid("last.7")).toBe(false);
    expect(isRangeInvalid(undefined)).toBe(false);
  });
});
