import { describe, expect, test } from "bun:test";

import { EMPLOYEE_FILTER_SPEC } from "@universe/contracts";

import { employeesRequestQuery } from "./employees-request";
import { parseRegisterState, toFilters } from "./employees-url-state";

/** A value in the grammar that parses, for each filter type. */
const SAMPLE = {
  text: "contains.abc",
  choice: "in.x",
  set: "any.x",
  date: "expired",
} as const;

describe("employeesRequestQuery", () => {
  test("forwards every filter field the register can produce", () => {
    for (const [field, def] of Object.entries(EMPLOYEE_FILTER_SPEC)) {
      const params = new URLSearchParams({ [field]: SAMPLE[def.type] });
      const filters = toFilters(parseRegisterState(params));
      expect(filters).toHaveProperty(field); // the sample really parses
      expect(employeesRequestQuery(filters)).toHaveProperty(
        field,
        SAMPLE[def.type]
      );
    }
  });

  test("forwards search and paging, and drops empty values", () => {
    expect(
      employeesRequestQuery({ q: "", name: "", page: 2, pageSize: 25 })
    ).toEqual({ page: 2, pageSize: 25 });
    expect(employeesRequestQuery({ q: "sa" })).toEqual({ q: "sa" });
  });
});
