import { describe, expect, test } from "bun:test";

import {
  ATTENDANCE_FILTER_SPEC,
  ATTENDANCE_SORT_SPEC,
  ATTENDANCE_STATUS_RANK,
  ATTENDANCE_STATUSES,
  attendanceStatusOf,
  parseFilters,
  parseSort,
  serializeFilters,
} from "@universe/contracts";

const parse = (query: Record<string, string>) =>
  parseFilters(ATTENDANCE_FILTER_SPEC, (name) => query[name]);

describe("the Attendance filter declaration", () => {
  test("every field is read once, in the menu's order", () => {
    expect(Object.keys(ATTENDANCE_FILTER_SPEC)).toEqual([
      "date",
      "roster",
      "status",
      "department",
      "position",
      "company",
      "machine",
    ]);
  });

  test("Tanggal and Roster are always applied, with their defaults", () => {
    const f = parse({});
    expect(f.date).toMatchObject({ operator: "today" });
    expect(f.roster).toMatchObject({ operator: "in", values: ["now"] });
    expect(Object.keys(f)).toEqual(["date", "roster"]);
  });

  test("Roster's all is explicit and kept; Tanggal refuses it", () => {
    expect(parse({ roster: "all" }).roster).toEqual({ type: "all" });
    expect(parse({ date: "all" }).date).toMatchObject({ operator: "today" });
    expect(
      serializeFilters(ATTENDANCE_FILTER_SPEC, parse({ roster: "all" }))
    ).toEqual([["roster", "all"]]);
  });

  test("any of and none of parse on every choice field; empty is read on none", () => {
    const f = parse({
      status: "in.no-show,late",
      department: "notin.a",
      position: "in.b",
      company: "in.c",
      machine: "notin.d",
    });
    expect(f.status).toMatchObject({
      operator: "in",
      values: ["no-show", "late"],
    });
    expect(f.department).toMatchObject({ operator: "notin" });
    expect(f.machine).toMatchObject({ operator: "notin", values: ["d"] });
    expect(
      parse({ status: "empty", machine: "notempty" }).status
    ).toBeUndefined();
    expect(parse({ machine: "notempty" }).machine).toBeUndefined();
  });

  test("a range over 62 days reads as today", () => {
    expect(parse({ date: "between.2026-01-01,2026-12-10" }).date).toMatchObject(
      { operator: "today" }
    );
    expect(parse({ date: "between.2026-11-01,2026-12-10" }).date).toMatchObject(
      { operator: "between" }
    );
  });

  test("the expiry presets are not Tanggal's", () => {
    expect(parse({ date: "expired" }).date).toMatchObject({
      operator: "today",
    });
    expect(parse({ date: "last.30" }).date).toMatchObject({
      operator: "last.30",
    });
  });
});

describe("the Attendance sort declaration", () => {
  test("Tanggal and Jam masuk both start latest first", () => {
    expect(parseSort(ATTENDANCE_SORT_SPEC, "date.desc")).toEqual({
      column: "date",
      direction: "desc",
    });
    expect(parseSort(ATTENDANCE_SORT_SPEC, "in.asc")).toEqual({
      column: "in",
      direction: "asc",
    });
    expect(ATTENDANCE_SORT_SPEC.date.first).toBe("desc");
    expect(ATTENDANCE_SORT_SPEC.in.first).toBe("desc");
    expect(parseSort(ATTENDANCE_SORT_SPEC, "name.asc")).toBeNull();
  });
});

describe("the status classification and its rank", () => {
  test("reading order is no-show, late, off-roster, unknown, on-time", () => {
    expect(
      [...ATTENDANCE_STATUSES].sort(
        (a, b) => ATTENDANCE_STATUS_RANK[a] - ATTENDANCE_STATUS_RANK[b]
      )
    ).toEqual(["no-show", "late", "off-roster", "unknown", "on-time"]);
  });

  test("a rostered shift with no tap is a no-show, whatever the roster says", () => {
    expect(
      attendanceStatusOf({ firstInAt: null, rosterCode: "D", late: null })
    ).toBe("no-show");
  });

  test("a tap at or after the deadline is late", () => {
    expect(
      attendanceStatusOf({ firstInAt: "x", rosterCode: "N", late: true })
    ).toBe("late");
  });

  test("a tap on a day-off code is off-roster; no roster at all is not", () => {
    expect(
      attendanceStatusOf({ firstInAt: "x", rosterCode: "OFF", late: null })
    ).toBe("off-roster");
    expect(
      attendanceStatusOf({ firstInAt: "x", rosterCode: null, late: null })
    ).toBe("unknown");
  });

  test("a tap before the deadline is on time; one that cannot be judged is unknown", () => {
    expect(
      attendanceStatusOf({ firstInAt: "x", rosterCode: "D", late: false })
    ).toBe("on-time");
    // A shift with no configured deadline cannot be judged either way.
    expect(
      attendanceStatusOf({ firstInAt: "x", rosterCode: "D", late: null })
    ).toBe("unknown");
  });
});
