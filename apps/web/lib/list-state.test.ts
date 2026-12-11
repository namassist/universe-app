import { describe, expect, test } from "bun:test";

import type { FilterSpec } from "@universe/contracts";

import { createListState } from "./list-state";

// A second, non-employee list: a status choice and a text description.
const SPEC = {
  status: { type: "choice" },
  deskripsi: { type: "text" },
} satisfies FilterSpec;

const list = createListState({
  spec: SPEC,
  defaultPageSize: 5,
  pageSizes: [5, 20, 50],
});
const parse = (q: string) => list.parse(new URLSearchParams(q));

describe("createListState", () => {
  test("a bare URL is the default view", () => {
    expect(parse("")).toEqual(list.defaults);
    expect(list.defaults).toEqual({ q: "", filters: {}, page: 1, pageSize: 5 });
  });

  test("parses, and malformed values read as defaults", () => {
    expect(parse("q=%20abc%20&status=in.active&page=2&pageSize=20")).toEqual({
      q: "abc",
      filters: {
        status: { type: "choice", operator: "in", values: ["active"] },
      },
      page: 2,
      pageSize: 20,
    });
    expect(parse("page=0&pageSize=7&status=bogus&unknown=x")).toEqual(
      list.defaults
    );
  });

  test("reads server-style search params", () => {
    expect(list.parse({ q: ["a", "b"], page: "3" }).q).toBe("a");
  });

  test("serialize omits defaults and round-trips", () => {
    expect(list.serialize(list.defaults)).toBe("");
    const s = parse("q=abc&status=in.active&page=2&pageSize=20");
    expect(list.serialize(s)).toBe("q=abc&status=in.active&page=2&pageSize=20");
    expect(parse(list.serialize(s))).toEqual(s);
  });

  test("a search or filter change returns to page 1", () => {
    const s = parse("page=4");
    expect(list.withSearch(s, " x ")).toMatchObject({ q: "x", page: 1 });
    const f = list.withFilter(s, "status", {
      type: "choice",
      operator: "in",
      values: ["inactive"],
    });
    expect(f.page).toBe(1);
    expect(list.withoutFilter(f, "status").filters).toEqual({});
    expect(list.withPageSize(s, 50)).toMatchObject({ pageSize: 50, page: 1 });
    expect(list.withPage(s, 2).page).toBe(2);
  });

  test("resetView keeps only the page size", () => {
    expect(list.resetView(parse("q=a&pageSize=20&page=3"))).toEqual({
      ...list.defaults,
      pageSize: 20,
    });
  });

  test("clamps a page past the last", () => {
    const s = parse("page=9");
    expect(list.isPastEnd(s, 12)).toBe(true);
    expect(list.clampPage(s, 12).page).toBe(3);
    expect(list.clampPage(s, 0).page).toBe(1);
    expect(list.clampPage(parse("page=3"), 12).page).toBe(3);
  });

  test("request filters and the export query", () => {
    const s = parse("q=abc&status=in.active&page=2&pageSize=20");
    expect(list.toFilters(s)).toEqual({
      q: "abc",
      status: "in.active",
      page: 2,
      pageSize: 20,
    });
    expect(list.toExportQuery(s)).toBe("q=abc&status=in.active");
  });
});
