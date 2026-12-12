import { describe, expect, test } from "bun:test";

import type { Filter } from "@universe/contracts";

import {
  accountReturnTo,
  clampPage,
  DEFAULT_STATE,
  isPastEnd,
  parseAccountState,
  resetView,
  serializeAccountState,
  toExportQuery,
  toFilters,
  withFilter,
  withoutFilter,
  withoutFilters,
  withPage,
  withPageSize,
  withSearch,
} from "./accounts-url-state";

const parse = (query: string) => parseAccountState(new URLSearchParams(query));

describe("the account list's URL state", () => {
  test("a bare URL is the default view", () => {
    expect(parse("")).toEqual(DEFAULT_STATE);
    expect(DEFAULT_STATE).toEqual({
      q: "",
      filters: {},
      page: 1,
      pageSize: 10,
    });
    expect(serializeAccountState(DEFAULT_STATE)).toBe("");
  });

  test("reads search, Status, page and page size", () => {
    expect(parse("q=budi&status=notin.active&page=3&pageSize=25")).toEqual({
      q: "budi",
      filters: {
        status: { type: "choice", operator: "notin", values: ["active"] },
      },
      page: 3,
      pageSize: 25,
    });
  });

  test("reads Role, Password and Role default, and builds the same query", () => {
    const state = parse(
      "role=all.r1,r2&password=in.mustChange&defaultRole=notin.r1"
    );
    expect(state.filters).toEqual({
      role: { type: "set", operator: "all", values: ["r1", "r2"] },
      password: { type: "choice", operator: "in", values: ["mustChange"] },
      defaultRole: { type: "choice", operator: "notin", values: ["r1"] },
    });
    expect(toFilters(state)).toMatchObject({
      role: "all.r1,r2",
      password: "in.mustChange",
      defaultRole: "notin.r1",
    });
    expect(toExportQuery(state)).toBe(
      "role=all.r1%2Cr2&password=in.mustChange&defaultRole=notin.r1"
    );
    expect(
      parseAccountState(new URLSearchParams(serializeAccountState(state)))
    ).toEqual(state);
  });

  test("a malformed Role or Password reads as no filter", () => {
    expect(parse("role=bogus&role=any.")).toEqual(DEFAULT_STATE);
    expect(parse("defaultRole=empty&password=empty")).toEqual(DEFAULT_STATE);
  });

  test("malformed, unknown and old parameters read as defaults", () => {
    expect(
      parse("status=bogus&page=0&pageSize=50&role=in.x&active=true&empty=1")
    ).toEqual(DEFAULT_STATE);
    // Empty / not empty mean nothing on a column that is never empty.
    expect(parse("status=empty")).toEqual(DEFAULT_STATE);
  });

  test("the page sizes are 5, 10 and 25", () => {
    for (const n of ["5", "10", "25"])
      expect(`${parse(`pageSize=${n}`).pageSize}`).toBe(n);
    expect(parse("pageSize=50").pageSize).toBe(10);
  });

  test("a view round-trips, defaults omitted", () => {
    const state = parse("q=a&status=in.active,inactive&page=2&pageSize=5");
    expect(serializeAccountState(state)).toBe(
      "q=a&status=in.active%2Cinactive&page=2&pageSize=5"
    );
    expect(
      parseAccountState(new URLSearchParams(serializeAccountState(state)))
    ).toEqual(state);
    expect(serializeAccountState(parse("page=1&pageSize=10"))).toBe("");
  });

  test("a search or filter change returns to page 1; paging does not", () => {
    const state = parse("page=4");
    expect(withSearch(state, " x ")).toMatchObject({ q: "x", page: 1 });
    const f: Filter = { type: "choice", operator: "in", values: ["active"] };
    const filtered = withFilter(state, "status", f);
    expect(filtered).toMatchObject({ page: 1, filters: { status: f } });
    expect(withoutFilter({ ...filtered, page: 3 }, "status")).toMatchObject({
      page: 1,
      filters: {},
    });
    expect(withoutFilters({ ...filtered, page: 3 }).filters).toEqual({});
    expect(withPageSize(state, 25)).toMatchObject({ pageSize: 25, page: 1 });
    expect(withPage(state, 2).page).toBe(2);
  });

  test("reset clears search and Status but keeps the page size", () => {
    expect(resetView(parse("q=a&status=in.active&page=3&pageSize=5"))).toEqual({
      ...DEFAULT_STATE,
      pageSize: 5,
    });
  });

  test("clamps a page past the end to the last, and an empty result to 1", () => {
    expect(clampPage(parse("page=9"), 25).page).toBe(3);
    expect(clampPage(parse("page=2"), 25).page).toBe(2);
    expect(clampPage(parse("page=4"), 0).page).toBe(1);
    expect(isPastEnd(parse("page=4"), 25)).toBe(true);
    expect(isPastEnd(parse("page=3"), 25)).toBe(false);
  });

  test("the list query carries the paging; the export drops it", () => {
    const state = parse("q=a&status=in.inactive&page=2&pageSize=5");
    expect(toFilters(state)).toEqual({
      q: "a",
      status: "in.inactive",
      page: 2,
      pageSize: 5,
    });
    expect(toExportQuery(state)).toBe("q=a&status=in.inactive");
    expect(toExportQuery(DEFAULT_STATE)).toBe("");
  });

  test("the return address is the list's own path or the bare list", () => {
    expect(accountReturnTo("/users?q=a&page=2")).toBe("/users?q=a&page=2");
    expect(accountReturnTo("/users")).toBe("/users");
    expect(accountReturnTo("/users/import")).toBe("/users");
    expect(accountReturnTo("/employees")).toBe("/users");
    expect(accountReturnTo("https://evil.example/users")).toBe("/users");
    expect(accountReturnTo("//evil.example/users")).toBe("/users");
    expect(accountReturnTo(["/users?q=a"])).toBe("/users");
    expect(accountReturnTo(undefined)).toBe("/users");
  });
});
