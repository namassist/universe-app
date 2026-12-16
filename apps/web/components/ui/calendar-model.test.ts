import { describe, expect, test } from "bun:test";

import {
  activePreset,
  addDays,
  clickDay,
  dayMark,
  isDisabled,
  monthGrid,
  NO_SELECTION,
  selectionOf,
  selectionToDraft,
  shiftMonth,
  stepOf,
} from "./calendar-model";

describe("monthGrid", () => {
  test("starts on a Monday and holds six full weeks", () => {
    const grid = monthGrid({ year: 2027, month: 0 });
    expect(grid).toHaveLength(6);
    for (const week of grid) expect(week).toHaveLength(7);
    // 1 Jan 2027 is a Friday: the first row leads with Mon 28 to Thu 31 Dec.
    expect(grid[0]!.map((c) => c.iso)).toEqual([
      "2026-12-28",
      "2026-12-29",
      "2026-12-30",
      "2026-12-31",
      "2027-01-01",
      "2027-01-02",
      "2027-01-03",
    ]);
    expect(grid[0]!.map((c) => c.inMonth)).toEqual([
      false,
      false,
      false,
      false,
      true,
      true,
      true,
    ]);
  });

  test("a month starting on Monday has no leading days", () => {
    // 1 Feb 2027 is a Monday.
    const grid = monthGrid({ year: 2027, month: 1 });
    expect(grid[0]![0]).toEqual({ iso: "2027-02-01", day: 1, inMonth: true });
  });

  test("a month starting on Sunday leads with six days", () => {
    // 1 Aug 2027 is a Sunday.
    const grid = monthGrid({ year: 2027, month: 7 });
    expect(grid[0]![6]!.iso).toBe("2027-08-01");
    expect(grid[0]![0]!.iso).toBe("2027-07-26");
  });

  test("crosses into the next year at the end of December", () => {
    const last = monthGrid({ year: 2026, month: 11 }).at(-1)!;
    expect(last.at(-1)!.iso).toBe("2027-01-10");
    expect(last.at(-1)!.inMonth).toBe(false);
  });

  test("a leap February has 29 days", () => {
    const days = monthGrid({ year: 2028, month: 1 })
      .flat()
      .filter((c) => c.inMonth);
    expect(days).toHaveLength(29);
  });
});

describe("shiftMonth", () => {
  test("moves across year boundaries both ways", () => {
    expect(shiftMonth({ year: 2026, month: 11 }, 1)).toEqual({
      year: 2027,
      month: 0,
    });
    expect(shiftMonth({ year: 2027, month: 0 }, -1)).toEqual({
      year: 2026,
      month: 11,
    });
    expect(shiftMonth({ year: 2027, month: 5 }, -18)).toEqual({
      year: 2025,
      month: 11,
    });
  });
});

describe("click state", () => {
  test("one click is a pending start that applies as a single day", () => {
    const sel = clickDay(NO_SELECTION, "2027-01-15");
    expect(sel).toEqual({ start: "2027-01-15", end: null });
    expect(stepOf(sel)).toBe("end");
    expect(selectionToDraft(sel)).toEqual({
      operator: "on",
      value: "2027-01-15",
    });
  });

  test("a second click completes a range", () => {
    const sel = clickDay({ start: "2027-01-15", end: null }, "2027-02-03");
    expect(sel).toEqual({ start: "2027-01-15", end: "2027-02-03" });
    expect(stepOf(sel)).toBe("apply");
    expect(selectionToDraft(sel)).toEqual({
      operator: "between",
      value: "2027-01-15,2027-02-03",
    });
  });

  test("a reversed range is normalised", () => {
    const sel = clickDay({ start: "2027-02-03", end: null }, "2027-01-15");
    expect(sel).toEqual({ start: "2027-01-15", end: "2027-02-03" });
  });

  test("the same day twice is one day", () => {
    const sel = clickDay({ start: "2027-01-15", end: null }, "2027-01-15");
    expect(selectionToDraft(sel)).toEqual({
      operator: "on",
      value: "2027-01-15",
    });
  });

  test("a click after a completed range starts over", () => {
    const sel = clickDay(
      { start: "2027-01-15", end: "2027-02-03" },
      "2027-03-01"
    );
    expect(sel).toEqual({ start: "2027-03-01", end: null });
  });

  test("nothing picked means nothing to apply", () => {
    expect(stepOf(NO_SELECTION)).toBe("start");
    expect(selectionToDraft(NO_SELECTION)).toBeNull();
  });

  test("a disabled day changes nothing", () => {
    const sel = { start: "2027-01-15", end: null };
    expect(clickDay(sel, "2027-01-01", "2027-01-10")).toBe(sel);
    expect(clickDay(sel, "2027-01-30", undefined, "2027-01-20")).toBe(sel);
  });
});

describe("disabled days", () => {
  test("only days outside min and max are disabled, bounds included", () => {
    expect(isDisabled("2027-01-09", "2027-01-10", "2027-01-20")).toBe(true);
    expect(isDisabled("2027-01-10", "2027-01-10", "2027-01-20")).toBe(false);
    expect(isDisabled("2027-01-20", "2027-01-10", "2027-01-20")).toBe(false);
    expect(isDisabled("2027-01-21", "2027-01-10", "2027-01-20")).toBe(true);
    expect(isDisabled("2099-01-01")).toBe(false);
  });
});

describe("applied values", () => {
  test("an applied day or range comes back as a selection", () => {
    expect(selectionOf("on", "2027-01-15")).toEqual({
      start: "2027-01-15",
      end: "2027-01-15",
    });
    expect(selectionOf("between", "2027-01-15,2027-02-03")).toEqual({
      start: "2027-01-15",
      end: "2027-02-03",
    });
    expect(selectionOf("expired", "")).toEqual(NO_SELECTION);
  });

  test("a preset highlights when the value is that preset", () => {
    const presets = ["expired", "within.7", "empty"];
    expect(activePreset("within.7", presets)).toBe("within.7");
    expect(activePreset("on", presets)).toBeNull();
    expect(activePreset("within.60", presets)).toBeNull();
  });
});

describe("dayMark and addDays", () => {
  test("marks the ends and the days between", () => {
    const sel = { start: "2027-01-30", end: "2027-02-02" };
    expect(dayMark(sel, "2027-01-30")).toEqual({
      start: true,
      end: false,
      inside: false,
    });
    expect(dayMark(sel, "2027-01-31").inside).toBe(true);
    expect(dayMark(sel, "2027-02-02").end).toBe(true);
    expect(dayMark(sel, "2027-02-03")).toEqual({
      start: false,
      end: false,
      inside: false,
    });
  });

  test("addDays crosses month and year ends", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2027-03-01", -1)).toBe("2027-02-28");
    expect(addDays("2027-01-01", -7)).toBe("2026-12-25");
  });
});

describe("clickDay, one day only", () => {
  const one = (
    sel: Parameters<typeof clickDay>[0],
    iso: string,
    max?: string
  ) => clickDay(sel, iso, undefined, max, true);

  test("a click picks that day, and the next click replaces it", () => {
    const first = one(NO_SELECTION, "2027-01-02");
    expect(selectionToDraft(first)).toEqual({
      operator: "on",
      value: "2027-01-02",
    });
    for (const iso of ["2027-01-05", "2027-01-01"])
      expect(selectionToDraft(one(first, iso))).toEqual({
        operator: "on",
        value: iso,
      });
  });

  test("a disabled day changes nothing", () => {
    const sel = one(NO_SELECTION, "2027-01-02");
    expect(one(sel, "2027-01-09", "2027-01-05")).toEqual(sel);
  });
});
