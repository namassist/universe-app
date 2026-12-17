/**
 * Peringkat Operator's period and table helpers, without a browser.
 *
 *   cd apps/web && bun test components/menus/leaderboard-rows.test.ts
 */

import { describe, expect, test } from "bun:test";

import {
  boardTabs,
  customPeriodError,
  isoDay,
  matchesSearch,
  monthPeriod,
  operationRatio,
  percentOf,
  podiumGap,
  podiumOrder,
  signedPoints,
  sleepDuration,
  sleepFigure,
  splitUnits,
  weekPeriod,
} from "./leaderboard-rows";

describe("signedPoints", () => {
  test("a gain carries its plus, a loss a true minus sign", () => {
    expect(signedPoints(25)).toBe("+25");
    expect(signedPoints(-15)).toBe("−15");
    expect(signedPoints(0)).toBe("0");
  });
});

describe("matchesSearch", () => {
  const row = { nik: "50721065", name: "Ali Usman" };

  test("an empty search keeps everyone", () => {
    expect(matchesSearch(row, "")).toBe(true);
    expect(matchesSearch(row, "   ")).toBe(true);
  });

  test("by name, whatever the case", () => {
    expect(matchesSearch(row, "usman")).toBe(true);
    expect(matchesSearch(row, "budi")).toBe(false);
  });

  test("by NIK", () => {
    expect(matchesSearch(row, "7210")).toBe(true);
  });
});

describe("periods", () => {
  test("isoDay is the browser's own calendar day", () => {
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
});

describe("columns", () => {
  test("the operation ratio is operated over rostered shifts", () => {
    expect(operationRatio(20, 27)).toBe("20/27");
  });

  test("a percentage is whole, and nothing over nothing is no figure", () => {
    expect(percentOf(25, 27)).toBe(93);
    expect(percentOf(0, 0)).toBeNull();
  });

  test("sleep is hours and minutes, in the reader's language", () => {
    expect(sleepDuration(444, "id")).toBe("7 j 24 m");
    expect(sleepDuration(444, "en")).toBe("7 h 24 m");
    expect(sleepDuration(360, "id")).toBe("6 j 0 m");
    expect(sleepDuration(45, "en")).toBe("0 h 45 m");
    expect(sleepDuration(null, "id")).toBeNull();
  });

  test("a row's sleep, or a dash where there is none to show", () => {
    expect(
      sleepFigure({ ftwObliged: true, sleepAvgMinutes: 444 }, "id")
    ).toEqual({ text: "7 j 24 m", exempt: false });
    /* Owes a filing and has none: a dash, with nothing to explain. */
    expect(
      sleepFigure({ ftwObliged: true, sleepAvgMinutes: null }, "id")
    ).toEqual({ text: "—", exempt: false });
    /* Owes none: the dash says why. */
    expect(
      sleepFigure({ ftwObliged: false, sleepAvgMinutes: null }, "id")
    ).toEqual({ text: "—", exempt: true });
  });

  test("three units are shown, the rest counted", () => {
    const units = ["DT1", "DT2", "DT3", "DT4", "DT5"].map((code) => ({
      code,
      shifts: 1,
    }));
    const { shown, rest } = splitUnits(units);
    expect(shown.map((u) => u.code)).toEqual(["DT1", "DT2", "DT3"]);
    expect(rest.map((u) => u.code)).toEqual(["DT4", "DT5"]);
    expect(splitUnits(units.slice(0, 2)).rest).toEqual([]);
  });
});

describe("podiumOrder", () => {
  const row = (rank: number, name: string) => ({ rank, name });

  test("second, first, third — the winner in the middle", () => {
    const rows = [row(1, "A"), row(2, "B"), row(3, "C"), row(4, "D")];
    expect(podiumOrder(rows).map((r) => r.name)).toEqual(["B", "A", "C"]);
  });

  test("fewer than three: the places there are", () => {
    expect(podiumOrder([row(1, "A")]).map((r) => r.name)).toEqual(["A"]);
    expect(podiumOrder([row(1, "A"), row(2, "B")]).map((r) => r.name)).toEqual([
      "B",
      "A",
    ]);
  });

  test("a tie keeps its shared rank on the card", () => {
    const rows = [row(1, "A"), row(1, "B"), row(3, "C")];
    expect(podiumOrder(rows).map((r) => [r.rank, r.name])).toEqual([
      [1, "B"],
      [1, "A"],
      [3, "C"],
    ]);
  });
});

describe("podiumGap", () => {
  const row = (rank: number, total: number) => ({ rank, total });

  test("the winner leads by the distance to second", () => {
    const top = [row(1, 220), row(2, 203), row(3, 192)];
    expect(podiumGap(top[0], top)).toEqual({ kind: "lead", points: 17 });
  });

  test("the others trail the winner by their distance to first", () => {
    const top = [row(1, 220), row(2, 203), row(3, 192)];
    expect(podiumGap(top[1], top)).toEqual({ kind: "behind", points: 17 });
    expect(podiumGap(top[2], top)).toEqual({ kind: "behind", points: 28 });
  });

  test("a shared first place leads nobody and trails nobody", () => {
    const top = [row(1, 210), row(1, 210), row(3, 190)];
    expect(podiumGap(top[0], top)).toBeNull();
    expect(podiumGap(top[1], top)).toBeNull();
    expect(podiumGap(top[2], top)).toEqual({ kind: "behind", points: 20 });
  });

  test("a winner alone on the board has no lead to state", () => {
    const top = [row(1, 40)];
    expect(podiumGap(top[0], top)).toBeNull();
  });
});

describe("boardTabs", () => {
  const dump = { id: "t1", name: "Dump Truck" };
  const exca = { id: "t2", name: "Excavator" };

  test("the board's own types, as they come", () => {
    expect(boardTabs([dump, exca], null)).toEqual([dump, exca]);
    expect(boardTabs([dump, exca], exca)).toEqual([dump, exca]);
  });

  test("a held type with no points on this board keeps its tab", () => {
    /* Picked on the site's board, then a department that never drove it. */
    expect(boardTabs([dump], exca)).toEqual([dump, exca]);
  });
});
