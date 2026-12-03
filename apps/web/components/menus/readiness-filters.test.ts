import { describe, expect, test } from "bun:test";

import { id as t } from "@/lib/i18n/id";
import {
  filterRows,
  type Filter,
  type FilterField,
  type RowAccess,
} from "@/lib/table-filter";

import {
  attendanceAccess,
  attendanceExportBody,
  attendanceFields,
  attendanceStatusTags,
  ftwAccess,
  ftwExportBody,
  ftwFields,
  withoutShift,
} from "./readiness-filters";

const pick = <Row extends { nik: string }>(
  rows: readonly Row[],
  access: RowAccess<Row>,
  ...filters: Filter[]
) => filterRows(rows, filters, access).map((r) => r.nik);

const fieldOf = (fields: readonly FilterField[], key: string) =>
  fields.find((f) => f.key === key);
const optionsOf = (fields: readonly FilterField[], key: string) => {
  const field = fieldOf(fields, key);
  return field?.type === "multi" ? field.options.map((o) => o.value) : [];
};

const any = (key: string, ...value: string[]) =>
  ({ key, op: "any", value }) as Filter;
const none = (key: string, ...value: string[]) =>
  ({ key, op: "none", value }) as Filter;
const empty = (key: string) => ({ key, op: "empty", value: null }) as Filter;
const search = (value: string, op: "contains" | "ncontains" = "contains") =>
  ({ key: "q", op, value }) as Filter;
const range = (from: string, to: string) =>
  ({ key: "date", op: "range", value: { from, to } }) as Filter;

const TODAY = "2026-12-02";

/* ---------------------------------------------------------- attendance */

describe("attendance", () => {
  const tap = {
    date: TODAY,
    company: "PT A",
    department: "HAULING, LOADING",
    rosterCode: "D",
    firstInAt: `${TODAY} 05:20:00`,
    late: false as boolean | null,
  };
  const rows = [
    { ...tap, nik: "1001", name: "Agus" },
    { ...tap, nik: "1002", name: "Budi", late: true },
    {
      ...tap,
      nik: "1003",
      name: "Citra",
      rosterCode: "N",
      firstInAt: null,
      late: null,
    },
    { ...tap, nik: "1004", name: "Dedi", rosterCode: "CR", late: null },
    {
      ...tap,
      nik: "1005",
      name: null,
      company: null,
      department: null,
      rosterCode: null,
      late: null,
    },
  ];

  test("the status is derived, worst first", () => {
    expect(rows.map(attendanceStatusTags)).toEqual([
      ["on-time"],
      ["late"],
      ["no-tap"],
      ["mismatch"],
      [],
    ]);
  });

  test("each status narrows to its rows, several at once", () => {
    expect(pick(rows, attendanceAccess, any("status", "no-tap"))).toEqual([
      "1003",
    ]);
    expect(
      pick(rows, attendanceAccess, any("status", "late", "mismatch"))
    ).toEqual(["1002", "1004"]);
    expect(pick(rows, attendanceAccess, none("status", "on-time"))).toEqual([
      "1002",
      "1003",
      "1004",
      "1005",
    ]);
  });

  test("the roster narrows on its code, and none-of keeps no roster", () => {
    expect(pick(rows, attendanceAccess, any("roster", "D"))).toEqual([
      "1001",
      "1002",
    ]);
    expect(pick(rows, attendanceAccess, none("roster", "D"))).toEqual([
      "1003",
      "1004",
      "1005",
    ]);
    expect(pick(rows, attendanceAccess, empty("roster"))).toEqual(["1005"]);
  });

  test("department and company read the names, commas and all", () => {
    expect(
      pick(rows, attendanceAccess, any("department", "HAULING, LOADING"))
    ).toEqual(["1001", "1002", "1003", "1004"]);
    expect(pick(rows, attendanceAccess, empty("company"))).toEqual(["1005"]);
  });

  test("the search reads the name and the NIK, each on its own", () => {
    expect(pick(rows, attendanceAccess, search("agu"))).toEqual(["1001"]);
    expect(pick(rows, attendanceAccess, search("1005"))).toEqual(["1005"]);
    expect(pick(rows, attendanceAccess, search("100", "ncontains"))).toEqual(
      []
    );
  });

  test("the date is required, today by default, at most 62 days", () => {
    const fields = attendanceFields(t, {
      today: TODAY,
      departments: [],
      rows,
    });
    const date = fieldOf(fields, "date");
    expect(date).toMatchObject({
      type: "date",
      required: true,
      max: TODAY,
      maxSpanDays: 62,
      default: range(TODAY, TODAY),
    });
  });

  test("departments are the catalogue's and the rows', once each", () => {
    const fields = attendanceFields(t, {
      today: TODAY,
      departments: ["MINING", "HAULING, LOADING"],
      rows,
    });
    expect(optionsOf(fields, "department")).toEqual([
      "HAULING, LOADING",
      "MINING",
    ]);
  });

  test("the company is offered only when there is a choice", () => {
    const one = attendanceFields(t, { today: TODAY, departments: [], rows });
    expect(fieldOf(one, "company")?.hidden).toBe(true);
    const more = [...rows, { ...rows[0]!, nik: "1006", company: "PT B" }];
    const two = attendanceFields(t, {
      today: TODAY,
      departments: [],
      rows: more,
    });
    expect(fieldOf(two, "company")?.hidden).toBe(false);
    expect(optionsOf(two, "company")).toEqual(["PT A", "PT B"]);
  });

  test("the export carries every filter, names in a list", () => {
    expect(
      attendanceExportBody([
        range("2026-11-25", TODAY),
        any("department", "HAULING, LOADING"),
        none("roster", "N"),
        empty("company"),
        any("status", "late", "no-tap"),
        search("agus", "ncontains"),
      ])
    ).toEqual({
      from: "2026-11-25",
      to: TODAY,
      department: ["HAULING, LOADING"],
      rosterNot: ["N"],
      companyEmpty: true,
      status: ["late", "no-tap"],
      qNot: "agus",
    });
  });
});

/* ------------------------------------------------------------- FTW */

describe("fit to work", () => {
  const upload = {
    date: TODAY,
    company: "PT A",
    department: "MINING",
    sentAt: `${TODAY} 04:26:00`,
    rosterShift: null as "day" | "night" | null,
    late: false,
    sleepCategory: "Dapat Bekerja" as string | null,
  };
  const rows = [
    { ...upload, nik: "2001", name: "Agus" },
    {
      ...upload,
      nik: "2002",
      name: "Budi",
      sentAt: `${TODAY} 13:05:00`,
      late: true,
    },
    {
      ...upload,
      nik: "2003",
      name: "Citra",
      company: "PT B",
      department: "HSE",
      sleepCategory: "Tidak Boleh Bekerja",
    },
    {
      ...upload,
      nik: "2004",
      name: "Dedi",
      sentAt: null,
      rosterShift: "night" as const,
      sleepCategory: null,
      department: null,
    },
    /* Fetched for the history strip only: the week before the range. */
    { ...upload, nik: "2005", name: "Eko", date: "2026-11-28" },
  ];
  const day = range(TODAY, TODAY);

  test("the date drops the rows fetched for the strip", () => {
    expect(pick(rows, ftwAccess, day)).toEqual([
      "2001",
      "2002",
      "2003",
      "2004",
    ]);
  });

  test("the status holds the verdict and the late flag", () => {
    expect(pick(rows, ftwAccess, day, any("status", "fit"))).toEqual([
      "2001",
      "2002",
    ]);
    expect(pick(rows, ftwAccess, day, any("status", "late"))).toEqual(["2002"]);
    expect(pick(rows, ftwAccess, day, any("status", "belum"))).toEqual([
      "2004",
    ]);
    expect(pick(rows, ftwAccess, day, none("status", "fit", "tidak"))).toEqual([
      "2004",
    ]);
  });

  test("the verdict reads savera's text whatever its case", () => {
    const lower = [
      { ...rows[0]!, nik: "2006", sleepCategory: "dapat bekerja" },
    ];
    expect(pick(lower, ftwAccess, any("status", "fit"))).toEqual(["2006"]);
    const upper = [
      { ...rows[0]!, nik: "2007", sleepCategory: "TIDAK BOLEH BEKERJA" },
    ];
    expect(pick(upper, ftwAccess, any("status", "tidak"))).toEqual(["2007"]);
  });

  test("the shift is the half of the day, the unfiled by their roster", () => {
    expect(pick(rows, ftwAccess, day, any("shift", "1"))).toEqual([
      "2001",
      "2003",
    ]);
    expect(pick(rows, ftwAccess, day, any("shift", "2"))).toEqual([
      "2002",
      "2004",
    ]);
  });

  test("the departments narrow to the chosen company", () => {
    const all = ftwFields(t, { today: TODAY, rows });
    expect(optionsOf(all, "department")).toEqual(["HSE", "MINING"]);
    const narrowed = ftwFields(t, {
      today: TODAY,
      rows,
      company: any("company", "PT B"),
    });
    expect(optionsOf(narrowed, "department")).toEqual(["HSE"]);
    expect(fieldOf(narrowed, "department")?.dependsOn).toEqual(["company"]);
  });

  test("the date is required, today by default, at most 56 days", () => {
    const fields = ftwFields(t, { today: TODAY, rows });
    expect(fieldOf(fields, "date")).toMatchObject({
      required: true,
      max: TODAY,
      maxSpanDays: 56,
      default: day,
    });
  });

  test("without the shift, for the empty state", () => {
    expect(withoutShift([day, any("shift", "2"), search("agus")])).toEqual([
      day,
      search("agus"),
    ]);
  });

  test("the export carries every filter", () => {
    expect(
      ftwExportBody([
        day,
        any("company", "PT A"),
        empty("department"),
        any("shift", "1"),
        none("status", "late"),
        search("agus"),
      ])
    ).toEqual({
      from: TODAY,
      to: TODAY,
      company: ["PT A"],
      departmentEmpty: true,
      shift: ["1"],
      categoryNot: ["late"],
      q: "agus",
    });
  });
});
