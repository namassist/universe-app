import { describe, expect, test } from "bun:test";

import {
  parseFilters,
  ROSTER_FILTER_SPEC,
  serializeFilters,
} from "@universe/contracts";

const parse = (query: Record<string, string>) =>
  parseFilters(ROSTER_FILTER_SPEC, (name) => query[name]);

describe("the Roster Data filter declaration", () => {
  test("three fields, in the menu's order, and no search", () => {
    expect(Object.keys(ROSTER_FILTER_SPEC)).toEqual([
      "department",
      "period",
      "status",
    ]);
  });

  test("any of and none of parse on Departemen and Periode", () => {
    const f = parse({ department: "in.a,b", period: "notin.2026-11" });
    expect(f.department).toMatchObject({ operator: "in", values: ["a", "b"] });
    expect(f.period).toMatchObject({ operator: "notin", values: ["2026-11"] });
    expect(parse({ department: "empty" }).department).toBeUndefined();
  });

  test("Status defaults to Aktif, accepts all, and is not written at its default", () => {
    expect(parse({}).status).toMatchObject({
      operator: "in",
      values: ["aktif"],
    });
    expect(parse({ status: "all" }).status).toEqual({ type: "all" });
    expect(parse({ status: "in.arsip" }).status).toMatchObject({
      values: ["arsip"],
    });
    expect(serializeFilters(ROSTER_FILTER_SPEC, parse({}))).toEqual([]);
    expect(
      serializeFilters(ROSTER_FILTER_SPEC, parse({ status: "all" }))
    ).toEqual([["status", "all"]]);
  });
});
