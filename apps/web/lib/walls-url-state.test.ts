import { describe, expect, test } from "bun:test";

import { PAGE_SIZES, type Filter } from "@universe/contracts";

import { WALL_LIST_PATH, wallListStateOf, wallsQuery } from "./walls-url-state";

// Display Fleet offers every field; Display Attendance a part of them.
const list = wallListStateOf("fleet");
const att = wallListStateOf("att");
const parse = (query: string) => list.parse(new URLSearchParams(query));
const parseAtt = (query: string) => att.parse(new URLSearchParams(query));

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
      parse("status=bogus&page=0&pageSize=50&color=red&layout=bogus&sound=in.")
    ).toEqual(parse(""));
    expect(parse("status=in.&page=abc").filters).toEqual({});
  });

  test("reads Koneksi, Suara, Subjek, Layout and Tampilan kartu on Display Fleet", () => {
    const state = parse(
      "connection=in.online&sound=notin.yes&subject=in.unit&layout=in.monitor-2,monitor-4&cardLayout=in.identity"
    );
    expect(state.filters).toEqual({
      connection: { type: "choice", operator: "in", values: ["online"] },
      sound: { type: "choice", operator: "notin", values: ["yes"] },
      subject: { type: "choice", operator: "in", values: ["unit"] },
      layout: {
        type: "choice",
        operator: "in",
        values: ["monitor-2", "monitor-4"],
      },
      cardLayout: { type: "choice", operator: "in", values: ["identity"] },
    });
    // And writes them back in the spec's order, which is the menu's.
    expect(list.serialize(state)).toBe(
      "connection=in.online&subject=in.unit&layout=in.monitor-2%2Cmonitor-4&sound=notin.yes&cardLayout=in.identity"
    );
  });

  test("Display Attendance reads Status, Koneksi and Suara, and drops the fleet-only fields", () => {
    const state = parseAtt(
      "status=in.active&connection=in.offline&sound=in.yes&subject=in.unit&layout=in.monitor-2&cardLayout=in.identity"
    );
    expect(Object.keys(state.filters)).toEqual([
      "status",
      "connection",
      "sound",
    ]);
    expect(att.serialize(state)).toBe(
      "status=in.active&connection=in.offline&sound=in.yes"
    );
    expect(parseAtt("layout=in.monitor-2")).toEqual(parseAtt(""));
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

  test("the query sent drops a fleet-only filter on Display Attendance", () => {
    const fleetState = parse("layout=in.monitor-2&sound=in.yes");
    expect(wallsQuery("fleet", fleetState)).toMatchObject({
      layout: "in.monitor-2",
      sound: "in.yes",
    });
    const sent = wallsQuery("att", fleetState);
    expect(sent).toEqual({
      kind: "att",
      sound: "in.yes",
      page: 1,
      pageSize: 10,
    });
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
