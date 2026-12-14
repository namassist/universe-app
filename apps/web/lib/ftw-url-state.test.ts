import { describe, expect, test } from "bun:test";

import type { Filter } from "@universe/contracts";

import { ftwQuery, ftwListState as list } from "./ftw-url-state";

const parse = (query: string) => list.parse(new URLSearchParams(query));
const today: Filter = { type: "date", operator: "today", value: "" };
const shiftNow: Filter = { type: "choice", operator: "in", values: ["now"] };

describe("Monitoring FTW's URL state", () => {
  test("the bare path is today, in the half the site is in now", () => {
    expect(parse("")).toEqual({
      q: "",
      filters: { shift: shiftNow, date: today },
      page: 1,
      pageSize: 10,
      sort: null,
    });
    expect(list.serialize(list.defaults)).toBe("");
    expect(list.serialize(parse(""))).toBe("");
    expect(ftwQuery(parse(""))).toEqual({ page: 1, pageSize: 10 });
  });

  test("reads search, Tanggal, Shift, page and page size", () => {
    const state = parse(
      "q=budi&date=between.2026-12-01,2026-12-10&shift=in.2&page=3&pageSize=25"
    );
    expect(state.q).toBe("budi");
    expect(state.filters.date).toEqual({
      type: "date",
      operator: "between",
      value: "2026-12-01,2026-12-10",
    });
    expect(state.filters.shift).toEqual({
      type: "choice",
      operator: "in",
      values: ["2"],
    });
    expect([state.page, state.pageSize]).toEqual([3, 25]);
  });

  test("shift=all is kept: it is the explicit every half, not the default", () => {
    expect(parse("shift=all").filters.shift).toEqual({ type: "all" });
    expect(list.serialize(parse("shift=all"))).toBe("shift=all");
  });

  test("a preset is written relative, never as a date", () => {
    expect(list.serialize(parse("date=last.7"))).toBe("date=last.7");
    expect(list.serialize(parse("date=yesterday&shift=all"))).toBe(
      "shift=all&date=yesterday"
    );
  });

  test("malformed values, all on Tanggal and a range over 62 days read as the default", () => {
    for (const q of [
      "date=all",
      "date=nonsense",
      "date=expired",
      "date=between.2026-01-01,2026-12-10",
      "date=on.2026-02-30",
    ])
      expect(parse(q).filters.date).toEqual(today);
    expect(parse("page=0&pageSize=7").page).toBe(1);
    expect(parse("pageSize=7").pageSize).toBe(10);
  });

  test("a change of search or filter returns to page 1; Tanggal's x returns to today", () => {
    const state = parse("page=3&date=last.30");
    expect(list.withSearch(state, "x").page).toBe(1);
    const back = list.withoutFilter(state, "date");
    expect(list.serialize(back)).toBe("");
    expect(
      list.serialize(list.withFilter(state, "shift", { type: "all" }))
    ).toBe("date=last.30&shift=all".split("&").reverse().join("&"));
  });

  test("a page past the last clamps", () => {
    expect(list.clampPage(parse("page=9"), 12).page).toBe(2);
    expect(list.clampPage(parse("page=9"), 0).page).toBe(1);
  });

  test("the export carries the search and filters but not the paging", () => {
    expect(list.toExportQuery(parse("q=a&shift=all&page=2&pageSize=5"))).toBe(
      "q=a&shift=all"
    );
  });

  test("reads sort; the default order is never written", () => {
    expect(parse("sort=sleep.asc").sort).toEqual({
      column: "sleep",
      direction: "asc",
    });
    expect(list.serialize(parse("sort=sentAt.desc&shift=all"))).toBe(
      "shift=all&sort=sentAt.desc"
    );
    expect(
      list.serialize(list.withSort(parse("sort=sleep.desc"), "sleep"))
    ).toBe("");
    expect(ftwQuery(parse("sort=date.asc"))).toEqual({
      sort: "date.asc",
      page: 1,
      pageSize: 10,
    });
  });

  test("a malformed or unknown sort reads as the default order", () => {
    for (const q of [
      "sort=sleep",
      "sort=sleep.up",
      "sort=name.asc",
      "sort=sleep.asc.desc",
      "sort=",
    ])
      expect(parse(q).sort).toBeNull();
  });

  test("clicking a header cycles first direction, reverse, default; each returns to page 1", () => {
    let state = parse("page=3");
    const clicks = ["sleep", "sleep", "sleep", "date", "date", "sentAt"];
    const seen = clicks.map((column) => {
      state = list.withSort({ ...state, page: 3 }, column);
      expect(state.page).toBe(1);
      return list.serialize(state);
    });
    expect(seen).toEqual([
      "sort=sleep.asc",
      "sort=sleep.desc",
      "",
      "sort=date.desc",
      "sort=date.asc",
      "sort=sentAt.desc",
    ]);
  });

  test("the sort survives Hapus semua and the empty state's reset, and rides the export", () => {
    const state = parse("sort=sleep.asc&shift=all&q=a&page=2");
    expect(list.serialize(list.withoutFilters(state))).toBe(
      "q=a&sort=sleep.asc"
    );
    expect(list.serialize(list.resetView(state))).toBe("sort=sleep.asc");
    expect(list.toExportQuery(state)).toBe("q=a&shift=all&sort=sleep.asc");
  });
});

describe("the remaining filters in the URL", () => {
  test("each filter reaches the query and the export, and returns to page 1", () => {
    const state = list.parse(
      new URLSearchParams(
        "department=in.a&mess=empty&roster=in.D,other&employeeStatus=notin.induction&ftw=in.tidak&late=in.yes&page=3"
      )
    );
    expect(ftwQuery(state)).toMatchObject({
      department: "in.a",
      mess: "empty",
      roster: "in.D,other",
      employeeStatus: "notin.induction",
      ftw: "in.tidak",
      late: "in.yes",
      page: 3,
    });
    const exported = new URLSearchParams(list.toExportQuery(state));
    expect(exported.get("department")).toBe("in.a");
    expect(exported.get("late")).toBe("in.yes");
    expect(exported.has("page")).toBe(false);
    const next = list.withFilter(state, "ftw", {
      type: "choice",
      operator: "in",
      values: ["fit"],
    });
    expect(next.page).toBe(1);
  });

  test("a malformed value falls back to no filter", () => {
    const state = list.parse(
      new URLSearchParams("department=nonsense&roster=empty&ftw=empty")
    );
    expect(ftwQuery(state).department).toBeUndefined();
    expect(ftwQuery(state).ftw).toBeUndefined();
    expect(ftwQuery(state).roster).toBe("empty");
  });
});
