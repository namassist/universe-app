import { describe, expect, test } from "bun:test";

import type { Filter } from "@universe/contracts";

import {
  rosterCorrectionListState as list,
  rosterCorrectionHref,
  rosterCorrectionNewHref,
  rosterCorrectionQuery,
} from "./roster-correction-url-state";

const parse = (query: string) => list.parse(new URLSearchParams(query));
const aktif: Filter = { type: "choice", operator: "in", values: ["active"] };

describe("Koreksi Roster's URL state", () => {
  test("the bare path is every day, Aktif, newest corrected day first", () => {
    expect(parse("")).toEqual({
      q: "",
      filters: { status: aktif },
      page: 1,
      pageSize: 10,
      sort: null,
    });
    expect(list.serialize(list.defaults)).toBe("");
    expect(list.serialize(parse(""))).toBe("");
    expect(rosterCorrectionQuery(parse(""))).toEqual({ page: 1, pageSize: 10 });
  });

  test("reads search, every filter, sort, page and page size", () => {
    const state = parse(
      "q=budi&date=between.2026-12-01,2026-12-10&department=in.a&status=in.withdrawn&toCode=in.D&fromCode=empty&createdBy=notin.u1&sort=createdAt.asc&page=3&pageSize=25"
    );
    expect(state.q).toBe("budi");
    expect(state.filters.date).toEqual({
      type: "date",
      operator: "between",
      value: "2026-12-01,2026-12-10",
    });
    expect(state.filters.status).toMatchObject({ values: ["withdrawn"] });
    expect(state.filters.fromCode).toMatchObject({ operator: "empty" });
    expect(state.sort).toEqual({ column: "createdAt", direction: "asc" });
    expect([state.page, state.pageSize]).toEqual([3, 25]);
  });

  test("status=all is kept: it is the explicit Semua, not the default", () => {
    expect(parse("status=all").filters.status).toEqual({ type: "all" });
    expect(list.serialize(parse("status=all"))).toBe("status=all");
    expect(rosterCorrectionQuery(parse("status=all"))).toMatchObject({
      status: "all",
    });
  });

  test("Hari ini is written relative, never as a date", () => {
    expect(list.serialize(parse("date=today"))).toBe("date=today");
    expect(list.serialize(parse("date=today&status=all"))).toBe(
      "date=today&status=all"
    );
  });

  test("malformed values read as their default", () => {
    for (const q of [
      "date=yesterday",
      "date=all",
      "date=nonsense",
      "toCode=empty",
      "status=nonsense",
      "sort=reason.asc",
      "sort=date",
      "page=0",
      "page=abc",
      "pageSize=7",
    ])
      expect(list.serialize(parse(q))).toBe("");
  });

  test("a page past the last clamps to the last; an empty result is page 1", () => {
    const state = parse("page=9&pageSize=5");
    expect(list.isPastEnd(state, 12)).toBe(true);
    expect(list.clampPage(state, 12).page).toBe(3);
    expect(list.clampPage(state, 0).page).toBe(1);
  });

  test("a change of search, filter or sort returns to page 1; paging does not", () => {
    const s = parse("page=3");
    expect(list.withSearch(s, "x").page).toBe(1);
    expect(
      list.withFilter(s, "toCode", {
        type: "choice",
        operator: "in",
        values: ["D"],
      }).page
    ).toBe(1);
    expect(list.withoutFilter(s, "date").page).toBe(1);
    expect(list.withSort(s, "date").page).toBe(1);
    expect(list.withPageSize(s, 5).page).toBe(1);
    expect(list.withPage(s, 4).page).toBe(4);
  });

  test("Status's × returns to Aktif: removing it restores the default, written as nothing", () => {
    const withdrawn = parse("status=in.withdrawn");
    const reset = list.withoutFilter(withdrawn, "status");
    expect(list.serialize(reset)).toBe("");
  });

  test("Tanggal's sort cycles newest first, oldest first, default", () => {
    let s = parse("");
    s = list.withSort(s, "date");
    expect(list.serialize(s)).toBe("sort=date.desc");
    s = list.withSort(s, "date");
    expect(list.serialize(s)).toBe("sort=date.asc");
    s = list.withSort(s, "date");
    expect(list.serialize(s)).toBe("");
  });

  test("Dibuat's sort cycles newest first, oldest first, default", () => {
    let s = parse("");
    s = list.withSort(s, "createdAt");
    expect(list.serialize(s)).toBe("sort=createdAt.desc");
    s = list.withSort(s, "createdAt");
    expect(list.serialize(s)).toBe("sort=createdAt.asc");
    s = list.withSort(s, "createdAt");
    expect(list.serialize(s)).toBe("");
  });

  test("a click on the other column starts it at its first direction", () => {
    const s = list.withSort(parse("sort=date.asc"), "createdAt");
    expect(list.serialize(s)).toBe("sort=createdAt.desc");
  });

  test("a sort change from page 3 writes no page, and the default sort is never written", () => {
    const s = list.withSort(parse("page=3&sort=date.asc"), "date");
    expect(s.sort).toBeNull();
    expect(s.page).toBe(1);
    expect(list.serialize(s)).toBe("");
    expect(list.serialize(parse("sort=date.desc&page=2"))).toBe(
      "sort=date.desc&page=2"
    );
  });

  test("a malformed sort is the default order", () => {
    for (const raw of ["date.up", "createdAt", "nik.asc", "date.asc.x", "."]) {
      expect(parse(`sort=${raw}`).sort).toBeNull();
    }
  });

  test("Hapus semua clears the pills and keeps the search; the reset keeps page size and sort", () => {
    const s = parse("q=a&toCode=in.D&status=all&pageSize=5&sort=date.asc");
    expect(list.serialize(list.withoutFilters(s))).toBe(
      "q=a&sort=date.asc&pageSize=5"
    );
    expect(list.serialize(list.resetView(s))).toBe("sort=date.asc&pageSize=5");
  });

  test("the list's href carries its view, for Tambah koreksi's returnTo", () => {
    expect(rosterCorrectionHref(parse(""))).toBe("/roster-correction");
    expect(rosterCorrectionHref(parse("status=all&page=2"))).toBe(
      "/roster-correction?status=all&page=2"
    );
  });

  test("Tambah koreksi carries the list's URL as returnTo, encoded", () => {
    expect(rosterCorrectionNewHref(parse(""))).toBe(
      "/roster-correction/new?returnTo=%2Froster-correction"
    );
    const href = rosterCorrectionNewHref(parse("q=a%20b&status=all"));
    const returnTo = new URL(href, "http://x").searchParams.get("returnTo");
    expect(returnTo).toBe("/roster-correction?q=a+b&status=all");
  });
});
