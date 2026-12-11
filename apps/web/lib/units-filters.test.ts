import { describe, expect, test } from "bun:test";

import { menuSections } from "@/lib/filters";
import { id } from "@/lib/i18n/id";
import { unitFilterFields } from "@/lib/units-filters";

describe("the unit register's filter menu", () => {
  const fields = unitFilterFields(id);

  test("offers the spec's fields, columns first and Lainnya last", () => {
    expect(
      menuSections(fields, {}).map((s) => s.fields.map((f) => f.key))
    ).toEqual([
      [
        "class",
        "type",
        "model",
        "brand",
        "simperCode",
        "department",
        "status",
        "ftw",
      ],
      ["engineBrand", "description"],
    ]);
  });

  test("only Kode SIMPER and Departemen offer the empty operators", () => {
    const ops = (key: string) =>
      fields.find((f) => f.key === key)!.operators.map((o) => o.value);
    expect(ops("department")).toEqual(["in", "notin", "empty", "notempty"]);
    expect(ops("simperCode")).toEqual(["in", "notin", "empty", "notempty"]);
    expect(ops("class")).toEqual(["in", "notin"]);
    expect(ops("engineBrand")).toEqual(["contains", "notcontains", "eq"]);
  });
});
