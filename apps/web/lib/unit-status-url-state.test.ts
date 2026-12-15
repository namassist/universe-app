import { describe, expect, test } from "bun:test";

import {
  unitStatusListState,
  unitStatusQuery,
} from "@/lib/unit-status-url-state";

const parse = (query: string) =>
  unitStatusListState.parse(new URLSearchParams(query));
const { serialize } = unitStatusListState;

describe("Status Unit's URL state", () => {
  test("a bare URL is the default view", () => {
    expect(parse("")).toEqual({
      q: "",
      filters: {},
      page: 1,
      pageSize: 10,
      sort: null,
    });
    expect(serialize(parse(""))).toBe("");
  });

  test("reads search, Status, page and page size", () => {
    expect(parse("q=%20dt40%20&status=notin.ready&page=3&pageSize=25")).toEqual(
      {
        q: "dt40",
        filters: {
          status: { type: "choice", operator: "notin", values: ["ready"] },
        },
        page: 3,
        pageSize: 25,
        sort: null,
      }
    );
  });

  test("malformed and unknown parameters read as defaults", () => {
    expect(
      parse(
        "status=breakdown&type=x&role=none&sort=code.asc&page=0&pageSize=50&filter=breakdown"
      )
    ).toEqual(parse(""));
  });

  test("Jenis, Kelas, Peran and the sort round-trip", () => {
    const qs =
      "type=in.t1&class=notin.c1%2Cc2&role=in.support%2Cnone&sort=updated.asc";
    expect(serialize(parse(qs))).toBe(qs);
  });

  test("a click on Update terakhir: newest, oldest, the default order", () => {
    const click = (state: ReturnType<typeof parse>) =>
      unitStatusListState.withSort(state, "updated");
    const first = click(parse("page=3"));
    expect(serialize(first)).toBe("sort=updated.desc");
    expect(serialize(click(first))).toBe("sort=updated.asc");
    expect(serialize(click(click(first)))).toBe("");
  });

  test("a new filter or search keeps the sort, and so does the reset", () => {
    const state = parse("sort=updated.desc&status=in.ready&page=4");
    for (const next of [
      unitStatusListState.withSearch(state, "dt"),
      unitStatusListState.withoutFilters(state),
      unitStatusListState.resetView(state),
    ])
      expect(next).toMatchObject({
        sort: { column: "updated", direction: "desc" },
        page: 1,
      });
  });

  test("a view round-trips, defaults omitted", () => {
    const qs = "q=dt&status=in.breakdown%2Cstandby&page=2&pageSize=5";
    expect(serialize(parse(qs))).toBe(qs);
    expect(serialize(parse("page=1&pageSize=10"))).toBe("");
  });

  test("a new search or filter starts at page 1; the page size stays", () => {
    const state = parse("status=in.ready&page=4&pageSize=25");
    expect(unitStatusListState.withSearch(state, "dt")).toMatchObject({
      page: 1,
      pageSize: 25,
    });
    expect(unitStatusListState.withoutFilter(state, "status")).toMatchObject({
      filters: {},
      page: 1,
    });
  });

  test("a page past the last clamps to the last", () => {
    expect(unitStatusListState.clampPage(parse("page=9"), 23).page).toBe(3);
  });

  test("the API is asked for what the URL says", () => {
    expect(
      unitStatusQuery(
        parse(
          "q=dt&status=in.standby&type=in.t1&class=in.c1&role=in.none&sort=updated.desc&page=2"
        )
      )
    ).toEqual({
      q: "dt",
      status: "in.standby",
      type: "in.t1",
      class: "in.c1",
      role: "in.none",
      sort: "updated.desc",
      page: 2,
      pageSize: 10,
    });
  });
});

describe("the history drawer's unit in the URL", () => {
  const linked = () => parse("unit=DT4027&status=in.ready&page=3&pageSize=25");

  test("is read, and round-trips beside the view", () => {
    expect(parse("unit=%20DT4027%20").unit).toBe("DT4027");
    expect(serialize(parse("unit=DT4027"))).toBe("unit=DT4027");
    expect(serialize(linked())).toBe(
      "status=in.ready&page=3&pageSize=25&unit=DT4027"
    );
  });

  test("is kept by a change of search, filter, sort, page and page size", () => {
    const list = unitStatusListState;
    const state = linked();
    const changed = [
      list.withSearch(state, "dt"),
      list.withFilter(state, "status", {
        type: "choice",
        operator: "in",
        values: ["breakdown"],
      }),
      list.withoutFilter(state, "status"),
      list.withoutFilters(state),
      list.resetView(state),
      list.withSort(state, "updated"),
      list.withPage(state, 2),
      list.withPageSize(state, 5),
      list.clampPage(state, 1),
    ];
    for (const next of changed)
      expect(new URLSearchParams(serialize(next)).get("unit")).toBe("DT4027");
  });

  test("opening and closing it leaves the view as it was", () => {
    const state = linked();
    const closed = unitStatusListState.withUnit(state, undefined);
    expect(serialize(closed)).toBe("status=in.ready&page=3&pageSize=25");
    expect(serialize(unitStatusListState.withUnit(closed, "DT4027"))).toBe(
      serialize(state)
    );
  });

  test("a value that can name no unit is dropped", () => {
    // Dot segments are rewritten away in a path, and `list` is another route.
    for (const bad of ["", "%20%20", ".", "..", "list"]) {
      expect(parse(`unit=${bad}`).unit).toBeUndefined();
      expect(serialize(parse(`unit=${bad}&q=dt`))).toBe("q=dt");
    }
  });

  test("is no part of what the list is asked for", () => {
    expect(unitStatusQuery(parse("unit=DT4027"))).toEqual(
      unitStatusQuery(parse(""))
    );
  });
});
