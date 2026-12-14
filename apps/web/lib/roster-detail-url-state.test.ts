import { describe, expect, test } from "bun:test";

import {
  rosterDetailList as list,
  parseRosterDetail,
  rosterDetailHref,
  rosterDetailQuery,
  serializeRosterDetail,
} from "./roster-detail-url-state";

const parse = (query: string) => parseRosterDetail(new URLSearchParams(query));
const ID = "b89b29ca-0501-4ab5-8b21-c15fa54f8164";

describe("Roster Detail's URL state", () => {
  test("the bare grid is the whole month, page 1 of 10", () => {
    const { id, returnTo, state } = parse(`p=${ID}`);
    expect(id).toBe(ID);
    expect(returnTo).toBe("/roster-data");
    expect(state).toEqual({
      q: "",
      filters: {},
      page: 1,
      pageSize: 10,
    });
    expect(serializeRosterDetail({ id, returnTo }, state)).toBe(`p=${ID}`);
    expect(rosterDetailQuery(state)).toEqual({ page: 1, pageSize: 10 });
  });

  test("a link without p opens no document", () => {
    expect(parse("").id).toBe("");
    expect(parse("p=").id).toBe("");
  });

  test("reads search, Tanggal, page and page size beside p", () => {
    const { state } = parse(
      `p=${ID}&q=budi&date=between.2026-12-01,2026-12-10&page=3&pageSize=25`
    );
    expect(state.q).toBe("budi");
    expect(state.filters.date).toEqual({
      type: "date",
      operator: "between",
      value: "2026-12-01,2026-12-10",
    });
    expect([state.page, state.pageSize]).toEqual([3, 25]);
  });

  test("p is written first and kept with every change", () => {
    const { id, returnTo, state } = parse(`p=${ID}`);
    const next = list.withPage(list.withSearch(state, "budi"), 1);
    expect(serializeRosterDetail({ id, returnTo }, next)).toBe(
      `p=${ID}&q=budi`
    );
    expect(
      serializeRosterDetail({ id, returnTo }, list.withPageSize(state, 25))
    ).toBe(`p=${ID}&pageSize=25`);
  });

  test("the sizes are 5, 10 and 25: an old 50 falls back to 10", () => {
    expect(parse(`p=${ID}&pageSize=5`).state.pageSize).toBe(5);
    expect(parse(`p=${ID}&pageSize=50`).state.pageSize).toBe(10);
    expect(parse(`p=${ID}&pageSize=abc&page=0`).state).toMatchObject({
      page: 1,
      pageSize: 10,
    });
  });

  test("the retired from and to parameters read as nothing", () => {
    const { state } = parse(`p=${ID}&from=2026-12-01&to=2026-12-10`);
    expect(state.filters).toEqual({});
    expect(rosterDetailQuery(state)).toEqual({ page: 1, pageSize: 10 });
  });

  test("a malformed or preset Tanggal falls back to the month", () => {
    expect(parse(`p=${ID}&date=today`).state.filters).toEqual({});
    expect(parse(`p=${ID}&date=on.nope`).state.filters).toEqual({});
  });

  test("a change of search, Tanggal or page size returns to page 1", () => {
    const { state } = parse(`p=${ID}&page=4`);
    expect(list.withSearch(state, "x").page).toBe(1);
    expect(
      list.withFilter(state, "date", {
        type: "date",
        operator: "on",
        value: "2026-12-15",
      }).page
    ).toBe(1);
    expect(list.withoutFilter(state, "date").page).toBe(1);
    expect(list.withPageSize(state, 5).page).toBe(1);
  });

  test("a page past the last clamps to it", () => {
    const { state } = parse(`p=${ID}&page=9`);
    expect(list.isPastEnd(state, 16)).toBe(true);
    expect(list.clampPage(state, 16).page).toBe(2);
    expect(list.clampPage(state, 0).page).toBe(1);
  });

  test("the query has the day as a parameter and no from or to", () => {
    const { state } = parse(`p=${ID}&date=on.2026-12-15&q=a`);
    expect(rosterDetailQuery(state)).toEqual({
      q: "a",
      date: "on.2026-12-15",
      page: 1,
      pageSize: 10,
    });
  });
});

describe("Kembali's return address", () => {
  test("a remembered Roster Data list is kept and written beside p", () => {
    const returnTo = "/roster-data?status=all&page=2";
    const parsed = parse(`p=${ID}&returnTo=${encodeURIComponent(returnTo)}`);
    expect(parsed.returnTo).toBe(returnTo);
    expect(serializeRosterDetail(parsed, parsed.state)).toBe(
      `p=${ID}&returnTo=${encodeURIComponent(returnTo)}`
    );
  });

  test("anything else lands on the bare list", () => {
    for (const raw of [
      "https://evil.example/roster-data",
      "//evil.example",
      "/roster-data/detail?p=x",
      "/employees",
      "/roster-data\\evil",
    ]) {
      expect(
        parse(`p=${ID}&returnTo=${encodeURIComponent(raw)}`).returnTo
      ).toBe("/roster-data");
    }
  });

  test("a bare return is not written", () => {
    const parsed = parse(`p=${ID}&returnTo=%2Froster-data`);
    expect(serializeRosterDetail(parsed, parsed.state)).toBe(`p=${ID}`);
  });
});

describe("the link Roster Data opens a document with", () => {
  test("carries the document and, when given, the list as it was", () => {
    expect(rosterDetailHref(ID)).toBe(`/roster-data/detail?p=${ID}`);
    expect(rosterDetailHref(ID, "/roster-data?page=2")).toBe(
      `/roster-data/detail?p=${ID}&returnTo=${encodeURIComponent("/roster-data?page=2")}`
    );
    expect(rosterDetailHref(ID, "/roster-data")).toBe(
      `/roster-data/detail?p=${ID}`
    );
  });
});

describe("Roster Detail's choice filters in the URL", () => {
  test("Jabatan, Kode roster and Dikoreksi round-trip beside p", () => {
    const place = { id: "doc", returnTo: "/roster-data" };
    const url =
      "p=doc&position=notin.a%2Cb&code=in.N&corrected=in.yes&date=on.2026-12-15";
    const { state } = parseRosterDetail(new URLSearchParams(url));
    expect(rosterDetailQuery(state)).toMatchObject({
      position: "notin.a,b",
      code: "in.N",
      corrected: "in.yes",
      date: "on.2026-12-15",
    });
    expect(
      new URLSearchParams(serializeRosterDetail(place, state)).get("code")
    ).toBe("in.N");
  });

  test("a change of filter returns to page 1", () => {
    const { state } = parseRosterDetail(new URLSearchParams("page=3"));
    const next = list.withFilter(state, "code", {
      type: "choice",
      operator: "in",
      values: ["N"],
    });
    expect(next.page).toBe(1);
  });
});
