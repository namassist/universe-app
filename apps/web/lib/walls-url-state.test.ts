import { describe, expect, test } from "bun:test";

import { PAGE_SIZES, type Filter } from "@universe/contracts";

import {
  wallListState as list,
  WALL_LIST_PATH,
  wallsQuery,
} from "./walls-url-state";

const parse = (query: string) => list.parse(new URLSearchParams(query));

describe("the wall lists' URL state", () => {
  test("a bare URL is the default view, and writes back as a bare path", () => {
    expect(parse("")).toEqual({ q: "", filters: {}, page: 1, pageSize: 10 });
    expect(list.serialize(list.defaults)).toBe("");
  });

  test("reads search, Status, page and page size", () => {
    expect(parse("q=dsp-f&status=in.inactive&page=2&pageSize=25")).toEqual({
      q: "dsp-f",
      filters: {
        status: { type: "choice", operator: "in", values: ["inactive"] },
      },
      page: 2,
      pageSize: 25,
    });
  });

  test("malformed and unknown values read as defaults", () => {
    expect(
      parse("status=bogus&page=0&pageSize=50&color=red&layout=in.monitor-2")
    ).toEqual(parse(""));
    expect(parse("status=in.&page=abc").filters).toEqual({});
  });

  test("the sizes offered are 5, 10 and 25, and 10 is the default", () => {
    for (const size of PAGE_SIZES)
      expect(parse(`pageSize=${size}`).pageSize).toBe(size);
    expect(parse("pageSize=100").pageSize).toBe(10);
    expect(list.serialize(parse("pageSize=10"))).toBe("");
  });

  test("serializing omits defaults and round-trips the rest", () => {
    const state = parse("q=dsp&status=notin.active&page=3&pageSize=5");
    const qs = list.serialize(state);
    expect(qs).toBe("q=dsp&status=notin.active&page=3&pageSize=5");
    expect(parse(qs)).toEqual(state);
  });

  test("a search or a filter change returns to page 1", () => {
    const state = parse("page=4");
    expect(list.withSearch(state, "x").page).toBe(1);
    const filter: Filter = {
      type: "choice",
      operator: "in",
      values: ["inactive"],
    };
    const filtered = list.withFilter(state, "status", filter);
    expect(filtered.page).toBe(1);
    expect(list.withoutFilter(filtered, "status").page).toBe(1);
  });

  test("a filter field is used at most once: applying again replaces it", () => {
    const once = list.withFilter(parse(""), "status", {
      type: "choice",
      operator: "in",
      values: ["active"],
    });
    const twice = list.withFilter(once, "status", {
      type: "choice",
      operator: "notin",
      values: ["inactive"],
    });
    expect(Object.keys(twice.filters)).toEqual(["status"]);
    expect(twice.filters.status).toMatchObject({ operator: "notin" });
  });

  test("Hapus semua drops the filters and the search, and returns to page 1", () => {
    const state = parse("q=a&status=in.active&page=3&pageSize=25");
    expect(list.withoutFilters(state)).toMatchObject({
      q: "a",
      filters: {},
      page: 1,
      pageSize: 25,
    });
    expect(list.resetView(state)).toEqual({
      q: "",
      filters: {},
      page: 1,
      pageSize: 25,
    });
  });

  test("a page past the last clamps; an empty result is page 1", () => {
    expect(list.clampPage(parse("page=9"), 12).page).toBe(2);
    expect(list.clampPage(parse("page=9"), 0).page).toBe(1);
    expect(list.isPastEnd(parse("page=9"), 12)).toBe(true);
    expect(list.isPastEnd(parse("page=2"), 12)).toBe(false);
  });

  test("the query sent names its kind and is the one prefetch and screen share", () => {
    expect(wallsQuery("fleet", parse("q=dsp&status=in.active&page=2"))).toEqual(
      { kind: "fleet", q: "dsp", status: "in.active", page: 2, pageSize: 10 }
    );
    expect(wallsQuery("att", parse(""))).toEqual({
      kind: "att",
      page: 1,
      pageSize: 10,
    });
  });

  test("each screen returns to its own path", () => {
    expect(WALL_LIST_PATH.att).toBe("/display-attendance");
    expect(WALL_LIST_PATH.fleet).toBe("/display-fleet");
  });
});
