import { describe, expect, test } from "bun:test";

import type { Filter } from "@universe/contracts";

import { registerFilterFields } from "./employees-filters";
import {
  joinValues,
  menuSections,
  pillText,
  type FilterFieldDef,
} from "./filters";
import { id } from "./i18n/id";

const fields = registerFilterFields(id);
const text = (operator: "contains" | "notcontains" | "eq", value: string) =>
  ({ type: "text", operator, value }) satisfies Filter;

describe("menuSections", () => {
  test("lists the columns' fields in column order", () => {
    const [col] = menuSections(fields, {});
    expect(col!.section).toBe("column");
    expect(col!.fields.map((f) => f.key)).toEqual(["name", "nik"]);
  });

  test("a used field leaves the menu", () => {
    const [col] = menuSections(fields, { name: text("contains", "budi") });
    expect(col!.fields.map((f) => f.key)).toEqual(["nik"]);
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
      name: text("eq", "a"),
      nik: text("eq", "b"),
    };
    expect(menuSections(fields, used)).toEqual([]);
  });

  test("a hidden field is never offered", () => {
    const hidden = fields.map((f) => ({ ...f, hidden: f.key === "nik" }));
    expect(menuSections(hidden, {})[0]!.fields.map((f) => f.key)).toEqual([
      "name",
    ]);
  });

  test("the search matches labels, ignoring case", () => {
    const [col] = menuSections(fields, {}, "ni");
    expect(col!.fields.map((f) => f.key)).toEqual(["nik"]);
    expect(menuSections(fields, {}, "zzz")).toEqual([]);
  });
});

describe("pillText (Indonesian)", () => {
  const field = (key: string) => fields.find((f) => f.key === key)!;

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
    expect(fields[0]!.operators).toEqual([
      { value: "contains", label: "berisi" },
      { value: "notcontains", label: "tidak berisi" },
      { value: "eq", label: "sama dengan" },
    ]);
  });
});
