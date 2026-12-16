import { describe, expect, test } from "bun:test";

import {
  activePreset,
  addDays,
  clampMonth,
  clickDay,
  dayMark,
  focusInView,
  isDisabled,
  monthGrid,
  monthOutOfRange,
  NO_SELECTION,
  sameDayIn,
  selectionOf,
  selectionToDraft,
  shiftMonth,
  stepMonthPicker,
  stepOf,
  yearOutOfRange,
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

describe("monthOutOfRange", () => {
  test("a month is out only when every one of its days is", () => {
    const min = "2026-03-15";
    const max = "2026-09-10";
    expect(monthOutOfRange({ year: 2026, month: 1 }, min, max)).toBe(true);
    // March holds the 15th onward, September up to the 10th: both pickable.
    expect(monthOutOfRange({ year: 2026, month: 2 }, min, max)).toBe(false);
    expect(monthOutOfRange({ year: 2026, month: 8 }, min, max)).toBe(false);
    expect(monthOutOfRange({ year: 2026, month: 9 }, min, max)).toBe(true);
  });

  test("with no bounds, no month is out", () => {
    expect(monthOutOfRange({ year: 1999, month: 0 })).toBe(false);
  });
});

describe("yearOutOfRange", () => {
  test("the stepper stops at the last year holding a pickable day", () => {
    const min = "2025-12-31";
    const max = "2027-01-01";
    expect(yearOutOfRange(2024, min, max)).toBe(true);
    expect(yearOutOfRange(2025, min, max)).toBe(false);
    expect(yearOutOfRange(2027, min, max)).toBe(false);
    expect(yearOutOfRange(2028, min, max)).toBe(true);
    expect(yearOutOfRange(1900)).toBe(false);
  });
});

describe("sameDayIn", () => {
  test("keeps the day of the month", () => {
    expect(sameDayIn("2026-12-16", { year: 2027, month: 4 })).toBe(
      "2027-05-16"
    );
  });

  test("a day the month lacks becomes its last", () => {
    expect(sameDayIn("2027-01-31", { year: 2027, month: 1 })).toBe(
      "2027-02-28"
    );
    expect(sameDayIn("2027-01-31", { year: 2028, month: 1 })).toBe(
      "2028-02-29"
    );
  });

  test("lands inside the bounds when the month straddles one", () => {
    const m = { year: 2026, month: 2 };
    expect(sameDayIn("2026-01-05", m, "2026-03-15")).toBe("2026-03-15");
    expect(sameDayIn("2026-01-25", m, undefined, "2026-03-10")).toBe(
      "2026-03-10"
    );
  });
});

describe("stepMonthPicker", () => {
  const may = { year: 2026, month: 4 };

  test("arrows walk the three-column grid", () => {
    expect(stepMonthPicker(may, "ArrowLeft")).toEqual({ year: 2026, month: 3 });
    expect(stepMonthPicker(may, "ArrowRight")).toEqual({
      year: 2026,
      month: 5,
    });
    expect(stepMonthPicker(may, "ArrowUp")).toEqual({ year: 2026, month: 1 });
    expect(stepMonthPicker(may, "ArrowDown")).toEqual({ year: 2026, month: 7 });
  });

  test("Home and End go to the year's ends", () => {
    expect(stepMonthPicker(may, "Home")).toEqual({ year: 2026, month: 0 });
    expect(stepMonthPicker(may, "End")).toEqual({ year: 2026, month: 11 });
  });

  test("walking off the grid changes the year", () => {
    expect(stepMonthPicker({ year: 2026, month: 0 }, "ArrowLeft")).toEqual({
      year: 2025,
      month: 11,
    });
    expect(stepMonthPicker({ year: 2026, month: 10 }, "ArrowDown")).toEqual({
      year: 2027,
      month: 1,
    });
  });

  test("any other key is not a move", () => {
    expect(stepMonthPicker(may, "Enter")).toBeNull();
  });
});

describe("focusInView", () => {
  // The view shows December 2026 and January 2027.
  const view = { year: 2026, month: 11 };

  test("a focus on a shown month stays", () => {
    expect(focusInView("2026-12-16", view)).toBe("2026-12-16");
    expect(focusInView("2027-01-31", view)).toBe("2027-01-31");
  });

  test("a focus behind the view moves to the first month shown", () => {
    expect(focusInView("2026-10-31", view)).toBe("2026-12-31");
  });

  test("a focus ahead of the view moves to the second month shown", () => {
    expect(focusInView("2027-04-30", view)).toBe("2027-01-30");
  });

  test("and stays inside the bounds", () => {
    expect(focusInView("2026-10-05", view, "2026-12-20")).toBe("2026-12-20");
  });
});

describe("clampMonth", () => {
  const min = "2026-03-15";
  const max = "2026-09-10";

  test("a month with a pickable day stays", () => {
    expect(clampMonth({ year: 2026, month: 2 }, min, max)).toEqual({
      year: 2026,
      month: 2,
    });
  });

  test("a month past a bound becomes the bound's month", () => {
    expect(clampMonth({ year: 2029, month: 0 }, min, max)).toEqual({
      year: 2026,
      month: 8,
    });
    expect(clampMonth({ year: 2020, month: 11 }, min, max)).toEqual({
      year: 2026,
      month: 2,
    });
  });

  test("with no bounds, every month stays", () => {
    expect(clampMonth({ year: 1999, month: 4 })).toEqual({
      year: 1999,
      month: 4,
    });
  });
});
