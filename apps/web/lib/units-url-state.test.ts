import { describe, expect, test } from "bun:test";

import type { Filter } from "@universe/contracts";

import {
  clampPage,
  DEFAULT_STATE,
  parseUnitState,
  resetView,
  serializeUnitState,
  toExportQuery,
  toFilters,
  unitReturnTo,
  withFilter,
  withoutFilter,
  withoutFilters,
  withPage,
  withPageSize,
  withSearch,
} from "./units-url-state";

const parse = (query: string) => parseUnitState(new URLSearchParams(query));

describe("the unit register's URL state", () => {
  test("a bare URL is the default view", () => {
    expect(parse("")).toEqual(DEFAULT_STATE);
    expect(DEFAULT_STATE).toEqual({
      q: "",
      filters: {},
      page: 1,
      pageSize: 10,
    });
    expect(serializeUnitState(DEFAULT_STATE)).toBe("");
  });

  test("reads search, filters, page and page size", () => {
    expect(
      parse("q=dt-01&class=in.k1&status=notin.inactive&page=3&pageSize=25")
    ).toEqual({
      q: "dt-01",
      filters: {
        class: { type: "choice", operator: "in", values: ["k1"] },
        status: { type: "choice", operator: "notin", values: ["inactive"] },
      },
      page: 3,
      pageSize: 25,
    });
  });

  test("malformed, unknown and old parameters read as defaults", () => {
    expect(
      parse("status=bogus&page=0&pageSize=50&departmentId=none&active=true")
    ).toEqual(DEFAULT_STATE);
  });

  test("the page sizes are 5, 10 and 25", () => {
    for (const n of ["5", "10", "25"])
      expect(`${parse(`pageSize=${n}`).pageSize}`).toBe(n);
    expect(parse("pageSize=50").pageSize).toBe(10);
  });

  test("Departemen empty (Global) round-trips", () => {
    const state = parse("department=empty&simperCode=notempty");
    expect(state.filters.department).toEqual({
      type: "choice",
      operator: "empty",
      values: [],
    });
    expect(serializeUnitState(state)).toBe(
      "simperCode=notempty&department=empty"
    );
    expect(
      parseUnitState(new URLSearchParams(serializeUnitState(state)))
    ).toEqual(state);
    expect(toFilters(state)).toMatchObject({ department: "empty" });
  });

  test("a view round-trips, defaults omitted", () => {
    const state = parse("q=a&model=in.m1,m2&ftw=in.yes&page=2&pageSize=5");
    expect(serializeUnitState(state)).toBe(
      "q=a&model=in.m1%2Cm2&ftw=in.yes&page=2&pageSize=5"
    );
    expect(
      parseUnitState(new URLSearchParams(serializeUnitState(state)))
    ).toEqual(state);
  });

  test("a search or filter change returns to page 1; paging does not", () => {
    const state = parse("page=4");
    expect(withSearch(state, " x ")).toMatchObject({ q: "x", page: 1 });
    const f: Filter = { type: "choice", operator: "in", values: ["a"] };
    const filtered = withFilter(state, "brand", f);
    expect(filtered).toMatchObject({ page: 1, filters: { brand: f } });
    expect(withoutFilter({ ...filtered, page: 3 }, "brand")).toMatchObject({
      page: 1,
      filters: {},
    });
    expect(withoutFilters({ ...filtered, page: 3 }).filters).toEqual({});
    expect(withPageSize(state, 25)).toMatchObject({ pageSize: 25, page: 1 });
    expect(withPage(state, 2).page).toBe(2);
  });

  test("reset clears search and filters but keeps the page size", () => {
    expect(resetView(parse("q=a&brand=in.b&page=3&pageSize=5"))).toEqual({
      ...DEFAULT_STATE,
      pageSize: 5,
    });
  });

  test("clamps a page past the end to the last, and an empty result to 1", () => {
    expect(clampPage(parse("page=9"), 25).page).toBe(3);
    expect(clampPage(parse("page=2"), 25).page).toBe(2);
    expect(clampPage(parse("page=4"), 0).page).toBe(1);
  });

  test("the list query carries the paging; the export drops it", () => {
    const state = parse("q=a&type=notin.t1&page=2&pageSize=5");
    expect(toFilters(state)).toEqual({
      q: "a",
      type: "notin.t1",
      page: 2,
      pageSize: 5,
    });
    expect(toExportQuery(state)).toBe("q=a&type=notin.t1");
    expect(toExportQuery(DEFAULT_STATE)).toBe("");
  });

  test("the return address is the register's own path or the bare register", () => {
    expect(unitReturnTo("/database-unit?q=a&page=2")).toBe(
      "/database-unit?q=a&page=2"
    );
    expect(unitReturnTo("/employees")).toBe("/database-unit");
    expect(unitReturnTo("https://evil.example/database-unit")).toBe(
      "/database-unit"
    );
    expect(unitReturnTo(undefined)).toBe("/database-unit");
  });
});
