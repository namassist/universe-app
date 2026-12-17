/**
 * Ranking a month of settled points. Pure.
 *
 *   bun --env-file=.env test src/modules/points/test/leaderboard.test.ts
 */

import { describe, expect, test } from "bun:test";

import {
  monthOf,
  periodRange,
  rankLeaderboard,
  type Rankable,
} from "../leaderboard";

const tally = (over: Partial<Rankable>): Rankable => ({
  employeeId: "e",
  nik: "1",
  name: "A",
  total: 0,
  streak: 0,
  ftwObliged: true,
  sleepAvgMinutes: null,
  ...over,
});

describe("periodRange", () => {
  test("both ends counted; the query reads up to the day after", () => {
    expect(periodRange("2026-10-26", "2026-11-01")).toEqual({
      kind: "ok",
      from: "2026-10-26",
      to: "2026-11-01",
      toExclusive: "2026-11-02",
    });
  });

  test("one day is a period", () => {
    expect(periodRange("2026-10-31", "2026-10-31")).toMatchObject({
      kind: "ok",
      toExclusive: "2026-11-01",
    });
  });

  test("an end before its start is refused", () => {
    expect(periodRange("2026-11-01", "2026-10-31").kind).toBe("reversed");
  });

  test("a date that does not exist is refused, not rolled over", () => {
    expect(periodRange("2026-02-30", "2026-03-05").kind).toBe("invalid");
    expect(periodRange("2026-13-01", "2026-13-05").kind).toBe("invalid");
    /* The day after 9999-12-31 has no ISO date Postgres would read. */
    expect(periodRange("9999-12-01", "9999-12-31").kind).toBe("invalid");
  });

  test("366 days is the longest; 367 is refused", () => {
    expect(periodRange("2026-01-01", "2027-01-01").kind).toBe("ok");
    expect(periodRange("2026-01-01", "2027-01-02").kind).toBe("too-long");
  });
});

describe("monthOf", () => {
  test("the calendar month a date falls in, first day to last", () => {
    expect(monthOf("2026-10-31")).toEqual({
      from: "2026-10-01",
      to: "2026-10-31",
    });
    expect(monthOf("2028-02-10")).toEqual({
      from: "2028-02-01",
      to: "2028-02-29",
    });
  });
});

describe("rankLeaderboard", () => {
  test("highest total first", () => {
    const ranked = rankLeaderboard([
      tally({ employeeId: "a", name: "A", total: 40 }),
      tally({ employeeId: "b", name: "B", total: 90 }),
      tally({ employeeId: "c", name: "C", total: -15 }),
    ]);
    expect(ranked.map((r) => [r.rank, r.name])).toEqual([
      [1, "B"],
      [2, "A"],
      [3, "C"],
    ]);
  });

  test("on equal totals, the longer streak ranks higher", () => {
    const ranked = rankLeaderboard([
      tally({ employeeId: "a", name: "A", total: 50, streak: 2 }),
      tally({ employeeId: "b", name: "B", total: 50, streak: 3 }),
    ]);
    expect(ranked.map((r) => [r.rank, r.name])).toEqual([
      [1, "B"],
      [2, "A"],
    ]);
  });

  test("a true tie shares the rank, and the next rank skips", () => {
    const ranked = rankLeaderboard([
      tally({ employeeId: "c", name: "Citra", total: 10 }),
      tally({ employeeId: "a", name: "Adi", total: 50, streak: 3 }),
      tally({ employeeId: "b", name: "Budi", total: 50, streak: 3 }),
    ]);
    expect(ranked.map((r) => [r.rank, r.name])).toEqual([
      [1, "Adi"],
      [1, "Budi"],
      [3, "Citra"],
    ]);
  });

  const placed = (ranked: { rank: number; name: string }[]) =>
    ranked.map((r) => [r.rank, r.name]);
  const level = (name: string, over: Partial<Rankable>) =>
    tally({ employeeId: name, name, total: 50, streak: 3, ...over });

  test("on equal totals and streaks, the longer average sleep ranks higher", () => {
    expect(
      placed(
        rankLeaderboard([
          level("A", { sleepAvgMinutes: 400 }),
          level("B", { sleepAvgMinutes: 480 }),
        ])
      )
    ).toEqual([
      [1, "B"],
      [2, "A"],
    ]);
  });

  test("points come before streak, and streak before sleep", () => {
    expect(
      placed(
        rankLeaderboard([
          level("Sleeper", { sleepAvgMinutes: 600 }),
          level("Streak", { streak: 4, sleepAvgMinutes: 300 }),
          level("Points", { total: 51, streak: 1, sleepAvgMinutes: 200 }),
        ])
      )
    ).toEqual([
      [1, "Points"],
      [2, "Streak"],
      [3, "Sleeper"],
    ]);
  });

  test("one minute of sleep decides", () => {
    expect(
      placed(
        rankLeaderboard([
          level("A", { sleepAvgMinutes: 443 }),
          level("B", { sleepAvgMinutes: 444 }),
        ])
      )
    ).toEqual([
      [1, "B"],
      [2, "A"],
    ]);
  });

  test("the non-obliged and the reading-less come after the obliged, equal to each other", () => {
    expect(
      placed(
        rankLeaderboard([
          level("Dina", { ftwObliged: false, sleepAvgMinutes: 600 }),
          level("Eko", { sleepAvgMinutes: null }),
          level("Fani", { ftwObliged: false, sleepAvgMinutes: null }),
          level("Gita", { sleepAvgMinutes: 300 }),
          level("Hadi", { streak: 2, sleepAvgMinutes: 500 }),
        ])
      )
    ).toEqual([
      [1, "Gita"],
      [2, "Dina"],
      [2, "Eko"],
      [2, "Fani"],
      [5, "Hadi"],
    ]);
  });

  test("name, then NIK, only orders a shared rank", () => {
    const ranked = rankLeaderboard([
      level("Budi", { employeeId: "3", nik: "1", sleepAvgMinutes: 400 }),
      level("Adi", { employeeId: "2", nik: "9", sleepAvgMinutes: 400 }),
      level("Adi", { employeeId: "1", nik: "5", sleepAvgMinutes: 400 }),
    ]);
    expect(ranked.map((r) => [r.rank, r.name, r.nik])).toEqual([
      [1, "Adi", "5"],
      [1, "Adi", "9"],
      [1, "Budi", "1"],
    ]);
  });

  test("the owner's worked example", () => {
    const on = (name: string, streak: number, sleepAvgMinutes: number) =>
      tally({
        employeeId: name,
        name,
        total: 350,
        streak,
        sleepAvgMinutes,
      });
    expect(
      placed(
        rankLeaderboard([
          on("Agus Novaruddin", 25, 8 * 60 + 36),
          on("Adhany Dewi Suardy", 29, 7 * 60 + 42),
          on("Agus Salim", 31, 7 * 60 + 24),
          on("Aris Ruminto", 31, 8 * 60 + 12),
        ])
      )
    ).toEqual([
      [1, "Aris Ruminto"],
      [2, "Agus Salim"],
      [3, "Adhany Dewi Suardy"],
      [4, "Agus Novaruddin"],
    ]);
  });

  test("counted shifts decide nothing", () => {
    /* The route's tallies still carry them, for the operation ratio. */
    const counts = (name: string, operated: number, stoodDown: number) => ({
      ...level(name, { sleepAvgMinutes: 400 }),
      operated,
      stoodDown,
    });
    expect(
      placed(rankLeaderboard([counts("A", 1, 0), counts("B", 20, 5)]))
    ).toEqual([
      [1, "A"],
      [1, "B"],
    ]);
  });

  test("leaves its input as it was", () => {
    const input = [
      tally({ employeeId: "a", total: 1 }),
      tally({ employeeId: "b", total: 2 }),
    ];
    rankLeaderboard(input);
    expect(input.map((t) => t.employeeId)).toEqual(["a", "b"]);
  });
});
