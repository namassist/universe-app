/**
 * The date filter's calendar arithmetic, without a browser.
 *
 *   cd apps/web && bun test lib/date-range.test.ts
 */

import { describe, expect, test } from "bun:test";

import {
  addDays,
  addMonths,
  clickDay,
  formatRange,
  isIsoDate,
  isIsoMonth,
  monthGrid,
  monthRange,
  presetRange,
  rangeIssue,
  spanDays,
  type RangeLabels,
} from "./date-range";

const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "Mei",
  "Jun",
  "Jul",
  "Agu",
  "Sep",
  "Okt",
  "Nov",
  "Des",
] as const;
const LABELS: RangeLabels = {
  months: MONTHS,
  since: "sejak",
  until: "s.d.",
  pick: "Pilih tanggal",
};
const TODAY = "2026-12-01";

describe("isIsoDate / isIsoMonth", () => {
  test("accept only real calendar days", () => {
    expect(isIsoDate("2026-12-01")).toBe(true);
    expect(isIsoDate("2028-02-29")).toBe(true);
    expect(isIsoDate("2026-02-29")).toBe(false);
    expect(isIsoDate("2026-13-01")).toBe(false);
    expect(isIsoDate("2026-1-01")).toBe(false);
    expect(isIsoDate("2026-12-01T00:00")).toBe(false);
    expect(isIsoDate("")).toBe(false);
  });

  test("a month is YYYY-MM with a real month", () => {
    expect(isIsoMonth("2026-12")).toBe(true);
    expect(isIsoMonth("2026-00")).toBe(false);
    expect(isIsoMonth("2026-12-01")).toBe(false);
  });
});

describe("addDays / addMonths / spanDays", () => {
  test("cross month and year boundaries", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
    expect(addMonths("2026-12", 1)).toBe("2027-01");
    expect(addMonths("2026-01", -1)).toBe("2025-12");
  });

  test("a span counts both ends", () => {
    expect(spanDays("2026-12-01", "2026-12-01")).toBe(1);
    expect(spanDays("2026-11-25", "2026-12-01")).toBe(7);
  });
});

describe("monthGrid", () => {
  test("starts on Monday and pads the days before the first", () => {
    // 1 December 2026 is a Tuesday: one blank (Monday), then the 1st.
    const grid = monthGrid("2026-12");
    expect(grid[0]).toBeNull();
    expect(grid[1]).toBe("2026-12-01");
    expect(grid.filter(Boolean)).toHaveLength(31);
  });

  test("a month that starts on Monday has no padding", () => {
    // 1 June 2026 is a Monday.
    expect(monthGrid("2026-06")[0]).toBe("2026-06-01");
  });

  test("a month that starts on Sunday has six blanks", () => {
    // 1 November 2026 is a Sunday.
    const grid = monthGrid("2026-11");
    expect(grid.slice(0, 6).every((d) => d === null)).toBe(true);
    expect(grid[6]).toBe("2026-11-01");
  });
});

describe("clickDay", () => {
  test("range: the first click starts, the second ends", () => {
    const a = clickDay({ from: null, to: null }, "2026-11-20", "range");
    expect(a).toEqual({ from: "2026-11-20", to: null });
    expect(clickDay(a, "2026-11-25", "range")).toEqual({
      from: "2026-11-20",
      to: "2026-11-25",
    });
  });

  test("range: a click before the start restarts from there", () => {
    expect(
      clickDay({ from: "2026-11-20", to: null }, "2026-11-10", "range")
    ).toEqual({ from: "2026-11-10", to: null });
  });

  test("range: a click after a finished range starts a new one", () => {
    expect(
      clickDay({ from: "2026-11-20", to: "2026-11-25" }, "2026-11-27", "range")
    ).toEqual({ from: "2026-11-27", to: null });
  });

  test("range: the same day twice is a one-day range", () => {
    expect(
      clickDay({ from: "2026-11-20", to: null }, "2026-11-20", "range")
    ).toEqual({ from: "2026-11-20", to: "2026-11-20" });
  });

  test("day: one click is the whole selection", () => {
    expect(
      clickDay({ from: "2026-11-20", to: "2026-11-25" }, "2026-11-27", "day")
    ).toEqual({ from: "2026-11-27", to: "2026-11-27" });
  });
});

describe("monthRange", () => {
  test("ends at max when the month is still running", () => {
    expect(monthRange("2026-12", "2026-12-17")).toEqual({
      from: "2026-12-01",
      to: "2026-12-17",
    });
    expect(monthRange("2026-11", "2026-12-17")).toEqual({
      from: "2026-11-01",
      to: "2026-11-30",
    });
  });

  test("a year below 100 stays that year", () => {
    expect(monthRange("0050-01")).toEqual({
      from: "0050-01-01",
      to: "0050-01-31",
    });
    expect(addMonths("0050-12", 1)).toBe("0051-01");
  });

  test("covers the first to the last day", () => {
    expect(monthRange("2026-02")).toEqual({
      from: "2026-02-01",
      to: "2026-02-28",
    });
    expect(monthRange("2028-02")).toEqual({
      from: "2028-02-01",
      to: "2028-02-29",
    });
  });
});

describe("presetRange", () => {
  test("end today", () => {
    expect(presetRange("today", TODAY)).toEqual({ from: TODAY, to: TODAY });
    expect(presetRange("last7", TODAY)).toEqual({
      from: "2026-11-25",
      to: TODAY,
    });
    expect(presetRange("last30", TODAY)).toEqual({
      from: "2026-11-02",
      to: TODAY,
    });
    expect(presetRange("thisMonth", "2026-12-17")).toEqual({
      from: "2026-12-01",
      to: "2026-12-17",
    });
  });

  test("this week starts on Monday", () => {
    // 3 December 2026 is a Thursday; its Monday is 30 November.
    expect(presetRange("thisWeek", "2026-12-03")).toEqual({
      from: "2026-11-30",
      to: "2026-12-03",
    });
    // On a Monday the week is that one day so far.
    expect(presetRange("thisWeek", "2026-11-30")).toEqual({
      from: "2026-11-30",
      to: "2026-11-30",
    });
  });
});

describe("rangeIssue", () => {
  test("a complete range inside the limits has none", () => {
    expect(
      rangeIssue({ from: "2026-11-01", to: TODAY }, { maxSpanDays: 31 })
    ).toBeNull();
  });

  test("names what is wrong", () => {
    expect(rangeIssue({ from: TODAY, to: "2026-11-01" }, {})).toBe("reversed");
    expect(
      rangeIssue({ from: "2026-10-01", to: TODAY }, { maxSpanDays: 55 })
    ).toBe("tooLong");
    expect(rangeIssue({ from: TODAY, to: "2026-12-02" }, { max: TODAY })).toBe(
      "afterMax"
    );
    expect(rangeIssue({ from: null, to: null }, {})).toBe("empty");
  });

  test("an open end is only allowed when asked for", () => {
    expect(rangeIssue({ from: TODAY, to: null }, {})).toBe("open");
    expect(rangeIssue({ from: TODAY, to: null }, { openEnded: true })).toBe(
      null
    );
    expect(rangeIssue({ from: null, to: TODAY }, { openEnded: true })).toBe(
      null
    );
  });

  test("an open range has no span to be too long", () => {
    expect(
      rangeIssue(
        { from: "2020-01-01", to: null },
        { openEnded: true, maxSpanDays: 30 }
      )
    ).toBeNull();
  });
});

describe("formatRange", () => {
  test("drops the year inside the current one", () => {
    expect(
      formatRange({ from: "2026-11-25", to: TODAY }, "range", TODAY, LABELS)
    ).toBe("25 Nov – 1 Des");
  });

  test("names the year when the range crosses one, or is not this one", () => {
    expect(
      formatRange(
        { from: "2025-12-28", to: "2026-01-03" },
        "range",
        TODAY,
        LABELS
      )
    ).toBe("28 Des 2025 – 3 Jan 2026");
    expect(
      formatRange(
        { from: "2025-03-01", to: "2025-03-05" },
        "range",
        TODAY,
        LABELS
      )
    ).toBe("1 Mar – 5 Mar 2025");
  });

  test("one day reads as one day", () => {
    expect(
      formatRange({ from: TODAY, to: TODAY }, "range", TODAY, LABELS)
    ).toBe("1 Des");
    expect(formatRange({ from: TODAY, to: TODAY }, "day", TODAY, LABELS)).toBe(
      "1 Des 2026"
    );
  });

  test("a month reads as the month", () => {
    expect(formatRange(monthRange("2026-12"), "month", TODAY, LABELS)).toBe(
      "Des 2026"
    );
  });

  test("open ends say so", () => {
    expect(
      formatRange({ from: "2026-11-24", to: null }, "range", TODAY, LABELS)
    ).toBe("sejak 24 Nov");
    expect(
      formatRange({ from: null, to: "2026-11-24" }, "range", TODAY, LABELS)
    ).toBe("s.d. 24 Nov");
    expect(formatRange({ from: null, to: null }, "range", TODAY, LABELS)).toBe(
      "Pilih tanggal"
    );
  });
});
