import { describe, expect, test } from "bun:test";

import type { Filter } from "@universe/contracts";

import {
  clampPage,
  DEFAULT_STATE,
  parseRoleState,
  resetView,
  roleReturnTo,
  serializeRoleState,
  toExportQuery,
  toFilters,
  withFilter,
  withoutFilter,
  withoutFilters,
  withPage,
  withPageSize,
  withSearch,
} from "./roles-url-state";

const parse = (query: string) => parseRoleState(new URLSearchParams(query));

describe("the role list's URL state", () => {
  test("a bare URL is the default view", () => {
    expect(parse("")).toEqual(DEFAULT_STATE);
    expect(DEFAULT_STATE).toEqual({
      q: "",
      filters: {},
      page: 1,
      pageSize: 10,
    });
    expect(serializeRoleState(DEFAULT_STATE)).toBe("");
  });

  test("reads search, filters, page and page size", () => {
    expect(
      parse("q=admin&scope=in.dept,self&inUse=in.no&page=3&pageSize=25")
    ).toEqual({
      q: "admin",
      filters: {
        scope: { type: "choice", operator: "in", values: ["dept", "self"] },
        inUse: { type: "choice", operator: "in", values: ["no"] },
      },
      page: 3,
      pageSize: 25,
    });
  });

  test("malformed, unknown and empty-operator parameters read as defaults", () => {
    expect(
      parse("scope=bogus&inUse=empty&page=0&pageSize=50&status=in.x")
    ).toEqual(DEFAULT_STATE);
  });

  test("the page sizes are 5, 10 and 25", () => {
    for (const n of ["5", "10", "25"])
      expect(`${parse(`pageSize=${n}`).pageSize}`).toBe(n);
    expect(parse("pageSize=50").pageSize).toBe(10);
  });

  test("a view round-trips, defaults omitted", () => {
    const state = parse(
      "q=a&scope=notin.all&inUse=notin.yes&page=2&pageSize=5"
    );
    expect(serializeRoleState(state)).toBe(
      "q=a&scope=notin.all&inUse=notin.yes&page=2&pageSize=5"
    );
    expect(
      parseRoleState(new URLSearchParams(serializeRoleState(state)))
    ).toEqual(state);
  });

  test("a search or filter change returns to page 1; paging does not", () => {
    const state = parse("page=4");
    expect(withSearch(state, " x ")).toMatchObject({ q: "x", page: 1 });
    const f: Filter = { type: "choice", operator: "in", values: ["self"] };
    const filtered = withFilter(state, "scope", f);
    expect(filtered).toMatchObject({ page: 1, filters: { scope: f } });
    expect(withoutFilter({ ...filtered, page: 3 }, "scope")).toMatchObject({
      page: 1,
      filters: {},
    });
    expect(withoutFilters({ ...filtered, page: 3 }).filters).toEqual({});
    expect(withPageSize(state, 25)).toMatchObject({ pageSize: 25, page: 1 });
    expect(withPage(state, 2).page).toBe(2);
  });

  test("reset clears search and filters but keeps the page size", () => {
    expect(resetView(parse("q=a&scope=in.all&page=3&pageSize=5"))).toEqual({
      ...DEFAULT_STATE,
      pageSize: 5,
    });
  });

  test("clamps a page past the end to the last, and an empty result to 1", () => {
    expect(clampPage(parse("page=9"), 25).page).toBe(3);
    expect(clampPage(parse("page=2"), 25).page).toBe(2);
    // The last role of the last page deleted: 10 roles left, page 2 is gone.
    expect(clampPage(parse("page=2"), 10).page).toBe(1);
    expect(clampPage(parse("page=4"), 0).page).toBe(1);
  });

  test("the list query carries the paging; the export drops it", () => {
    const state = parse("q=a&inUse=in.yes&page=2&pageSize=5");
    expect(toFilters(state)).toEqual({
      q: "a",
      inUse: "in.yes",
      page: 2,
      pageSize: 5,
    });
    expect(toExportQuery(state)).toBe("q=a&inUse=in.yes");
    expect(toExportQuery(DEFAULT_STATE)).toBe("");
  });

  test("the return address is the list's own path or the bare list", () => {
    expect(roleReturnTo("/roles?q=a&page=2")).toBe("/roles?q=a&page=2");
    expect(roleReturnTo("/users")).toBe("/roles");
    expect(roleReturnTo("https://evil.example/roles")).toBe("/roles");
    expect(roleReturnTo(undefined)).toBe("/roles");
  });
});
