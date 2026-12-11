import { describe, expect, test } from "bun:test";

import { MASTER_KINDS } from "@universe/contracts";

import { menuSections } from "@/lib/filters";
import { id } from "@/lib/i18n/id";
import { catalogueFilterFields, departmentOptions } from "@/lib/master-filters";

const keys = (kind: (typeof MASTER_KINDS)[number]) =>
  menuSections(catalogueFilterFields(id, kind), {}).map((s) =>
    s.fields.map((f) => f.key)
  );

describe("catalogue filter menus", () => {
  test("each catalogue offers exactly its fields, columns first", () => {
    expect(keys("perusahaan")).toEqual([["description", "status"]]);
    expect(keys("departemen")).toEqual([["company", "description", "status"]]);
    expect(keys("jabatan")).toEqual([
      ["department", "description", "fleet", "status"],
      ["company"],
    ]);
    expect(keys("jenis-unit")).toEqual([["unitKind", "status"]]);
    for (const kind of ["kelas-unit", "simper", "kode-simper"] as const)
      expect(keys(kind)).toEqual([["description", "status"]]);
    for (const kind of ["merk-unit", "model-unit", "mess"] as const)
      expect(keys(kind)).toEqual([["status"]]);
  });

  test("Deskripsi offers contains / does not contain / equals", () => {
    const f = catalogueFilterFields(id, "perusahaan")[0]!;
    expect(f.operators.map((o) => o.value)).toEqual([
      "contains",
      "notcontains",
      "eq",
    ]);
  });
});

describe("Jabatan's Departemen choices", () => {
  const depts = [
    { id: "1", name: "a", companyId: "A" },
    { id: "2", name: "b", companyId: "B" },
  ];
  const company = (operator: "in" | "notin") => ({
    company: { type: "choice" as const, operator, values: ["A"] },
  });
  test("narrow to the Perusahaan filtered on", () => {
    expect(departmentOptions(depts).map((o) => o.value)).toEqual(["1", "2"]);
    expect(departmentOptions(depts, company("in")).map((o) => o.value)).toEqual(
      ["1"]
    );
    expect(
      departmentOptions(depts, company("notin")).map((o) => o.value)
    ).toEqual(["2"]);
  });
});
