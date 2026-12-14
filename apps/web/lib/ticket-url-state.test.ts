import { describe, expect, test } from "bun:test";

import type { Filter } from "@universe/contracts";

import { ticketListState as list, ticketQuery } from "./ticket-url-state";

const parse = (query: string) => list.parse(new URLSearchParams(query));
const today: Filter = { type: "date", operator: "today", value: "" };

describe("Tiket's URL state", () => {
  test("the bare path is today, newest first, ten to a page", () => {
    expect(parse("")).toEqual({
      q: "",
      filters: { date: today },
      page: 1,
      pageSize: 10,
      sort: null,
    });
    expect(list.serialize(parse(""))).toBe("");
    expect(ticketQuery(parse(""))).toEqual({ page: 1, pageSize: 10 });
  });

  test("reads search, Tanggal, the filters, page and page size", () => {
    const state = parse(
      "q=budi&date=between.2026-12-01,2026-12-10&status=in.failed&shift=notin.night&role=empty&printer=in.p1&department=in.d1&page=3&pageSize=25"
    );
    expect(state.q).toBe("budi");
    expect(state.filters.date).toEqual({
      type: "date",
      operator: "between",
      value: "2026-12-01,2026-12-10",
    });
    expect(state.filters.status).toEqual({
      type: "choice",
      operator: "in",
      values: ["failed"],
    });
    expect(state.filters.role).toMatchObject({ operator: "empty" });
    expect([state.page, state.pageSize]).toEqual([3, 25]);
    expect(ticketQuery(state)).toMatchObject({
      q: "budi",
      status: "in.failed",
      shift: "notin.night",
      role: "empty",
      printer: "in.p1",
      department: "in.d1",
      page: 3,
      pageSize: 25,
    });
  });

  test("a preset is written relative, never as a date", () => {
    expect(list.serialize(parse("date=last.7"))).toBe("date=last.7");
    expect(list.serialize(parse("date=yesterday&status=in.dry"))).toBe(
      "date=yesterday&status=in.dry"
    );
    expect(ticketQuery(parse("date=yesterday")).date).toBe("yesterday");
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
    expect(parse("status=in.").filters.status).toBeUndefined();
  });

  test("a change of search, filter or sort returns to page 1; Tanggal's x returns to today", () => {
    const state = parse("page=3&date=last.30");
    expect(list.withSearch(state, "x").page).toBe(1);
    expect(list.withSort(state, "at").page).toBe(1);
    expect(list.serialize(list.withoutFilter(state, "date"))).toBe("");
  });

  test("a page past the last clamps", () => {
    expect(list.clampPage(parse("page=9"), 12).page).toBe(2);
    expect(list.clampPage(parse("page=9"), 0).page).toBe(1);
  });

  test("Jam cycles newest first, oldest first, then the default order, which is never written", () => {
    let state = parse("");
    const seen = [1, 2, 3].map(() => {
      state = list.withSort(state, "at");
      return list.serialize(state);
    });
    expect(seen).toEqual(["sort=at.desc", "sort=at.asc", ""]);
    expect(ticketQuery(parse("sort=at.asc")).sort).toBe("at.asc");
  });

  test("a malformed or unknown sort reads as the default order", () => {
    for (const q of ["sort=at", "sort=at.up", "sort=status.asc", "sort="])
      expect(parse(q).sort).toBeNull();
  });

  test("Hapus semua keeps the search and the sort and returns Tanggal to today", () => {
    const state = parse("q=a&sort=at.asc&status=in.failed&date=last.7&page=2");
    expect(list.serialize(list.withoutFilters(state))).toBe("q=a&sort=at.asc");
  });
});
