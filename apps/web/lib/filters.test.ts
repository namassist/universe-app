import { describe, expect, test } from "bun:test";

import type { DateOperator, Filter } from "@universe/contracts";

import { registerFilterFields } from "./employees-filters";
import {
  joinValues,
  menuSections,
  operatorsFor,
  pillParts,
  pillText,
  type FilterFieldDef,
} from "./filters";
import { en as enDict } from "./i18n/en";
import { id } from "./i18n/id";

const departments = [
  { value: "d1", label: "Produksi" },
  { value: "d2", label: "Hauling" },
  { value: "d3", label: "Workshop" },
  { value: "d4", label: "Plant" },
  { value: "d5", label: "Safety" },
];
const positions = [
  { value: "p1", label: "Operator" },
  { value: "p2", label: "Mekanik" },
];
const simperCategories = [
  { value: "c1", label: "F" },
  { value: "c2", label: "P" },
];
const fields = registerFilterFields(id, undefined, {
  scoped: false,
  departments,
  positions,
  simperCategories,
});
const text = (operator: "contains" | "notcontains" | "eq", value: string) =>
  ({ type: "text", operator, value }) satisfies Filter;
const choice = (operator: "in" | "notin", values: string[]) =>
  ({ type: "choice", operator, values }) satisfies Filter;

describe("menuSections", () => {
  test("lists the columns' fields in column order", () => {
    const [col] = menuSections(fields, {});
    expect(col!.section).toBe("column");
    expect(col!.fields.map((f) => f.key)).toEqual([
      "department",
      "position",
      "simperCategory",
      "simperCode",
      "simperExp",
      "status",
    ]);
  });

  test("the identity columns (Nama, NIK) are left to the search box", () => {
    const keys = menuSections(fields, {})[0]!.fields.map((f) => f.key);
    expect(keys).not.toContain("name");
    expect(keys).not.toContain("nik");
  });

  test("Jabatan sits after Departemen and Kategori SIMPER under SIMPER", () => {
    const [col] = menuSections(fields, {});
    expect(col!.fields.map((f) => f.label)).toEqual([
      "Departemen",
      "Jabatan",
      "Kategori SIMPER",
      "Kode SIMPER",
      "Masa berlaku SIMPER",
      "Status",
    ]);
  });

  test("a department-scoped caller is not offered Departemen", () => {
    const scoped = registerFilterFields(id, undefined, {
      scoped: true,
      departments,
      positions,
      simperCategories,
    });
    const [col] = menuSections(scoped, {});
    expect(col!.fields.map((f) => f.key)).toEqual([
      "position",
      "simperCategory",
      "simperCode",
      "simperExp",
      "status",
    ]);
  });

  test("a field whose options could not be loaded is not offered", () => {
    // A caller without master view rights gets 403 for the catalogues: the
    // editor would open on an empty list and a disabled Terapkan.
    const noMaster = registerFilterFields(id, undefined, {
      scoped: false,
      departments: [],
      positions: [],
      simperCategories: [],
      unavailable: ["department", "position", "simperCategory", "simperCode"],
    });
    const [col] = menuSections(noMaster, {});
    expect(col!.fields.map((f) => f.key)).toEqual(["simperExp", "status"]);
  });

  test("a used field leaves the menu", () => {
    const [col] = menuSections(fields, { department: choice("in", ["d1"]) });
    expect(col!.fields.map((f) => f.key)).toEqual([
      "position",
      "simperCategory",
      "simperCode",
      "simperExp",
      "status",
    ]);
  });

  test("Lainnya is hidden while it holds nothing", () => {
    expect(menuSections(fields, {}).map((s) => s.section)).toEqual(["column"]);
  });

  test("Lainnya shows after the columns once a field sits in it", () => {
    const extra: FilterFieldDef = {
      ...fields[0]!,
      key: "mess",
      label: "Mess",
      section: "other",
    };
    expect(menuSections([extra, ...fields], {}).map((s) => s.section)).toEqual([
      "column",
      "other",
    ]);
  });

  test("a section whose fields are all used disappears", () => {
    const used = {
      simperCode: { type: "set", operator: "empty", values: [] } as Filter,
      simperExp: { type: "date", operator: "expired", value: "" } as Filter,
      department: choice("in", ["d1"]),
      position: choice("in", ["p1"]),
      simperCategory: choice("in", ["c1"]),
      status: choice("in", ["aktif"]),
    };
    expect(menuSections(fields, used)).toEqual([]);
  });

  test("a hidden field is never offered", () => {
    const hidden = fields.map((f) => ({ ...f, hidden: f.key === "status" }));
    expect(menuSections(hidden, {})[0]!.fields.map((f) => f.key)).toEqual([
      "department",
      "position",
      "simperCategory",
      "simperCode",
      "simperExp",
    ]);
  });

  test("the search matches labels, ignoring case", () => {
    const [col] = menuSections(fields, {}, "KODE");
    expect(col!.fields.map((f) => f.key)).toEqual(["simperCode"]);
    expect(menuSections(fields, {}, "zzz")).toEqual([]);
  });
});

describe("pillText (Indonesian)", () => {
  // The register offers no text field (the search covers Nama and NIK), but
  // other lists will: the text type is covered with a field built here.
  const textField = (key: string, label: string): FilterFieldDef => ({
    key,
    label,
    type: "text",
    section: "column",
    operators: operatorsFor("text", (op) =>
      op === "contains"
        ? id.fltOpContains
        : op === "notcontains"
          ? id.fltOpNotContains
          : id.fltOpEq
    ),
  });
  const field = (key: string) =>
    key === "name"
      ? textField("name", "Nama")
      : key === "nik"
        ? textField("nik", "NIK")
        : fields.find((f) => f.key === key)!;

  test("reads as a sentence", () => {
    expect(pillText(field("name"), text("contains", "budi"))).toBe(
      "Nama berisi budi"
    );
    expect(pillText(field("name"), text("notcontains", "budi"))).toBe(
      "Nama tidak berisi budi"
    );
    expect(pillText(field("nik"), text("eq", "12345"))).toBe(
      "NIK sama dengan 12345"
    );
  });

  test("a choice shows its option labels", () => {
    expect(pillText(field("status"), choice("in", ["aktif", "standby"]))).toBe(
      "Status salah satu dari Aktif, Standby"
    );
    expect(pillText(field("status"), choice("notin", ["nonaktif"]))).toBe(
      "Status bukan salah satu dari Nonaktif"
    );
  });

  test("several values show the first three, then +N", () => {
    expect(
      pillText(
        field("department"),
        choice("in", ["d1", "d2", "d3", "d4", "d5"])
      )
    ).toBe("Departemen salah satu dari Produksi, Hauling, Workshop +2");
  });

  test("an id the options no longer hold reads as itself", () => {
    expect(pillText(field("department"), choice("in", ["gone"]))).toBe(
      "Departemen salah satu dari gone"
    );
  });
});

describe("joinValues", () => {
  test("shows up to three, then +N", () => {
    expect(joinValues(["a", "b"])).toBe("a, b");
    expect(joinValues(["a", "b", "c"])).toBe("a, b, c");
    expect(joinValues(["a", "b", "c", "d", "e"])).toBe("a, b, c +2");
  });
});

describe("operators", () => {
  test("a text field offers contains, notcontains and eq, in Indonesian", () => {
    const label = (op: string) =>
      op === "contains"
        ? id.fltOpContains
        : op === "notcontains"
          ? id.fltOpNotContains
          : id.fltOpEq;
    expect(operatorsFor("text", label)).toEqual([
      { value: "contains", label: "berisi" },
      { value: "notcontains", label: "tidak berisi" },
      { value: "eq", label: "sama dengan" },
    ]);
  });

  test("a choice field offers in and notin only (it is not nullable)", () => {
    const status = fields.find((f) => f.key === "status")!;
    expect(status.operators.map((o) => o.value)).toEqual(["in", "notin"]);
    const position = fields.find((f) => f.key === "position")!;
    expect(position.operators.map((o) => o.value)).toEqual(["in", "notin"]);
  });

  test("Kategori SIMPER is nullable, so it adds empty and notempty", () => {
    const cat = fields.find((f) => f.key === "simperCategory")!;
    expect(cat.operators).toEqual([
      { value: "in", label: "salah satu dari" },
      { value: "notin", label: "bukan salah satu dari" },
      { value: "empty", label: "kosong", noValue: true },
      { value: "notempty", label: "tidak kosong", noValue: true },
    ]);
    expect(
      pillText(cat, { type: "choice", operator: "empty", values: [] })
    ).toBe("Kategori SIMPER kosong");
  });
});

describe("pillText for SIMPER expiry", () => {
  const field = fields.find((f) => f.key === "simperExp")!;
  const date = (operator: DateOperator, value = "") =>
    ({ type: "date", operator, value }) as Filter;

  test("a preset reads after a colon", () => {
    expect(pillText(field, date("expired"))).toBe(
      "Masa berlaku SIMPER: Sudah kedaluwarsa"
    );
    expect(pillText(field, date("within.7"))).toBe(
      "Masa berlaku SIMPER: Habis dalam 7 hari"
    );
    expect(pillText(field, date("empty"))).toBe("Masa berlaku SIMPER: Kosong");
  });

  test("a day and a range read in Indonesian", () => {
    expect(pillText(field, date("on", "2027-01-15"))).toBe(
      "Masa berlaku SIMPER pada 15 Jan 2027"
    );
    expect(pillText(field, date("between", "2027-01-01,2027-03-31"))).toBe(
      "Masa berlaku SIMPER di antara 1 Jan – 31 Mar 2027"
    );
  });

  test("a range across years names both years", () => {
    expect(pillText(field, date("between", "2026-12-20,2027-01-10"))).toBe(
      "Masa berlaku SIMPER di antara 20 Des 2026 – 10 Jan 2027"
    );
  });

  test("it carries its presets and no maximum date", () => {
    expect(field.date!.presets.map((p) => p.value)).toEqual([
      "expired",
      "within.7",
      "within.30",
      "within.60",
      "empty",
    ]);
    expect(field.date!.max).toBeUndefined();
  });
});

describe("set field (Kode SIMPER)", () => {
  const options = [
    { value: "c1", label: "EXC 2600" },
    { value: "c2", label: "OHT 777" },
    { value: "c3", label: "DT 100" },
    { value: "c4", label: "GR 140" },
  ];
  const code = registerFilterFields(id, undefined, {
    scoped: false,
    departments,
    positions,
    simperCategories,
    simperCodes: options,
  }).find((f) => f.key === "simperCode")!;
  const set = (operator: "any" | "all" | "none" | "empty", values: string[]) =>
    ({ type: "set", operator, values }) satisfies Filter;

  test("has the four operators, tanpa kode taking no value", () => {
    expect(code.operators.map((o) => [o.value, o.label])).toEqual([
      ["any", "punya salah satu dari"],
      ["all", "punya semua dari"],
      ["none", "tidak punya"],
      ["empty", "tanpa kode"],
    ]);
    expect(code.operators.find((o) => o.value === "empty")!.noValue).toBe(true);
    expect(code.label).toBe("Kode SIMPER");
    expect(code.options).toEqual(options);
  });

  test("pills read code names for each operator", () => {
    expect(pillText(code, set("any", ["c1", "c2"]))).toBe(
      "Kode SIMPER punya salah satu dari EXC 2600, OHT 777"
    );
    expect(pillText(code, set("all", ["c1", "c2"]))).toBe(
      "Kode SIMPER punya semua dari EXC 2600, OHT 777"
    );
    expect(pillText(code, set("none", ["c3"]))).toBe(
      "Kode SIMPER tidak punya DT 100"
    );
    expect(pillText(code, set("empty", []))).toBe("Kode SIMPER tanpa kode");
  });

  test("a long pill shows three names and +N", () => {
    expect(pillText(code, set("any", ["c1", "c2", "c3", "c4"]))).toBe(
      "Kode SIMPER punya salah satu dari EXC 2600, OHT 777, DT 100 +1"
    );
  });

  test("an id the catalogue lacks still reads", () => {
    expect(pillText(code, set("any", ["gone"]))).toBe(
      "Kode SIMPER punya salah satu dari gone"
    );
  });

  test("English operators, and the date field keeps its own empty", () => {
    const en = registerFilterFields(enDict);
    expect(
      en.find((f) => f.key === "simperCode")!.operators.map((o) => o.label)
    ).toEqual(["has any of", "has all of", "has none of", "no code"]);
    expect(en.find((f) => f.key === "simperExp")!.operators.at(-1)!.label).toBe(
      "Empty"
    );
  });
});

describe("pillText with every value", () => {
  test("the tooltip sentence lists all of them", () => {
    const department = fields.find((f) => f.key === "department")!;
    expect(
      pillText(
        department,
        choice("in", ["d1", "d2", "d3", "d4", "d5"]),
        Infinity
      )
    ).toBe(
      "Departemen salah satu dari Produksi, Hauling, Workshop, Plant, Safety"
    );
  });
});

describe("pillParts", () => {
  const field = (key: string) => fields.find((f) => f.key === key)!;

  test("splits a choice into field, operator and its first two values", () => {
    expect(
      pillParts(field("department"), choice("in", ["d1", "d2", "d3", "d4"]))
    ).toEqual({
      field: "Departemen",
      operator: "salah satu dari",
      values: ["Produksi", "Hauling"],
      more: 2,
      negative: false,
    });
  });

  test("a short list shows every value and no remainder", () => {
    const parts = pillParts(field("department"), choice("in", ["d1"]));
    expect(parts.values).toEqual(["Produksi"]);
    expect(parts.more).toBe(0);
  });

  test("a negative operator is marked, because it reads as the opposite", () => {
    expect(pillParts(field("status"), choice("notin", ["nonaktif"]))).toEqual({
      field: "Status",
      operator: "bukan salah satu dari",
      values: ["Nonaktif"],
      more: 0,
      negative: true,
    });
    expect(
      pillParts(field("simperCode"), {
        type: "set",
        operator: "none",
        values: [],
      } as Filter).negative
    ).toBe(true);
    expect(pillParts(field("department"), choice("in", ["d1"])).negative).toBe(
      false
    );
  });

  test("a value-less operator carries no values", () => {
    const parts = pillParts(field("simperCategory"), {
      type: "choice",
      operator: "empty",
      values: [],
    } as Filter);
    expect(parts).toMatchObject({ operator: "kosong", values: [], more: 0 });
  });

  test("a date preset reads as the field and its preset", () => {
    const parts = pillParts(field("simperExp"), {
      type: "date",
      operator: "expired",
      value: "",
    } as Filter);
    expect(parts).toMatchObject({
      field: "Masa berlaku SIMPER",
      operator: "",
      values: ["Sudah kedaluwarsa"],
      more: 0,
    });
  });

  test("a day or a range is one value", () => {
    const parts = pillParts(field("simperExp"), {
      type: "date",
      operator: "on",
      value: "2027-01-15",
    } as Filter);
    expect(parts.operator).toBe("pada");
    expect(parts.values).toHaveLength(1);
  });
});
