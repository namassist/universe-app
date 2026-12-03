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
/* Departments and positions are sent by id, and the API checks each as a
   uuid, so one that is not shaped like one never leaves the page. */
const D1 = "0b6c1d3e-1111-4a2b-8c3d-000000000001";
const D2 = "0b6c1d3e-1111-4a2b-8c3d-000000000002";
const P1 = "5f2e9a10-2222-4b3c-9d4e-000000000001";
const DEPT: Filter = { key: "department", op: "any", value: [D1] };
const POSITION: Filter = { key: "position", op: "any", value: [P1] };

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
    ).toEqual({ department: [D1] });
  });

  test("Final Validation sends its positions, by id", () => {
    expect(
      reportQuery("final-validation", [DATE, SHIFT, DEPT, POSITION])
    ).toEqual({
      date: "2026-10-30",
      shift: "day",
      department: [D1],
      position: [P1],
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
        { key: "department", op: "none", value: [D1, D2] },
      ])
    ).toEqual({
      date: "2026-10-30",
      shift: "day",
      departmentNot: [D1, D2],
    });
  });

  test("an id not shaped like a uuid is left out, not sent for a 422", () => {
    expect(
      reportQuery("final-validation", [
        DATE,
        SHIFT,
        { key: "department", op: "any", value: ["d-1", D1] },
        { key: "position", op: "any", value: ["p-1"] },
      ])
    ).toEqual({ date: "2026-10-30", shift: "day", department: [D1] });
  });
});
