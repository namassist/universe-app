import { describe, expect, test } from "bun:test";

import {
  attendanceExportMatches,
  attendanceStatusTags,
  ftwCategoryKey,
  ftwExportMatches,
  ftwHalfOf,
  listMatches,
  searchMatches,
  type AttendanceExportFilter,
  type FtwExportFilter,
} from "./readiness-export-filter";

describe("listMatches", () => {
  test("any of keeps the rows holding one of the values", () => {
    expect(listMatches("Mining", { any: ["Mining", "HSE"] })).toBe(true);
    expect(listMatches("Plant", { any: ["Mining", "HSE"] })).toBe(false);
    expect(listMatches(null, { any: ["Mining"] })).toBe(false);
  });

  test("none of drops the values and keeps the rows with none", () => {
    expect(listMatches("Mining", { not: ["Mining"] })).toBe(false);
    expect(listMatches("Plant", { not: ["Mining"] })).toBe(true);
    expect(listMatches(null, { not: ["Mining"] })).toBe(true);
  });

  test("empty and filled ask whether there is a value at all", () => {
    expect(listMatches(null, { empty: true })).toBe(true);
    expect(listMatches("", { empty: true })).toBe(true);
    expect(listMatches("Mining", { empty: true })).toBe(false);
    expect(listMatches("Mining", { empty: false })).toBe(true);
    expect(listMatches(null, { empty: false })).toBe(false);
  });

  test("a name holding a comma is one value, not two", () => {
    const name = "HAULING, LOADING";
    expect(listMatches(name, { any: [name] })).toBe(true);
    expect(listMatches("HAULING", { any: [name] })).toBe(false);
  });

  test("blanks mean absent", () => {
    expect(listMatches("Plant", { any: [""], not: [""], empty: "" })).toBe(
      true
    );
    expect(listMatches("Plant", {})).toBe(true);
  });

  test("a row with several values matches on any of them", () => {
    expect(listMatches(["late", "mismatch"], { any: ["mismatch"] })).toBe(true);
    expect(listMatches(["late", "mismatch"], { not: ["late"] })).toBe(false);
    expect(listMatches([], { empty: true })).toBe(true);
  });
});

describe("searchMatches", () => {
  const texts = ["Agus Salim", "12345"];

  test("contains matches one column, case aside", () => {
    expect(searchMatches(texts, "agus")).toBe(true);
    expect(searchMatches(texts, "234")).toBe(true);
    expect(searchMatches(texts, "budi")).toBe(false);
  });

  test("does not contain keeps the rows where no column holds it", () => {
    expect(searchMatches(texts, undefined, "agus")).toBe(false);
    expect(searchMatches(texts, undefined, "budi")).toBe(true);
  });

  test("a needle never spans two columns", () => {
    expect(searchMatches(texts, "salim 12")).toBe(false);
  });

  test("an empty column is skipped, not matched", () => {
    expect(searchMatches([null, "12345"], undefined, "agus")).toBe(true);
    expect(searchMatches([null, "12345"], "12")).toBe(true);
  });

  test("blank needles mean absent", () => {
    expect(searchMatches(texts, "  ", "")).toBe(true);
  });
});

describe("attendanceStatusTags", () => {
  const base = {
    firstInAt: "2026-12-01 05:30:00",
    late: false,
    rosterCode: "D",
  };

  test("a tap on time is on-time", () => {
    expect(attendanceStatusTags(base)).toEqual(["on-time"]);
  });

  test("a late tap is late", () => {
    expect(attendanceStatusTags({ ...base, late: true })).toEqual(["late"]);
  });

  test("no tap is no-tap", () => {
    expect(
      attendanceStatusTags({ ...base, firstInAt: null, late: null })
    ).toEqual(["no-tap"]);
  });

  test("a tap on a day the roster does not schedule is a mismatch", () => {
    expect(
      attendanceStatusTags({ ...base, rosterCode: "CR", late: null })
    ).toEqual(["mismatch"]);
  });

  test("a tap with no roster at all is none of them", () => {
    expect(
      attendanceStatusTags({ ...base, rosterCode: null, late: null })
    ).toEqual([]);
  });
});

describe("ftwCategoryKey and ftwHalfOf", () => {
  test("reads savera's category text", () => {
    expect(ftwCategoryKey(null)).toBe("belum");
    expect(ftwCategoryKey("Dapat Bekerja")).toBe("fit");
    expect(ftwCategoryKey("Tidak Boleh Bekerja")).toBe("tidak");
    expect(ftwCategoryKey("Butuh Istirahat")).toBe("istirahat");
  });

  test("places an upload by when it was sent, else by the roster", () => {
    expect(
      ftwHalfOf({ sentAt: "2026-12-01 04:26:00", rosterShift: null })
    ).toBe("1");
    expect(
      ftwHalfOf({ sentAt: "2026-12-01 12:00:00", rosterShift: null })
    ).toBe("2");
    expect(ftwHalfOf({ sentAt: null, rosterShift: "night" })).toBe("2");
    expect(ftwHalfOf({ sentAt: null, rosterShift: null })).toBe("");
  });
});

describe("attendanceExportMatches", () => {
  const row = {
    nik: "12345",
    name: "Agus",
    company: "PT A",
    department: "HAULING, LOADING",
    rosterCode: "D",
    firstInAt: "2026-12-01 05:40:00",
    late: true,
  };
  const match = (filter: AttendanceExportFilter) =>
    attendanceExportMatches(row, filter);

  test("no filter keeps the row", () => {
    expect(match({})).toBe(true);
  });

  test("every field narrows on its own column", () => {
    expect(match({ company: ["PT A"] })).toBe(true);
    expect(match({ companyNot: ["PT A"] })).toBe(false);
    expect(match({ companyEmpty: true })).toBe(false);
    expect(match({ department: ["HAULING, LOADING"] })).toBe(true);
    expect(match({ departmentNot: ["HAULING, LOADING"] })).toBe(false);
    expect(match({ roster: ["N"] })).toBe(false);
    expect(match({ rosterNot: ["N"] })).toBe(true);
    expect(match({ rosterEmpty: false })).toBe(true);
    expect(match({ status: ["late"] })).toBe(true);
    expect(match({ statusNot: ["late"] })).toBe(false);
    expect(match({ q: "agu" })).toBe(true);
    expect(match({ qNot: "123" })).toBe(false);
  });

  test("filters are ANDed", () => {
    expect(match({ company: ["PT A"], status: ["on-time"] })).toBe(false);
  });

  test("a row with no name is searched by its NIK", () => {
    expect(attendanceExportMatches({ ...row, name: null }, { q: "123" })).toBe(
      true
    );
  });
});

describe("ftwExportMatches", () => {
  const row = {
    nik: "12345",
    name: "Agus",
    company: "PT A",
    department: null,
    sentAt: "2026-12-01 13:10:00",
    rosterShift: null,
    late: true,
    sleepCategory: "Dapat Bekerja",
  };
  const match = (filter: FtwExportFilter) => ftwExportMatches(row, filter);

  test("no filter keeps the row", () => {
    expect(match({})).toBe(true);
  });

  test("every field narrows on its own column", () => {
    expect(match({ company: ["PT A"] })).toBe(true);
    expect(match({ departmentEmpty: true })).toBe(true);
    expect(match({ departmentNot: ["Mining"] })).toBe(true);
    expect(match({ department: ["Mining"] })).toBe(false);
    expect(match({ shift: ["2"] })).toBe(true);
    expect(match({ shiftNot: ["2"] })).toBe(false);
    expect(match({ q: "agus" })).toBe(true);
    expect(match({ qNot: "agus" })).toBe(false);
  });

  test("the category holds the sleep verdict and the late flag", () => {
    expect(match({ category: ["fit"] })).toBe(true);
    expect(match({ category: ["late"] })).toBe(true);
    expect(match({ category: ["belum"] })).toBe(false);
    expect(match({ categoryNot: ["late"] })).toBe(false);
    expect(
      ftwExportMatches({ ...row, late: false }, { categoryNot: ["late"] })
    ).toBe(true);
  });
});
