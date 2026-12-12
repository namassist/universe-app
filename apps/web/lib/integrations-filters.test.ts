import { describe, expect, test } from "bun:test";

import { INTEGRATION_STATUSES } from "@universe/contracts";

import { menuSections } from "@/lib/filters";
import { id } from "@/lib/i18n/id";

import { integrationFilterFields } from "./integrations-filters";

describe("the Integrasi API filter menu", () => {
  test("offers Status alone, as a column field", () => {
    const sections = menuSections(integrationFilterFields(id), {});
    expect(sections.map((s) => s.fields.map((f) => f.key))).toEqual([
      ["status"],
    ]);
  });

  test("Status is any of / none of the five values, as the API declares them", () => {
    const status = integrationFilterFields(id)[0]!;
    expect(status.operators.map((o) => o.value)).toEqual(["in", "notin"]);
    expect(status.options!.map((o) => o.value)).toEqual([
      ...INTEGRATION_STATUSES,
    ]);
    expect(status.options!.map((o) => o.label)).toEqual([
      "Aktif",
      "Segera habis",
      "Terjadwal",
      "Kedaluwarsa",
      "Dicabut",
    ]);
  });
});
