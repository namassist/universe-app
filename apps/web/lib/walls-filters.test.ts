import { describe, expect, test } from "bun:test";

import { DEVICE_STATUSES } from "@universe/contracts";

import { menuSections } from "@/lib/filters";
import { id } from "@/lib/i18n/id";

import { wallFilterFields } from "./walls-filters";

describe("the wall lists' filter menu", () => {
  test("offers Status alone, as a column field", () => {
    const sections = menuSections(wallFilterFields(id), {});
    expect(sections.map((s) => s.fields.map((f) => f.key))).toEqual([
      ["status"],
    ]);
  });

  test("Status is any of / none of Aktif and Nonaktif, as the API declares them", () => {
    const status = wallFilterFields(id)[0]!;
    expect(status.type).toBe("choice");
    expect(status.operators.map((o) => o.value)).toEqual(["in", "notin"]);
    expect(status.options!.map((o) => o.value)).toEqual([...DEVICE_STATUSES]);
    expect(status.options!.map((o) => o.label)).toEqual(["Aktif", "Nonaktif"]);
  });
});
