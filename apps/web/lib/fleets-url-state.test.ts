import { describe, expect, test } from "bun:test";

import { PAGE_SIZES, type Filter } from "@universe/contracts";

import {
  fleetsNarrowed,
  fleetsQuery,
  fleetsListState as list,
} from "./fleets-url-state";

const parse = (query: string) => list.parse(new URLSearchParams(query));

describe("the Setting Fleet list's URL state", () => {
  test("a bare URL is the default view, and writes back as a bare path", () => {
    expect(parse("")).toEqual({ q: "", filters: {}, page: 1, pageSize: 10 });
    expect(list.serialize(list.defaults)).toBe("");
  });

  test("reads search, Status, page and page size", () => {
    expect(parse("q=DT4027&status=in.inactive&page=2&pageSize=25")).toEqual({
      q: "DT4027",
      filters: {
        status: { type: "choice", operator: "in", values: ["inactive"] },
      },
      page: 2,
      pageSize: 25,
    });
  });

  test("reads Angkutan's four operators and writes them back", () => {
    expect(parse("transport=in.b1,b2").filters).toEqual({
      transport: { type: "choice", operator: "in", values: ["b1", "b2"] },
    });
    for (const value of ["in.b1", "notin.b1", "empty", "notempty"])
      expect(list.serialize(parse(`transport=${value}`))).toBe(
        `transport=${value}`
      );
    expect(fleetsQuery(parse("transport=empty"))).toEqual({
      transport: "empty",
      page: 1,
      pageSize: 10,
    });
  });

  test("malformed and unknown values read as defaults", () => {
    expect(parse("status=inactive&page=0&pageSize=50&color=red")).toEqual(
      parse("")
    );
  });

  test("the sizes offered are 5, 10 and 25", () => {
    for (const size of PAGE_SIZES)
      expect(parse(`pageSize=${size}`).pageSize).toBe(size);
    expect(parse("pageSize=100").pageSize).toBe(10);
  });

  test("serializing omits defaults and round-trips the rest", () => {
    const qs = "q=DT4027&status=notin.active&page=3&pageSize=5";
    expect(list.serialize(parse(qs))).toBe(qs);
  });

  test("a search or a filter change returns to page 1", () => {
    const state = parse("page=4");
    expect(list.withSearch(state, "x").page).toBe(1);
    const filter: Filter = {
      type: "choice",
      operator: "in",
      values: ["active"],
    };
    expect(list.withFilter(state, "status", filter).page).toBe(1);
    expect(
      list.withoutFilter(list.withFilter(state, "status", filter), "status")
        .page
    ).toBe(1);
  });

  test("a page past the last clamps; an empty result is page 1", () => {
    expect(list.clampPage(parse("page=9"), 12).page).toBe(2);
    expect(list.clampPage(parse("page=9"), 0).page).toBe(1);
  });

  test("the query sent holds only what narrows, and the paging", () => {
    expect(fleetsQuery(parse("q=ex&status=in.active&page=2"))).toEqual({
      q: "ex",
      status: "in.active",
      page: 2,
      pageSize: 10,
    });
    expect(fleetsQuery(parse(""))).toEqual({ page: 1, pageSize: 10 });
  });
});

/* The fixed entries (Support, Tanpa fleet, Fleet Spare) show only while
   nothing narrows the list. */
describe("whether the list is narrowed", () => {
  test("by a search or a filter", () => {
    expect(fleetsNarrowed(parse("q=ex"))).toBe(true);
    expect(fleetsNarrowed(parse("status=in.active"))).toBe(true);
    expect(fleetsNarrowed(parse("status=in.active,inactive"))).toBe(true);
    expect(fleetsNarrowed(parse("transport=empty"))).toBe(true);
  });

  test("not by the page or its size, nor by a value it cannot read", () => {
    for (const query of ["", "page=3&pageSize=5", "q=%20%20", "status=bogus"])
      expect(fleetsNarrowed(parse(query))).toBe(false);
  });
});
