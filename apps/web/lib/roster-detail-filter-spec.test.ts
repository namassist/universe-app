import { describe, expect, test } from "bun:test";

import {
  parseFilters,
  ROSTER_DETAIL_FILTER_SPEC,
  serializeFilters,
} from "@universe/contracts";

const parse = (query: Record<string, string>) =>
  parseFilters(ROSTER_DETAIL_FILTER_SPEC, (name) => query[name]);

describe("the Roster Detail filter declaration", () => {
  test("the fields, in menu order, with no default", () => {
    expect(Object.keys(ROSTER_DETAIL_FILTER_SPEC)).toEqual([
      "date",
      "position",
      "code",
      "corrected",
    ]);
    expect(parse({})).toEqual({});
  });

  test("a day and a span parse", () => {
    expect(parse({ date: "on.2026-12-15" }).date).toEqual({
      type: "date",
      operator: "on",
      value: "2026-12-15",
    });
    expect(parse({ date: "between.2026-12-10,2026-12-15" }).date).toEqual({
      type: "date",
      operator: "between",
      value: "2026-12-10,2026-12-15",
    });
  });

  test("presets are not offered, so they are malformed", () => {
    expect(parse({ date: "today" })).toEqual({});
    expect(parse({ date: "last.7" })).toEqual({});
    expect(parse({ date: "garbage" })).toEqual({});
  });

  test("Jabatan, Kode roster and Dikoreksi parse as choices", () => {
    expect(parse({ position: "notin.a,b" }).position).toEqual({
      type: "choice",
      operator: "notin",
      values: ["a", "b"],
    });
    expect(parse({ code: "in.N" }).code).toMatchObject({ values: ["N"] });
    expect(parse({ corrected: "in.yes" }).corrected).toMatchObject({
      operator: "in",
      values: ["yes"],
    });
    // Not nullable: there is no "empty" Jabatan or code to ask for.
    expect(parse({ position: "empty" })).toEqual({});
  });

  test("a filter round-trips through its parameter", () => {
    const filters = parse({ date: "between.2026-12-10,2026-12-15" });
    expect(serializeFilters(ROSTER_DETAIL_FILTER_SPEC, filters)).toEqual([
      ["date", "between.2026-12-10,2026-12-15"],
    ]);
  });
});
