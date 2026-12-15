import { describe, expect, test } from "bun:test";

import { FLEET_STATUSES } from "@universe/contracts";

import { menuSections, pillItems } from "@/lib/filters";
import { id } from "@/lib/i18n/id";

import { fleetFilterFields } from "./fleets-filters";
import { fleetsListState } from "./fleets-url-state";

describe("the Setting Fleet filter menu", () => {
  test("offers Status alone, as a column field", () => {
    const sections = menuSections(fleetFilterFields(id), {});
    expect(sections.map((s) => s.fields.map((f) => f.key))).toEqual([
      ["status"],
    ]);
  });

  test("Status is any of / none of Aktif and Nonaktif, as the API declares them", () => {
    const status = fleetFilterFields(id)[0]!;
    expect(status.operators.map((o) => o.value)).toEqual(["in", "notin"]);
    expect(status.options!.map((o) => o.value)).toEqual([...FLEET_STATUSES]);
    expect(status.options!.map((o) => o.label)).toEqual(["Aktif", "Nonaktif"]);
  });

  test("an applied Status reads as a pill", () => {
    const { filters } = fleetsListState.parse({ status: "in.inactive" });
    expect(pillItems(fleetFilterFields(id), filters)).toMatchObject([
      { key: "status" },
    ]);
  });
});
