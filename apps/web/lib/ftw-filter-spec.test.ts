import { describe, expect, test } from "bun:test";

import {
  FTW_FILTER_SPEC,
  ftwCategoryOf,
  parseFilters,
  serializeFilters,
} from "@universe/contracts";

const parse = (query: Record<string, string>) =>
  parseFilters(FTW_FILTER_SPEC, (name) => query[name]);

describe("the FTW filter declaration", () => {
  test("every field is read once, in the menu's order", () => {
    expect(Object.keys(FTW_FILTER_SPEC)).toEqual([
      "department",
      "position",
      "mess",
      "employeeStatus",
      "roster",
      "shift",
      "ftw",
      "late",
      "date",
    ]);
  });

  test("any of and none of parse on every choice field", () => {
    const f = parse({
      department: "in.a,b",
      employeeStatus: "notin.induction",
      ftw: "in.tidak,belum",
      late: "in.yes",
    });
    expect(f.department).toEqual({
      type: "choice",
      operator: "in",
      values: ["a", "b"],
    });
    expect(f.employeeStatus).toMatchObject({ operator: "notin" });
    expect(f.late).toMatchObject({ values: ["yes"] });
  });

  test("empty is read on Mess and Roster only", () => {
    const f = parse({
      mess: "empty",
      roster: "notempty",
      position: "empty",
      ftw: "notempty",
    });
    expect(f.mess).toMatchObject({ operator: "empty" });
    expect(f.roster).toMatchObject({ operator: "notempty" });
    expect(f.position).toBeUndefined();
    expect(f.ftw).toBeUndefined();
  });

  test("a malformed value is dropped on its own, and Shift and Tanggal keep their defaults", () => {
    const f = parse({ department: "nonsense", mess: "in." });
    expect(f.department).toBeUndefined();
    expect(f.mess).toBeUndefined();
    expect(f.shift).toMatchObject({ values: ["now"] });
    expect(f.date).toMatchObject({ operator: "today" });
  });

  test("a filter round-trips and defaults are not written", () => {
    const f = parse({ roster: "in.D,other", mess: "empty" });
    expect(serializeFilters(FTW_FILTER_SPEC, f)).toEqual([
      ["mess", "empty"],
      ["roster", "in.D,other"],
    ]);
  });
});

describe("the verdict's colour group", () => {
  test("Dapat is fit, Tidak is tidak, anything else rests, none is unfiled", () => {
    expect(ftwCategoryOf("Dapat Bekerja")).toBe("fit");
    expect(ftwCategoryOf("Tidak Boleh Bekerja")).toBe("tidak");
    expect(ftwCategoryOf("Istirahat 30 Menit")).toBe("istirahat");
    expect(ftwCategoryOf(null)).toBe("belum");
  });
});
