import { describe, expect, test } from "bun:test";
import { ATTENDANCE_FILTER_SPEC, parseFilters } from "@universe/contracts";

import { deskRosterCode, resolveAttendanceRosters } from "../attendance-clock";

/** A local-time moment: the site clock is the server's local one. */
const at = (h: number, min = 0, d = 14) => new Date(2026, 11, d, h, min, 0);

const roster = (query: string | undefined, now: Date) =>
  resolveAttendanceRosters(
    parseFilters(ATTENDANCE_FILTER_SPEC, (name) =>
      name === "roster" ? query : undefined
    ).roster,
    now
  );

describe("Roster's default is the desk shift", () => {
  test("D before noon, N from noon, across midnight and the boundary", () => {
    expect(deskRosterCode(at(0, 0))).toBe("D");
    expect(deskRosterCode(at(11, 59))).toBe("D");
    expect(deskRosterCode(at(12, 0))).toBe("N");
    expect(deskRosterCode(at(23, 59))).toBe("N");
    expect(deskRosterCode(at(0, 0, 15))).toBe("D");
  });

  test("absent, or in.now, is the desk shift", () => {
    expect(roster(undefined, at(9))).toEqual({ codes: ["D"], negate: false });
    expect(roster("in.now", at(13))).toEqual({ codes: ["N"], negate: false });
  });

  test("all does not narrow; an explicit shift is itself", () => {
    expect(roster("all", at(9))).toBeNull();
    expect(roster("in.N", at(9))).toEqual({ codes: ["N"], negate: false });
    expect(roster("in.D,N", at(9))).toEqual({
      codes: ["D", "N"],
      negate: false,
    });
  });

  test("none of is everything but; none of now is everything but the desk shift", () => {
    expect(roster("notin.D", at(9))).toEqual({ codes: ["D"], negate: true });
    expect(roster("notin.now", at(13))).toEqual({ codes: ["N"], negate: true });
  });

  test("nothing usable listed is the default, never an unfiltered list", () => {
    expect(roster("in.X", at(13))).toEqual({ codes: ["N"], negate: false });
    expect(roster("empty", at(13))).toEqual({ codes: ["N"], negate: false });
  });
});
