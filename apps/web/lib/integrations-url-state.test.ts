import { describe, expect, test } from "bun:test";

import { PAGE_SIZES, type Filter } from "@universe/contracts";

import {
  integrationsQuery,
  integrationsListState as list,
} from "./integrations-url-state";

const parse = (query: string) => list.parse(new URLSearchParams(query));

describe("the Integrasi API list's URL state", () => {
  test("a bare URL is the default view, and writes back as a bare path", () => {
    expect(parse("")).toEqual({ q: "", filters: {}, page: 1, pageSize: 10 });
    expect(list.serialize(list.defaults)).toBe("");
  });

  test("reads search, Status, page and page size", () => {
    expect(parse("q=hris&status=in.ending,expired&page=2&pageSize=25")).toEqual(
      {
        q: "hris",
        filters: {
          status: {
            type: "choice",
            operator: "in",
            values: ["ending", "expired"],
          },
        },
        page: 2,
        pageSize: 25,
      }
    );
  });

  test("malformed and unknown values read as defaults", () => {
    expect(parse("status=bogus&page=0&pageSize=50&color=red")).toEqual(
      parse("")
    );
  });

  test("the sizes offered are 5, 10 and 25", () => {
    for (const size of PAGE_SIZES)
      expect(parse(`pageSize=${size}`).pageSize).toBe(size);
    expect(parse("pageSize=100").pageSize).toBe(10);
  });

  test("serializing omits defaults and round-trips the rest", () => {
    const state = parse("q=hris&status=notin.revoked&page=3&pageSize=5");
    const qs = list.serialize(state);
    expect(qs).toBe("q=hris&status=notin.revoked&page=3&pageSize=5");
    expect(parse(qs)).toEqual(state);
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

  test("the query sent is the one the prefetch and the screen share", () => {
    expect(integrationsQuery(parse("q=hris&status=in.active&page=2"))).toEqual({
      q: "hris",
      status: "in.active",
      page: 2,
      pageSize: 10,
    });
    expect(integrationsQuery(parse(""))).toEqual({ page: 1, pageSize: 10 });
  });
});
