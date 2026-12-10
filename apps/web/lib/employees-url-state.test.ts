import { describe, expect, test } from "bun:test";

import type { DateOperator, Filter } from "@universe/contracts";

import {
  clampPage,
  DEFAULT_STATE,
  isPastEnd,
  parseRegisterState,
  resetView,
  serializeRegisterState,
  toExportQuery,
  toFilters,
  withFilter,
  withoutFilter,
  withoutFilters,
  withPage,
  withPageSize,
  withSearch,
} from "./employees-url-state";

const parse = (query: string) => parseRegisterState(new URLSearchParams(query));

describe("parseRegisterState", () => {
  test("a bare URL is the default view", () => {
    expect(parse("")).toEqual(DEFAULT_STATE);
    expect(DEFAULT_STATE).toEqual({
      q: "",
      filters: {},
      page: 1,
      pageSize: 10,
    });
  });

  test("reads every parameter", () => {
    expect(parse("q=budi&status=in.standby&page=3&pageSize=25")).toEqual({
      q: "budi",
      filters: {
        status: { type: "choice", operator: "in", values: ["standby"] },
      },
      page: 3,
      pageSize: 25,
    });
  });

  test("trims the search", () => {
    expect(parse("q=%20%20budi%20").q).toBe("budi");
    expect(parse("q=%20%20").q).toBe("");
  });

  test("old departmentId and status=<value> links open unfiltered", () => {
    expect(parse("departmentId=d1&status=standby")).toEqual(DEFAULT_STATE);
    expect(toFilters(parse("departmentId=d1&status=standby"))).toEqual({
      page: 1,
      pageSize: 10,
    });
  });

  test("falls back to page 1 for a non-numeric or out-of-range page", () => {
    for (const bad of ["abc", "0", "-2", "1.5", "", "1e3"])
      expect(parse(`page=${bad}`).page).toBe(1);
  });

  test("falls back to 10 for a page size that is not offered", () => {
    for (const bad of ["999", "7", "0", "abc", "-5", ""])
      expect(parse(`pageSize=${bad}`).pageSize).toBe(10);
    expect(parse("pageSize=5").pageSize).toBe(5);
  });

  test("takes the first of a repeated parameter", () => {
    expect(parse("page=2&page=3").page).toBe(2);
  });

  test("reads the plain-object shape the server receives", () => {
    expect(
      parseRegisterState({
        page: "2",
        status: ["in.aktif", "in.standby"],
        q: undefined,
      })
    ).toEqual({
      ...DEFAULT_STATE,
      page: 2,
      filters: {
        status: { type: "choice", operator: "in", values: ["aktif"] },
      },
    });
  });
});

describe("serializeRegisterState", () => {
  test("omits defaults, so the default view is a bare path", () => {
    expect(serializeRegisterState(DEFAULT_STATE)).toBe("");
  });

  test("writes only what differs", () => {
    expect(serializeRegisterState({ ...DEFAULT_STATE, page: 2 })).toBe(
      "page=2"
    );
    expect(
      serializeRegisterState({
        ...DEFAULT_STATE,
        filters: {
          status: { type: "choice", operator: "notin", values: ["aktif"] },
        },
        pageSize: 5,
      })
    ).toBe("status=notin.aktif&pageSize=5");
  });

  test("encodes the search", () => {
    expect(serializeRegisterState({ ...DEFAULT_STATE, q: "a&b c" })).toBe(
      "q=a%26b+c"
    );
  });

  test("round-trips", () => {
    const state = {
      q: "ahmad 100%",
      filters: {
        department: {
          type: "choice" as const,
          operator: "in" as const,
          values: ["d1", "d2", "d3", "d4"],
        },
        status: {
          type: "choice" as const,
          operator: "notin" as const,
          values: ["nonaktif"],
        },
        name: {
          type: "text" as const,
          operator: "contains" as const,
          value: "bu.di & 50%",
        },
        nik: { type: "text" as const, operator: "eq" as const, value: "ZZ1" },
      },
      page: 4,
      pageSize: 25 as const,
    };
    expect(parse(serializeRegisterState(state))).toEqual(state);
    expect(parse(serializeRegisterState(DEFAULT_STATE))).toEqual(DEFAULT_STATE);
  });
});

describe("transitions", () => {
  const onPage3 = { ...DEFAULT_STATE, page: 3 };

  const dept: Filter = { type: "choice", operator: "in", values: ["d1"] };

  test("a search, filter or page-size change goes back to page 1", () => {
    expect(withSearch(onPage3, "budi").page).toBe(1);
    expect(withFilter(onPage3, "department", dept).page).toBe(1);
    expect(withPageSize(onPage3, 25).page).toBe(1);
  });

  test("they set their own field and keep the others", () => {
    const s = { ...onPage3, q: "x" };
    expect(withFilter(s, "department", dept)).toEqual({
      ...s,
      filters: { department: dept },
      page: 1,
    });
    expect(withSearch(s, "  y ").q).toBe("y");
  });

  test("moving to a page keeps the filters", () => {
    expect(withPage({ ...DEFAULT_STATE, q: "x" }, 2)).toEqual({
      ...DEFAULT_STATE,
      q: "x",
      page: 2,
    });
  });

  test("clampPage pulls a page past the last back to the last", () => {
    expect(clampPage({ ...DEFAULT_STATE, page: 9 }, 25)).toEqual({
      ...DEFAULT_STATE,
      page: 3,
    });
  });

  test("clampPage leaves a valid page, and an empty result is page 1", () => {
    const s = { ...DEFAULT_STATE, page: 3 };
    expect(clampPage(s, 25)).toBe(s);
    expect(clampPage(s, 21)).toBe(s);
    expect(clampPage({ ...DEFAULT_STATE, page: 4 }, 0).page).toBe(1);
  });
});

describe("isPastEnd", () => {
  test("is true only for a page beyond the last", () => {
    expect(isPastEnd({ ...DEFAULT_STATE, page: 3 }, 25)).toBe(false);
    expect(isPastEnd({ ...DEFAULT_STATE, page: 4 }, 25)).toBe(true);
    expect(isPastEnd(DEFAULT_STATE, 0)).toBe(false);
    expect(isPastEnd({ ...DEFAULT_STATE, page: 2 }, 0)).toBe(true);
  });
});

describe("toFilters", () => {
  test("omits empty fields and always carries the page", () => {
    expect(toFilters(DEFAULT_STATE)).toEqual({ page: 1, pageSize: 10 });
    expect(
      toFilters(parse("q=x&status=in.aktif,standby&department=notin.d1&page=2"))
    ).toEqual({
      q: "x",
      department: "notin.d1",
      status: "in.aktif,standby",
      page: 2,
      pageSize: 10,
    });
  });
});

describe("toExportQuery", () => {
  test("the default view exports with no parameters", () => {
    expect(toExportQuery(DEFAULT_STATE)).toBe("");
  });

  test("carries the search and filters but never the page", () => {
    const state = parse(
      "q=budi&status=in.aktif&name=contains.x&page=3&pageSize=50"
    );
    const params = new URLSearchParams(toExportQuery(state));
    expect(params.get("q")).toBe("budi");
    expect(params.get("status")).toBe("in.aktif");
    expect(params.get("name")).toBe("contains.x");
    expect(params.has("page")).toBe(false);
    expect(params.has("pageSize")).toBe(false);
  });
});

describe("text filters", () => {
  const name = (operator: "contains" | "notcontains" | "eq", value: string) =>
    ({ type: "text", operator, value }) as const;

  test("are read from their parameters and written back", () => {
    const s = parse("name=contains.budi&nik=eq.123");
    expect(s.filters).toEqual({
      name: name("contains", "budi"),
      nik: name("eq", "123"),
    });
    expect(serializeRegisterState(s)).toBe("name=contains.budi&nik=eq.123");
  });

  test("a bare URL carries none, so nothing is written for them", () => {
    expect(parse("").filters).toEqual({});
    expect(serializeRegisterState({ ...DEFAULT_STATE, filters: {} })).toBe("");
  });

  test("a malformed one is dropped alone", () => {
    expect(parse("name=budi&nik=eq.9").filters).toEqual({
      nik: name("eq", "9"),
    });
    expect(parse("name=starts.x&nik=contains.").filters).toEqual({});
    expect(parse("undeclared=in.x").filters).toEqual({});
  });

  test("reach the query as the API's own parameters", () => {
    expect(
      toFilters({
        ...DEFAULT_STATE,
        filters: { name: name("notcontains", "a") },
      })
    ).toEqual({ name: "notcontains.a", page: 1, pageSize: 10 });
  });

  test("adding, editing and removing go back to page 1", () => {
    const base = { ...DEFAULT_STATE, page: 4 };
    const added = withFilter(base, "name", name("contains", "a"));
    expect(added.page).toBe(1);
    const edited = withFilter({ ...added, page: 3 }, "name", name("eq", "b"));
    expect(edited.page).toBe(1);
    expect(edited.filters).toEqual({ name: name("eq", "b") });
    const removed = withoutFilter({ ...edited, page: 2 }, "name");
    expect(removed.page).toBe(1);
    expect(removed.filters).toEqual({});
  });

  test("Hapus semua keeps the page size and the search, and resets the page", () => {
    const s = {
      ...DEFAULT_STATE,
      q: "x",
      pageSize: 25 as const,
      page: 3,
      filters: { name: name("contains", "a") },
    };
    expect(withoutFilters(s)).toEqual({
      ...DEFAULT_STATE,
      q: "x",
      pageSize: 25,
    });
  });

  test("the empty state's reset clears the search and the filters, keeping the page size", () => {
    const s = {
      ...DEFAULT_STATE,
      q: "x",
      pageSize: 5 as const,
      filters: { nik: name("eq", "1") },
    };
    expect(resetView(s)).toEqual({ ...DEFAULT_STATE, pageSize: 5 });
  });
});

describe("SIMPER expiry date filter", () => {
  const date = (operator: DateOperator, value = "") =>
    ({ type: "date", operator, value }) as const;

  test("a day and a range round-trip", () => {
    for (const raw of ["on.2027-01-15", "between.2027-01-01,2027-03-31"]) {
      const s = parse(`simperExp=${raw}`);
      expect(serializeRegisterState(s)).toBe(
        `simperExp=${encodeURIComponent(raw)}`
      );
      expect(parse(serializeRegisterState(s))).toEqual(s);
    }
    expect(parse("simperExp=on.2027-01-15").filters.simperExp).toEqual(
      date("on", "2027-01-15")
    );
  });

  test("a reversed range is read ordered", () => {
    expect(
      parse("simperExp=between.2027-03-31,2027-01-01").filters.simperExp
    ).toEqual(date("between", "2027-01-01,2027-03-31"));
  });

  test("presets stay presets in the URL, never dates", () => {
    for (const preset of [
      "expired",
      "within.7",
      "within.30",
      "within.60",
      "empty",
    ]) {
      const s = parse(`simperExp=${preset}`);
      expect(s.filters.simperExp).toEqual(date(preset as DateOperator));
      expect(serializeRegisterState(s)).toBe(`simperExp=${preset}`);
      expect(toFilters(s).simperExp).toBe(preset);
    }
  });

  test("a malformed one is dropped", () => {
    for (const bad of [
      "soon",
      "on.2027-02-30",
      "on.",
      "between.2027-01-01",
      "within.9",
      "expired.1",
    ])
      expect(parse(`simperExp=${bad}`).filters).toEqual({});
  });
});

describe("choice filters", () => {
  const pick = (operator: "in" | "notin", values: string[]) =>
    ({ type: "choice", operator, values }) as const;

  test("round-trip, with several values", () => {
    const s = parse("department=in.d1,d2,d3&status=notin.nonaktif");
    expect(s.filters).toEqual({
      department: pick("in", ["d1", "d2", "d3"]),
      status: pick("notin", ["nonaktif"]),
    });
    expect(serializeRegisterState(s)).toBe(
      "department=in.d1%2Cd2%2Cd3&status=notin.nonaktif"
    );
    expect(parse(serializeRegisterState(s))).toEqual(s);
  });

  test("duplicates collapse and blanks go", () => {
    expect(parse("status=in.aktif,,aktif, standby").filters.status).toEqual(
      pick("in", ["aktif", "standby"])
    );
  });

  test("a malformed one is dropped alone", () => {
    for (const bad of [
      "status=aktif",
      "status=in.",
      "status=in.,",
      "status=any.aktif",
      "status=.aktif",
    ])
      expect(parse(`${bad}&department=in.d1`).filters).toEqual({
        department: pick("in", ["d1"]),
      });
  });

  test("empty and notempty are dropped on a field that is never empty", () => {
    expect(parse("status=empty&department=notempty").filters).toEqual({});
  });
});

describe("position and SIMPER category filters", () => {
  test("round-trip through the URL and the query", () => {
    const s = parse("position=in.p1,p2&simperCategory=notin.c1");
    expect(serializeRegisterState(s)).toBe(
      "position=in.p1%2Cp2&simperCategory=notin.c1"
    );
    expect(parse(serializeRegisterState(s))).toEqual(s);
    expect(toFilters(s).position).toBe("in.p1,p2");
  });

  test("a category may be empty or notempty, a position may not", () => {
    expect(parse("simperCategory=empty").filters.simperCategory).toEqual({
      type: "choice",
      operator: "empty",
      values: [],
    });
    expect(parse("simperCategory=notempty").filters.simperCategory).toEqual({
      type: "choice",
      operator: "notempty",
      values: [],
    });
    expect(parse("position=empty").filters).toEqual({});
  });
});

describe("set filters in the URL", () => {
  const roundTrip = (raw: string) => {
    const state = parse(`simperCode=${raw}`);
    return { state, qs: serializeRegisterState(state) };
  };

  test("each operator survives a round trip", () => {
    for (const raw of ["any.a,b", "all.a,b,c", "none.a", "empty"]) {
      const { state, qs } = roundTrip(raw);
      expect(state.filters.simperCode).toBeDefined();
      expect(qs).toBe(`simperCode=${raw.replace(/,/g, "%2C")}`);
      expect(parse(qs)).toEqual(state);
    }
  });

  test("the values keep their meaning", () => {
    expect(parse("simperCode=all.a,b").filters.simperCode).toEqual({
      type: "set",
      operator: "all",
      values: ["a", "b"],
    });
    expect(parse("simperCode=empty").filters.simperCode).toEqual({
      type: "set",
      operator: "empty",
      values: [],
    });
  });

  test("duplicates collapse and malformed values are dropped", () => {
    expect(parse("simperCode=any.a,a,b").filters.simperCode).toMatchObject({
      values: ["a", "b"],
    });
    for (const bad of ["any.", "any", "some.a", "empty.a", ""])
      expect(parse(`simperCode=${bad}`).filters).toEqual({});
  });

  test("reaches the list query under the API's name, back to page 1", () => {
    const s = withFilter(
      { ...DEFAULT_STATE, page: 4 },
      "simperCode",
      parse("simperCode=none.x,y").filters.simperCode!
    );
    expect(s.page).toBe(1);
    expect(toFilters(s).simperCode).toBe("none.x,y");
    expect(
      toFilters(withoutFilter(s, "simperCode")).simperCode
    ).toBeUndefined();
  });
});
