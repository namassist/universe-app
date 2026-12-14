import { describe, expect, test } from "bun:test";

import {
  parseFilters,
  parseSort,
  ROSTER_CORRECTION_FILTER_SPEC,
  ROSTER_CORRECTION_SORT_SPEC,
  serializeFilters,
} from "@universe/contracts";

const parse = (query: Record<string, string>) =>
  parseFilters(ROSTER_CORRECTION_FILTER_SPEC, (name) => query[name]);

describe("the Koreksi Roster filter declaration", () => {
  test("every field is read once, in the menu's order", () => {
    expect(Object.keys(ROSTER_CORRECTION_FILTER_SPEC)).toEqual([
      "date",
      "department",
      "status",
      "toCode",
      "fromCode",
      "createdBy",
    ]);
  });

  test("Status alone has a default: Aktif, and `all` is the explicit Semua", () => {
    expect(parse({}).status).toEqual({
      type: "choice",
      operator: "in",
      values: ["active"],
    });
    expect(parse({ status: "all" }).status).toEqual({ type: "all" });
    expect(parse({ status: "in.withdrawn" }).status).toMatchObject({
      values: ["withdrawn"],
    });
    expect(Object.keys(parse({}))).toEqual(["status"]);
  });

  test("Tanggal has no default and offers one preset, Hari ini", () => {
    expect(parse({}).date).toBeUndefined();
    expect(parse({ date: "today" }).date).toEqual({
      type: "date",
      operator: "today",
      value: "",
    });
    for (const raw of ["yesterday", "last.7", "all", "expired", "nonsense"])
      expect(parse({ date: raw }).date).toBeUndefined();
    expect(parse({ date: "on.2026-12-14" }).date).toMatchObject({
      operator: "on",
    });
    // A range into the future is fine: corrections are made for days ahead.
    expect(parse({ date: "between.2026-12-14,2027-06-01" }).date).toMatchObject(
      { operator: "between" }
    );
  });

  test("only Kode lama can be empty", () => {
    expect(parse({ fromCode: "empty" }).fromCode).toMatchObject({
      operator: "empty",
    });
    expect(parse({ toCode: "empty" }).toCode).toBeUndefined();
    expect(parse({ createdBy: "notempty" }).createdBy).toBeUndefined();
  });

  test("any of and none of parse on every choice field", () => {
    const f = parse({
      department: "in.a,b",
      toCode: "notin.D",
      fromCode: "in.N,OFF",
      createdBy: "in.u1",
    });
    expect(f.department).toMatchObject({ operator: "in", values: ["a", "b"] });
    expect(f.toCode).toMatchObject({ operator: "notin", values: ["D"] });
    expect(f.fromCode).toMatchObject({ values: ["N", "OFF"] });
  });

  test("a default is not written, `all` and a narrowed Status are", () => {
    expect(serializeFilters(ROSTER_CORRECTION_FILTER_SPEC, parse({}))).toEqual(
      []
    );
    expect(
      serializeFilters(
        ROSTER_CORRECTION_FILTER_SPEC,
        parse({ status: "all", date: "today" })
      )
    ).toEqual([
      ["date", "today"],
      ["status", "all"],
    ]);
  });

  test("Tanggal and Dibuat sort, newest first on the first click", () => {
    expect(ROSTER_CORRECTION_SORT_SPEC).toEqual({
      date: { first: "desc" },
      createdAt: { first: "desc" },
    });
    expect(parseSort(ROSTER_CORRECTION_SORT_SPEC, "date.asc")).toEqual({
      column: "date",
      direction: "asc",
    });
    expect(parseSort(ROSTER_CORRECTION_SORT_SPEC, "reason.asc")).toBeNull();
  });
});
