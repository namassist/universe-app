import { describe, expect, test } from "bun:test";

import { MASTER_KINDS } from "@universe/contracts";

import { catalogueListState, catalogueReturnTo } from "./master-url-state";

const parse = (query: string) =>
  catalogueListState("jabatan").parse(new URLSearchParams(query));

describe("a catalogue's list state", () => {
  test("a bare URL is the default view", () => {
    expect(parse("")).toEqual({ q: "", filters: {}, page: 1, pageSize: 10 });
  });

  test("reads search, Status, page and page size", () => {
    expect(parse("q=driver&status=notin.inactive&page=3&pageSize=25")).toEqual({
      q: "driver",
      filters: {
        status: { type: "choice", operator: "notin", values: ["inactive"] },
      },
      page: 3,
      pageSize: 25,
    });
  });

  test("malformed and unknown values read as defaults", () => {
    expect(parse("status=bogus&page=0&pageSize=7&color=red")).toEqual(
      parse("")
    );
  });

  test("the default view serializes to nothing; a view round-trips", () => {
    const list = catalogueListState("mess");
    expect(list.serialize(list.defaults)).toBe("");
    const state = parse("q=a&status=in.active&page=2&pageSize=5");
    expect(list.parse(new URLSearchParams(list.serialize(state)))).toEqual(
      state
    );
  });

  test("a search or filter change returns to page 1", () => {
    const list = catalogueListState("mess");
    const state = parse("page=4");
    expect(list.withSearch(state, "x").page).toBe(1);
    expect(
      list.withFilter(state, "status", {
        type: "choice",
        operator: "in",
        values: ["active"],
      }).page
    ).toBe(1);
  });

  test("clamps a page past the end, and the export drops the paging", () => {
    const list = catalogueListState("mess");
    const state = parse("q=a&status=in.active&page=9");
    expect(list.clampPage(state, 25).page).toBe(3);
    expect(list.toExportQuery(state)).toBe("q=a&status=in.active");
  });

  test("every catalogue has one", () => {
    for (const kind of MASTER_KINDS)
      expect(catalogueListState(kind).defaults.pageSize).toBe(10);
  });
});

describe("per-catalogue filter fields", () => {
  test("each catalogue reads only the fields it declares, and round-trips", () => {
    const list = catalogueListState("jabatan");
    const qs =
      "department=in.d1&description=contains.op&fleet=in.yes&status=in.active&company=notin.c1";
    const state = list.parse(new URLSearchParams(qs));
    expect(Object.keys(state.filters).sort()).toEqual(
      ["company", "department", "description", "fleet", "status"].sort()
    );
    expect(list.parse(new URLSearchParams(list.serialize(state)))).toEqual(
      state
    );
    // Mess declares Status only: the others are ignored.
    const mess = catalogueListState("mess").parse(
      new URLSearchParams("fleet=in.yes&description=eq.x&status=in.active")
    );
    expect(Object.keys(mess.filters)).toEqual(["status"]);
  });
});

describe("a catalogue's safe return", () => {
  test("its own path, with a query, is accepted", () => {
    expect(catalogueReturnTo("jabatan", "/jabatan?q=a&page=2")).toBe(
      "/jabatan?q=a&page=2"
    );
    expect(catalogueReturnTo("kode-simper", "/kode-simper")).toBe(
      "/kode-simper"
    );
  });

  test("another catalogue's path, an absolute URL or nothing fall back to the bare path", () => {
    expect(catalogueReturnTo("jabatan", "/departemen?q=a")).toBe("/jabatan");
    expect(catalogueReturnTo("jabatan", "https://evil.example/jabatan")).toBe(
      "/jabatan"
    );
    expect(catalogueReturnTo("jabatan", "//evil.example/jabatan")).toBe(
      "/jabatan"
    );
    expect(catalogueReturnTo("jabatan", undefined)).toBe("/jabatan");
  });
});
