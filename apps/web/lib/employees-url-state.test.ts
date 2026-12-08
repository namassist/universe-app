import { describe, expect, test } from "bun:test";

import {
  clampPage,
  DEFAULT_STATE,
  isPastEnd,
  parseRegisterState,
  serializeRegisterState,
  toFilters,
  withDepartment,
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
