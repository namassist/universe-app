import { describe, expect, test } from "bun:test";

import { menuSections } from "@/lib/filters";
import { id } from "@/lib/i18n/id";
import { roleFilterFields } from "@/lib/roles-filters";

describe("the role list's filter menu", () => {
  const fields = roleFilterFields(id);

  test("offers the spec's fields in order, all among the columns", () => {
    expect(
      menuSections(fields, {}).map((s) => s.fields.map((f) => f.key))
    ).toEqual([["scope", "inUse"]]);
  });

  test("both are closed choices with any of / none of and no empty operators", () => {
    for (const key of ["scope", "inUse"]) {
      const field = fields.find((f) => f.key === key)!;
      expect(field.type).toBe("choice");
      expect(field.operators.map((o) => o.value)).toEqual(["in", "notin"]);
    }
  });

  test("Lingkup lists every scope, Dipakai lists Ya and Tidak", () => {
    const options = (key: string) =>
      fields.find((f) => f.key === key)!.options!.map((o) => o.value);
    expect(options("scope")).toEqual(["all", "dept", "self"]);
    expect(options("inUse")).toEqual(["yes", "no"]);
    expect(fields.map((f) => f.label)).toEqual(["Lingkup", "Dipakai"]);
  });
});
