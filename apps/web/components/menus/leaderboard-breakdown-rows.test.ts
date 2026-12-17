import { describe, expect, test } from "bun:test";

import {
  kindCounts,
  lineReason,
  unitRole,
  type ReasonLine,
} from "./leaderboard-breakdown-rows";

const line = (
  kind: ReasonLine["kind"],
  extra: Partial<ReasonLine> = {}
): ReasonLine => ({
  kind,
  attended: true,
  unitCode: null,
  onBoard: true,
  ...extra,
});

describe("lineReason", () => {
  test("a not-ready shift without a tap is a missed attendance", () => {
    expect(lineReason(line("not-ready", { attended: false }))).toBe("noTap");
  });

  test("a not-ready shift with a tap was late or failed FTW", () => {
    expect(lineReason(line("not-ready"))).toBe("lateOrFtw");
  });

  test("seated but not counted: no tap, or FTW not passed", () => {
    expect(lineReason(line("not-counted", { attended: false }))).toBe(
      "seatedNoTap"
    );
    expect(lineReason(line("not-counted"))).toBe("seatedNoFtw");
  });

  test("the scoring lines need no reason", () => {
    expect(lineReason(line("operated"))).toBeNull();
    expect(lineReason(line("off-roster", { attended: null }))).toBeNull();
  });
});

describe("unitRole", () => {
  test("a seat is a unit operated", () => {
    expect(unitRole(line("operated", { unitCode: "DT1" }))).toBe("operated");
    expect(unitRole(line("not-counted", { unitCode: "DT1" }))).toBe("operated");
  });

  test("no seat: the PLAN unit they were there for, or a spare", () => {
    expect(unitRole(line("stood-down", { unitCode: "DT1" }))).toBe("plan");
    expect(unitRole(line("not-ready", { unitCode: "DT1" }))).toBe("plan");
    expect(unitRole(line("stood-down"))).toBe("spare");
  });

  test("an unreadable FTW does not say whether they sat", () => {
    expect(unitRole(line("unreadable", { unitCode: "DT1" }))).toBe("unit");
    expect(unitRole(line("unreadable"))).toBeNull();
  });
});

describe("kindCounts", () => {
  test("outcomes on this board only; roster days whatever the board", () => {
    const counts = kindCounts([
      line("operated"),
      line("operated", { onBoard: false }),
      line("not-ready"),
      line("off-roster", { onBoard: false, attended: null }),
    ]);
    expect(counts.operated).toBe(1);
    expect(counts["not-ready"]).toBe(1);
    expect(counts["off-roster"]).toBe(1);
    expect(counts.unsettled).toBe(0);
  });
});
