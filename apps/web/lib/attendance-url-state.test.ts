import { describe, expect, test } from "bun:test";

import type { Filter } from "@universe/contracts";

import {
  attendanceQuery,
  attendanceListState as list,
} from "./attendance-url-state";

const parse = (query: string) => list.parse(new URLSearchParams(query));
const today: Filter = { type: "date", operator: "today", value: "" };
const rosterNow: Filter = { type: "choice", operator: "in", values: ["now"] };

describe("Attendance's URL state", () => {
  test("the bare path is today, on the shift the desk is asking about", () => {
    expect(parse("")).toEqual({
      q: "",
      filters: { date: today, roster: rosterNow },
      page: 1,
      pageSize: 10,
      sort: null,
    });
    expect(list.serialize(list.defaults)).toBe("");
    expect(list.serialize(parse(""))).toBe("");
    expect(attendanceQuery(parse(""))).toEqual({ page: 1, pageSize: 10 });
  });

  test("reads search, Tanggal, Roster, page and page size", () => {
    const state = parse(
      "q=budi&date=between.2026-12-01,2026-12-10&roster=in.N&page=3&pageSize=25"
    );
    expect(state.q).toBe("budi");
    expect(state.filters.date).toEqual({
      type: "date",
      operator: "between",
      value: "2026-12-01,2026-12-10",
    });
    expect(state.filters.roster).toEqual({
      type: "choice",
      operator: "in",
      values: ["N"],
    });
    expect([state.page, state.pageSize]).toEqual([3, 25]);
  });

  test("roster=all is kept: it is Semua, not the default", () => {
    expect(parse("roster=all").filters.roster).toEqual({ type: "all" });
    expect(list.serialize(parse("roster=all"))).toBe("roster=all");
    expect(attendanceQuery(parse("roster=all")).roster).toBe("all");
  });

  test("a preset is written relative, never as a date", () => {
    expect(list.serialize(parse("date=last.7"))).toBe("date=last.7");
    expect(attendanceQuery(parse("date=yesterday")).date).toBe("yesterday");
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
    expect(parse("roster=nonsense").filters.roster).toEqual(rosterNow);
    expect(parse("page=0&pageSize=7").page).toBe(1);
    expect(parse("pageSize=7").pageSize).toBe(10);
  });

  test("a change of search or filter returns to page 1; the x of Tanggal and Roster returns to the default", () => {
    const state = parse("page=3&date=last.30&roster=all");
    expect(list.withSearch(state, "x").page).toBe(1);
    expect(
      list.withFilter(state, "status", {
        type: "choice",
        operator: "in",
        values: ["late"],
      }).page
    ).toBe(1);
    expect(list.serialize(list.withoutFilter(state, "date"))).toBe(
      "roster=all"
    );
    expect(list.serialize(list.withoutFilter(state, "roster"))).toBe(
      "date=last.30"
    );
  });

  test("the empty state's button writes roster=all", () => {
    expect(
      list.serialize(list.withFilter(parse(""), "roster", { type: "all" }))
    ).toBe("roster=all");
  });

  test("a page past the last clamps", () => {
    expect(list.clampPage(parse("page=9"), 12).page).toBe(2);
    expect(list.clampPage(parse("page=9"), 0).page).toBe(1);
  });

  test("the export carries the search, filters and sort but not the paging", () => {
    expect(
      list.toExportQuery(parse("q=a&roster=all&sort=in.asc&page=2&pageSize=5"))
    ).toBe("q=a&roster=all&sort=in.asc");
  });

  test("each pill reaches the query and the export", () => {
    const state = parse(
      "status=in.late,no-show&department=in.a&position=notin.b&company=in.c&machine=in.d&page=3"
    );
    expect(attendanceQuery(state)).toMatchObject({
      status: "in.late,no-show",
      department: "in.a",
      position: "notin.b",
      company: "in.c",
      machine: "in.d",
      page: 3,
    });
    const exported = new URLSearchParams(list.toExportQuery(state));
    expect(exported.get("machine")).toBe("in.d");
    expect(exported.has("page")).toBe(false);
  });

  test("reads sort; the default order is never written", () => {
    expect(parse("sort=in.asc").sort).toEqual({
      column: "in",
      direction: "asc",
    });
    expect(list.serialize(parse("sort=date.desc&roster=all"))).toBe(
      "roster=all&sort=date.desc"
    );
    expect(list.serialize(list.withSort(parse("sort=in.asc"), "in"))).toBe("");
    for (const q of ["sort=in", "sort=in.up", "sort=name.asc", "sort="])
      expect(parse(q).sort).toBeNull();
  });

  test("clicking a header cycles latest first, reverse, default; each returns to page 1", () => {
    let state = parse("page=3");
    const seen = ["in", "in", "in", "date", "date"].map((column) => {
      state = list.withSort({ ...state, page: 3 }, column);
      expect(state.page).toBe(1);
      return list.serialize(state);
    });
    expect(seen).toEqual([
      "sort=in.desc",
      "sort=in.asc",
      "",
      "sort=date.desc",
      "sort=date.asc",
    ]);
  });

  test("the sort survives Hapus semua and the empty state's reset", () => {
    const state = parse("sort=in.asc&roster=all&q=a&page=2");
    expect(list.serialize(list.withoutFilters(state))).toBe("q=a&sort=in.asc");
    expect(list.serialize(list.resetView(state))).toBe("sort=in.asc");
  });
});
