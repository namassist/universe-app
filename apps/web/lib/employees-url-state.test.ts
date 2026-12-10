import { describe, expect, test } from "bun:test";

import type { DateOperator } from "@universe/contracts";

import {
  clampPage,
  DEFAULT_STATE,
  isPastEnd,
  parseRegisterState,
  resetView,
  serializeRegisterState,
  toExportQuery,
  toFilters,
  withDepartment,
  withFilter,
  withoutFilter,
  withoutFilters,
  withPage,
  withPageSize,
  withSearch,
  withStatus,
} from "./employees-url-state";

const parse = (query: string) => parseRegisterState(new URLSearchParams(query));

describe("parseRegisterState", () => {
  test("a bare URL is the default view", () => {
    expect(parse("")).toEqual(DEFAULT_STATE);
    expect(DEFAULT_STATE).toEqual({
      q: "",
      departmentId: "",
      status: "",
      filters: {},
      page: 1,
      pageSize: 10,
    });
  });

  test("reads every parameter", () => {
    expect(
      parse("q=budi&departmentId=d1&status=standby&page=3&pageSize=25")
    ).toEqual({
      q: "budi",
      departmentId: "d1",
      status: "standby",
      filters: {},
      page: 3,
      pageSize: 25,
    });
  });

  test("trims the search", () => {
    expect(parse("q=%20%20budi%20").q).toBe("budi");
    expect(parse("q=%20%20").q).toBe("");
  });

  test("drops an unknown status", () => {
    expect(parse("status=cuti").status).toBe("");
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
        status: ["aktif", "standby"],
        q: undefined,
      })
    ).toEqual({ ...DEFAULT_STATE, page: 2, status: "aktif" });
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
        status: "aktif",
        pageSize: 5,
      })
    ).toBe("status=aktif&pageSize=5");
  });

  test("encodes the search", () => {
    expect(serializeRegisterState({ ...DEFAULT_STATE, q: "a&b c" })).toBe(
      "q=a%26b+c"
    );
  });

  test("round-trips", () => {
    const state = {
      q: "ahmad 100%",
      departmentId: "dept-1",
      status: "nonaktif" as const,
      filters: {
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

  test("a search, department, status or page-size change goes back to page 1", () => {
    expect(withSearch(onPage3, "budi").page).toBe(1);
    expect(withDepartment(onPage3, "d1").page).toBe(1);
    expect(withStatus(onPage3, "aktif").page).toBe(1);
    expect(withPageSize(onPage3, 25).page).toBe(1);
  });

  test("they set their own field and keep the others", () => {
    const s = { ...onPage3, q: "x", status: "aktif" as const };
    expect(withDepartment(s, "d1")).toEqual({
      ...s,
      departmentId: "d1",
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
      toFilters({ ...DEFAULT_STATE, q: "x", status: "aktif", page: 2 })
    ).toEqual({ q: "x", status: "aktif", page: 2, pageSize: 10 });
  });
});

describe("toExportQuery", () => {
  test("the default view exports with no parameters", () => {
    expect(toExportQuery(DEFAULT_STATE)).toBe("");
  });

  test("carries the search and filters but never the page", () => {
    const state = parse(
      "q=budi&status=aktif&name=contains.x&page=3&pageSize=50"
    );
    const params = new URLSearchParams(toExportQuery(state));
    expect(params.get("q")).toBe("budi");
    expect(params.get("status")).toBe("aktif");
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
    expect(parse("department=in.x").filters).toEqual({});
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
      departmentId: "d",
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
