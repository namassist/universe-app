import { describe, expect, test } from "bun:test";

import { FLEET_STATUSES } from "@universe/contracts";

import { menuSections, pillItems } from "@/lib/filters";
import { id } from "@/lib/i18n/id";

import { fleetFilterFields } from "./fleets-filters";
import { fleetsListState } from "./fleets-url-state";

/* The unit options the screen already reads, as the pill takes them. */
const units = [
  { id: "u-mh", code: "MH1001", typeName: "Manhaul Truck" },
  { id: "u-bus7", code: "UD-BU07", typeName: "BUS" },
  { id: "u-dt", code: "DT4027", typeName: "DUMP TRUCK" },
  { id: "u-bus8", code: "UD-BU08", typeName: " bus " },
];
const fields = fleetFilterFields(id, units);

describe("the Setting Fleet filter menu", () => {
  test("offers Status and Angkutan, both as column fields", () => {
    const sections = menuSections(fields, {});
    expect(sections.map((s) => s.fields.map((f) => f.key))).toEqual([
      ["status", "transport"],
    ]);
  });

  test("Angkutan offers the vehicle units alone, buses first", () => {
    const transport = fields[1]!;
    expect(transport.label).toBe("Angkutan");
    expect(transport.options).toEqual([
      { value: "u-bus7", label: "UD-BU07" },
      { value: "u-bus8", label: "UD-BU08" },
      { value: "u-mh", label: "MH1001" },
    ]);
  });

  test("Angkutan is any of / none of / empty / not empty", () => {
    const operators = fields[1]!.operators;
    expect(operators.map((o) => o.value)).toEqual([
      "in",
      "notin",
      "empty",
      "notempty",
    ]);
    expect(operators.filter((o) => o.noValue).map((o) => o.value)).toEqual([
      "empty",
      "notempty",
    ]);
  });

  test("an applied Angkutan reads as a pill naming the vehicles", () => {
    const { filters } = fleetsListState.parse({
      transport: "notin.u-bus7,u-mh",
    });
    expect(pillItems(fields, filters)).toMatchObject([
      { key: "transport", parts: { values: ["UD-BU07", "MH1001"] } },
    ]);
  });

  test("Status is any of / none of Aktif and Nonaktif, as the API declares them", () => {
    const status = fields[0]!;
    expect(status.operators.map((o) => o.value)).toEqual(["in", "notin"]);
    expect(status.options!.map((o) => o.value)).toEqual([...FLEET_STATUSES]);
    expect(status.options!.map((o) => o.label)).toEqual(["Aktif", "Nonaktif"]);
  });

  test("an applied Status reads as a pill", () => {
    const { filters } = fleetsListState.parse({ status: "in.inactive" });
    expect(pillItems(fields, filters)).toMatchObject([{ key: "status" }]);
  });
});
