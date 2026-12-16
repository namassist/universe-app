import { describe, expect, test } from "bun:test";

import type { Filter } from "@universe/contracts";

import {
  menuSections,
  pillItems,
  pillText,
  type FilterFieldDef,
} from "./filters";

/* The shared pill builder for a required, single-value field. */

const shift: FilterFieldDef = {
  key: "shift",
  label: "Shift",
  type: "choice",
  section: "column",
  operators: [{ value: "in", label: "salah satu dari" }],
  options: [
    { value: "day", label: "Siang" },
    { value: "night", label: "Malam" },
  ],
  default: { operator: "in", value: "day" },
  required: true,
  single: true,
};
const tanggal: FilterFieldDef = {
  key: "date",
  label: "Tanggal",
  type: "date",
  section: "column",
  operators: [
    { value: "today", label: "Hari ini" },
    { value: "on", label: "pada" },
  ],
  default: { operator: "today", value: "" },
  months: ["Jan"],
  required: true,
  single: true,
};
const fields = [tanggal, shift];

describe("a required field", () => {
  test("is shown at its default when nothing is stated, never as `all`", () => {
    expect(
      pillItems(fields, {}).map((p) => ({
        key: p.key,
        operator: p.operator,
        value: p.value,
        text: p.text,
        resettable: p.resettable,
      }))
    ).toEqual([
      {
        key: "date",
        operator: "today",
        value: "",
        text: "Tanggal: Hari ini",
        resettable: true,
      },
      {
        key: "shift",
        operator: "in",
        value: "day",
        text: "Shift: Siang",
        resettable: true,
      },
    ]);
  });

  test("is never offered by the menu", () => {
    expect(menuSections(fields, {})).toEqual([]);
  });
});

describe("a single-value choice's pill", () => {
  const night: Filter = { type: "choice", operator: "in", values: ["night"] };

  test("names the value without an operator", () => {
    const [item] = pillItems([shift], {
      shift: night,
    });
    expect(item!.parts).toEqual({
      field: "Shift",
      operator: "",
      values: ["Malam"],
      more: 0,
      negative: false,
    });
    expect(pillText(shift, night)).toBe("Shift: Malam");
  });
});
