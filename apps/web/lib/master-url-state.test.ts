import { describe, expect, test } from "bun:test";

import { MASTER_KINDS } from "@universe/contracts";

import { catalogueListState } from "./master-url-state";

const parse = (query: string) =>
  catalogueListState("jabatan").parse(new URLSearchParams(query));

describe("a catalogue's list state", () => {
  test("a bare URL is the default view", () => {
    expect(parse("")).toEqual({ q: "", filters: {}, page: 1, pageSize: 10 });
  });

  test("reads search, Status, page and page size", () => {
    expect(parse("q=driver&status=notin.inactive&page=3&pageSize=25")).toEqual({
      q: "driver",
      filters: {
        status: { type: "choice", operator: "notin", values: ["inactive"] },
      },
      page: 3,
      pageSize: 25,
    });
  });

  test("malformed and unknown values read as defaults", () => {
    expect(parse("status=bogus&page=0&pageSize=7&color=red")).toEqual(
      parse("")
    );
  });

  test("the default view serializes to nothing; a view round-trips", () => {
    const list = catalogueListState("mess");
    expect(list.serialize(list.defaults)).toBe("");
    const state = parse("q=a&status=in.active&page=2&pageSize=5");
    expect(list.parse(new URLSearchParams(list.serialize(state)))).toEqual(
      state
    );
  });

  test("a search or filter change returns to page 1", () => {
    const list = catalogueListState("mess");
    const state = parse("page=4");
    expect(list.withSearch(state, "x").page).toBe(1);
    expect(
      list.withFilter(state, "status", {
        type: "choice",
        operator: "in",
        values: ["active"],
      }).page
    ).toBe(1);
  });

  test("clamps a page past the end, and the export drops the paging", () => {
    const list = catalogueListState("mess");
    const state = parse("q=a&status=in.active&page=9");
    expect(list.clampPage(state, 25).page).toBe(3);
    expect(list.toExportQuery(state)).toBe("q=a&status=in.active");
  });

  test("every catalogue has one", () => {
    for (const kind of MASTER_KINDS)
      expect(catalogueListState(kind).defaults.pageSize).toBe(10);
  });
});
