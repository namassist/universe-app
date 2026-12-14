import { describe, expect, test } from "bun:test";

import type { Filter } from "@universe/contracts";

import { safeReturnPath } from "@/lib/form-rules";

import {
  rosterDataListState as list,
  ROSTER_DATA_PATH,
  rosterDataQuery,
  rosterDetailHref,
} from "./roster-data-url-state";

const parse = (query: string) => list.parse(new URLSearchParams(query));
const aktif: Filter = { type: "choice", operator: "in", values: ["aktif"] };

describe("Roster Data's URL state", () => {
  test("the bare path is the active documents, first page of ten", () => {
    expect(parse("")).toEqual({
      q: "",
      filters: { status: aktif },
      page: 1,
      pageSize: 10,
    });
    expect(list.serialize(parse(""))).toBe("");
    expect(rosterDataQuery(parse(""))).toEqual({ page: 1, pageSize: 10 });
  });

  test("reads Departemen, Periode, Status, page and page size", () => {
    const s = parse(
      "department=in.a,b&period=notin.2026-11&status=in.arsip&page=3&pageSize=25"
    );
    expect(s.filters.department).toEqual({
      type: "choice",
      operator: "in",
      values: ["a", "b"],
    });
    expect(s.filters.period).toEqual({
      type: "choice",
      operator: "notin",
      values: ["2026-11"],
    });
    expect(s.filters.status).toEqual({
      type: "choice",
      operator: "in",
      values: ["arsip"],
    });
    expect([s.page, s.pageSize]).toEqual([3, 25]);
  });

  test("status=all is kept: it is the explicit Semua, not the default", () => {
    expect(parse("status=all").filters.status).toEqual({ type: "all" });
    expect(list.serialize(parse("status=all"))).toBe("status=all");
    expect(rosterDataQuery(parse("status=all"))).toEqual({
      status: "all",
      page: 1,
      pageSize: 10,
    });
  });

  test("Status at its default is not written; arsip is", () => {
    expect(list.serialize(parse("status=in.aktif"))).toBe("");
    expect(list.serialize(parse("status=in.arsip"))).toBe("status=in.arsip");
  });

  test("malformed values fall back to their default", () => {
    expect(parse("status=nonsense&page=0&pageSize=7&period=bogus")).toEqual({
      q: "",
      filters: { status: aktif },
      page: 1,
      pageSize: 10,
    });
  });

  test("a search in the URL means nothing: the list has none", () => {
    expect(rosterDataQuery(parse("q=budi"))).toEqual({ page: 1, pageSize: 10 });
  });

  test("a change of filter returns to page 1; removing Status returns it to Aktif", () => {
    const s = parse("page=3&status=all");
    const next = list.withFilter(s, "period", {
      type: "choice",
      operator: "in",
      values: ["2026-12"],
    });
    expect(next.page).toBe(1);
    expect(list.serialize(next)).toBe("period=in.2026-12&status=all");
    const reset = list.withoutFilter(next, "status");
    expect(
      list.serialize(list.parse(new URLSearchParams(list.serialize(reset))))
    ).toBe("period=in.2026-12");
  });

  test("a page past the end clamps to the last page", () => {
    expect(list.clampPage(parse("page=9"), 21).page).toBe(3);
    expect(list.clampPage(parse("page=9"), 0).page).toBe(1);
  });
});

describe("the link to a document's grid", () => {
  test("carries the list's current URL as returnTo, which the safe return accepts", () => {
    const here = `${ROSTER_DATA_PATH}?period=in.2026-12&page=2`;
    const href = rosterDetailHref("abc-123", here);
    const url = new URL(href, "http://x");
    expect(url.pathname).toBe("/roster-data/detail");
    expect(url.searchParams.get("p")).toBe("abc-123");
    expect(
      safeReturnPath(ROSTER_DATA_PATH, url.searchParams.get("returnTo"))
    ).toBe(here);
  });
});
