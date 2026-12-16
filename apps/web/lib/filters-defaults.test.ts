import { describe, expect, test } from "bun:test";

import type { Filter, Filters } from "@universe/contracts";

import {
  appliedFilters,
  datePresetOptions,
  dateRangeError,
  isDefaultFilter,
  menuSections,
  pillParts,
  pillText,
  type FilterFieldDef,
} from "./filters";

/* The shared pill builder for fields with a default and for past presets. */

const calendarLabels = {
  months: [],
  days: [],
  prev: "",
  next: "",
  pickMonth: () => "",
  prevYear: "",
  nextYear: "",
  hint: { start: "", end: "", apply: "" },
};
const rangeTooLong = (days: number) => `Maksimal ${days} hari`;

const tanggal: FilterFieldDef = {
  key: "date",
  label: "Tanggal",
  type: "date",
  section: "column",
  operators: [
    { value: "today", label: "Hari ini" },
    { value: "yesterday", label: "Kemarin" },
    { value: "last.7", label: "7 hari terakhir" },
    { value: "last.30", label: "30 hari terakhir" },
    { value: "on", label: "pada" },
    { value: "between", label: "antara" },
  ],
  default: { operator: "today", value: "" },
  allLabel: "Semua",
  months: ["Jan", "Feb", "Mar"],
  date: {
    presets: datePresetOptions(
      ["today", "yesterday", "last.7", "last.30"],
      (v) => v
    ),
    labels: calendarLabels,
    maxRangeDays: 62,
    rangeTooLong,
  },
};
const shift: FilterFieldDef = {
  key: "shift",
  label: "Shift",
  type: "choice",
  section: "column",
  operators: [
    { value: "in", label: "salah satu dari" },
    { value: "all", label: "Semua", noValue: true },
  ],
  options: [
    { value: "1", label: "Shift 1" },
    { value: "now", label: "Shift 2 (sekarang)" },
  ],
  default: { operator: "in", value: "now" },
  allLabel: "Semua",
};
const dept: FilterFieldDef = {
  key: "department",
  label: "Departemen",
  type: "choice",
  section: "column",
  operators: [{ value: "in", label: "salah satu dari" }],
  options: [{ value: "d1", label: "Produksi" }],
};
const fields = [dept, shift, tanggal];

const f = (filter: Filter) => filter;

describe("datePresetOptions", () => {
  test("offers exactly the declared presets, in the declared order", () => {
    expect(
      datePresetOptions(["yesterday", "today"], (v) => v.toUpperCase())
    ).toEqual([
      { value: "yesterday", label: "YESTERDAY" },
      { value: "today", label: "TODAY" },
    ]);
    expect(tanggal.date?.presets.map((p) => p.value)).toEqual([
      "today",
      "yesterday",
      "last.7",
      "last.30",
    ]);
  });
});

describe("dateRangeError", () => {
  const err = (operator: string, value: string) =>
    dateRangeError(tanggal, { operator, value });

  test("a range over the maximum is refused with the reason", () => {
    expect(err("between", "2027-01-01,2027-03-04")).toBe("Maksimal 62 hari");
  });
  test("the maximum itself, a day and a preset are fine", () => {
    expect(err("between", "2027-01-01,2027-03-03")).toBeNull();
    expect(err("on", "2027-01-01")).toBeNull();
    expect(err("last.7", "")).toBeNull();
  });
  test("a field without a maximum refuses nothing", () => {
    expect(
      dateRangeError(
        { ...tanggal, date: { ...tanggal.date!, maxRangeDays: undefined } },
        { operator: "between", value: "2020-01-01,2027-03-04" }
      )
    ).toBeNull();
  });
});

describe("appliedFilters", () => {
  const today: Filter = { type: "date", operator: "today", value: "" };
  const applied: Filters = { date: today };

  test("a field with a default is always listed, in field order", () => {
    const list = appliedFilters(fields, applied);
    expect(list.map((a) => a.field.key)).toEqual(["shift", "date"]);
  });
  test("a default field missing from the filters reads as `all`", () => {
    const list = appliedFilters(fields, applied);
    expect(list[0]?.filter).toEqual({ type: "all" });
  });
  test("a field without a default is listed only while applied", () => {
    const dep = f({ type: "choice", operator: "in", values: ["d1"] });
    expect(
      appliedFilters(fields, { ...applied, department: dep }).map(
        (a) => a.field.key
      )
    ).toEqual(["department", "shift", "date"]);
  });
  test("each entry says whether it sits at its default", () => {
    const list = appliedFilters(fields, {
      date: today,
      shift: f({ type: "choice", operator: "in", values: ["1"] }),
    });
    expect(list.map((a) => a.isDefault)).toEqual([false, true]);
  });
});

describe("isDefaultFilter", () => {
  test("the default value is the default, `all` and others are not", () => {
    expect(
      isDefaultFilter(shift, {
        type: "choice",
        operator: "in",
        values: ["now"],
      })
    ).toBe(true);
    expect(isDefaultFilter(shift, { type: "all" })).toBe(false);
    expect(
      isDefaultFilter(tanggal, { type: "date", operator: "last.7", value: "" })
    ).toBe(false);
    expect(isDefaultFilter(dept, { type: "all" })).toBe(false);
  });
});

describe("pills", () => {
  test("a past preset reads as the whole value, like an expiry preset", () => {
    const p = pillParts(tanggal, {
      type: "date",
      operator: "yesterday",
      value: "",
    });
    expect(p).toMatchObject({
      field: "Tanggal",
      operator: "",
      values: ["Kemarin"],
    });
    expect(
      pillText(tanggal, { type: "date", operator: "last.7", value: "" })
    ).toBe("Tanggal: 7 hari terakhir");
  });
  test("`all` reads as the field's all label", () => {
    expect(pillParts(shift, { type: "all" })).toMatchObject({
      field: "Shift",
      operator: "",
      values: ["Semua"],
    });
    expect(pillText(shift, { type: "all" })).toBe("Shift: Semua");
  });
});

describe("menuSections", () => {
  test("a field with a default is never offered: its pill is always there", () => {
    const keys = menuSections(fields, {}).flatMap((s) =>
      s.fields.map((x) => x.key)
    );
    expect(keys).toEqual(["department"]);
  });
});
