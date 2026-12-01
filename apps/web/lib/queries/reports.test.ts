/**
 * What a report is asked with. The today-only report sends no date and no
 * shift — the API reads today by its own clock and refuses any other day — so
 * a date left in the URL from another report cannot turn into a 422.
 */

import { describe, expect, test } from "bun:test";

import type { Filter } from "@/lib/table-filter";

import { reportQuery } from "./reports";

const DATE: Filter = {
  key: "date",
  op: "range",
  value: { from: "2026-10-30", to: "2026-10-30" },
};
const SHIFT: Filter = { key: "shift", op: "any", value: ["day"] };
const DEPT: Filter = { key: "department", op: "any", value: ["d-1"] };
const POSITION: Filter = { key: "position", op: "any", value: ["p-1"] };

describe("reportQuery", () => {
  test("a per-shift report sends its date and shift", () => {
    expect(reportQuery("operator-no-ftw", [DATE, SHIFT])).toEqual({
      date: "2026-10-30",
      shift: "day",
    });
  });

  test("the today-only report sends neither date nor shift", () => {
    expect(reportQuery("induction-operators", [DATE, SHIFT])).toEqual({});
  });

  test("the today-only report keeps its department, never a position", () => {
    expect(
      reportQuery("induction-operators", [DATE, SHIFT, DEPT, POSITION])
    ).toEqual({ department: ["d-1"] });
  });

  test("Final Validation sends its positions, by id", () => {
    expect(
      reportQuery("final-validation", [DATE, SHIFT, DEPT, POSITION])
    ).toEqual({
      date: "2026-10-30",
      shift: "day",
      department: ["d-1"],
      position: ["p-1"],
    });
  });

  test("another report leaves a position out", () => {
    expect(reportQuery("operator-no-finger", [DATE, SHIFT, POSITION])).toEqual({
      date: "2026-10-30",
      shift: "day",
    });
  });

  test("none of a department is departmentNot", () => {
    expect(
      reportQuery("operator-no-ftw", [
        DATE,
        SHIFT,
        { key: "department", op: "none", value: ["d-1", "d-2"] },
      ])
    ).toEqual({
      date: "2026-10-30",
      shift: "day",
      departmentNot: ["d-1", "d-2"],
    });
  });
});
