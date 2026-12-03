/**
 * The Table Toolbar's filters as the API's list query
 * (`apps/api/docs/table-filter-api.md` §1.1): one spec per field says which
 * parameters it speaks, and the operator picks among them.
 */

import { describe, expect, test } from "bun:test";

import type { Filter } from "./table-filter";
import {
  filtersToQuery,
  queryToParams,
  type QuerySpecs,
} from "./table-filter-query";

const specs: QuerySpecs = {
  q: { kind: "search" },
  dept: { kind: "list", param: "departmentId", emptyParam: "departmentEmpty" },
  status: { kind: "list", param: "status" },
  active: {
    kind: "pair",
    param: "active",
    values: { yes: true, no: false },
  },
  unit: {
    kind: "text",
    param: "unit",
    isParam: "unitIs",
    emptyParam: "unitEmpty",
  },
  date: { kind: "day", param: "date" },
  month: { kind: "month", param: "month" },
  span: { kind: "range", from: "from", to: "to" },
};

const query = (...filters: Filter[]) => filtersToQuery(filters, specs);

describe("the search", () => {
  test("contains is q, does not contain is qNot", () => {
    expect(query({ key: "q", op: "contains", value: "agus" })).toEqual({
      q: "agus",
    });
    expect(query({ key: "q", op: "ncontains", value: "agus" })).toEqual({
      qNot: "agus",
    });
  });
});

describe("a list", () => {
  test("any of and none of are the parameter and its Not", () => {
    expect(query({ key: "dept", op: "any", value: ["a", "b"] })).toEqual({
      departmentId: ["a", "b"],
    });
    expect(query({ key: "dept", op: "none", value: ["a"] })).toEqual({
      departmentIdNot: ["a"],
    });
  });

  test("empty and filled are its Empty parameter", () => {
    expect(query({ key: "dept", op: "empty", value: null })).toEqual({
      departmentEmpty: true,
    });
    expect(query({ key: "dept", op: "filled", value: null })).toEqual({
      departmentEmpty: false,
    });
  });

  test("nothing chosen sends nothing", () => {
    expect(query({ key: "status", op: "any", value: [] })).toEqual({});
  });

  /* An id the API cannot read is a 422 for the whole list; a hand-edited
     link must not take the page down with it. */
  test("an id list sends only values shaped like an id", () => {
    const id = "0b6f6d1e-6a43-4c55-9a0e-2f4d7c1b9e10";
    expect(
      filtersToQuery([{ key: "pos", op: "any", value: ["xyz", id] }], {
        pos: { kind: "list", param: "position", uuid: true },
      })
    ).toEqual({ position: [id] });
    expect(
      filtersToQuery([{ key: "pos", op: "none", value: ["xyz"] }], {
        pos: { kind: "list", param: "position", uuid: true },
      })
    ).toEqual({});
  });
});

describe("a field with two values", () => {
  test("one of them is that value; both is no filter", () => {
    expect(query({ key: "active", op: "any", value: ["yes"] })).toEqual({
      active: true,
    });
    expect(query({ key: "active", op: "any", value: ["yes", "no"] })).toEqual(
      {}
    );
  });

  test("none of one is the other", () => {
    expect(query({ key: "active", op: "none", value: ["yes"] })).toEqual({
      active: false,
    });
  });

  /* Nothing can match, and the API has no word for that: the caller shows an
     empty list without asking. */
  test("none of both matches nothing", () => {
    expect(
      query({ key: "active", op: "none", value: ["yes", "no"] })
    ).toBeNull();
  });
});

describe("a text column", () => {
  test("contains, is and empty each have their parameter", () => {
    expect(query({ key: "unit", op: "contains", value: "DT" })).toEqual({
      unit: "DT",
    });
    expect(query({ key: "unit", op: "is", value: "DT-101" })).toEqual({
      unitIs: "DT-101",
    });
    expect(query({ key: "unit", op: "empty", value: null })).toEqual({
      unitEmpty: true,
    });
  });
});

describe("a date", () => {
  test("a day, a month and a range", () => {
    expect(
      query({
        key: "date",
        op: "range",
        value: { from: "2026-12-01", to: "2026-12-01" },
      })
    ).toEqual({ date: "2026-12-01" });
    expect(
      query({
        key: "month",
        op: "range",
        value: { from: "2026-12-01", to: "2026-12-31" },
      })
    ).toEqual({ month: "2026-12" });
    expect(
      query({
        key: "span",
        op: "range",
        value: { from: "2026-11-24", to: null },
      })
    ).toEqual({ from: "2026-11-24" });
  });
});

describe("the rest", () => {
  test("several filters together, and one with no spec ignored", () => {
    expect(
      query(
        { key: "q", op: "contains", value: "x" },
        { key: "status", op: "none", value: ["nonaktif"] },
        { key: "nope", op: "contains", value: "y" }
      )
    ).toEqual({ q: "x", statusNot: ["nonaktif"] });
  });

  test("an operator a spec does not speak is ignored", () => {
    expect(query({ key: "q", op: "is", value: "x" })).toEqual({});
  });
});

describe("queryToParams", () => {
  /* The export is fetched by hand; the API reads a repeated key as a list. */
  test("repeats a list's key and spells a boolean", () => {
    expect(
      queryToParams({
        departmentId: ["a", "b"],
        active: false,
        q: "x",
      }).toString()
    ).toBe("departmentId=a&departmentId=b&active=false&q=x");
  });
});
