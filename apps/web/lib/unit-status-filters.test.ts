import { describe, expect, test } from "bun:test";

import { id as t } from "@/lib/i18n/id";
import { unitStatusFilterFields } from "@/lib/unit-status-filters";

const choices = {
  type: [{ value: "t1", label: "Dump Truck" }],
  class: [{ value: "c1", label: "100 T" }],
};

describe("Status Unit's filter fields", () => {
  const fields = unitStatusFilterFields(t, choices);

  test("Status, Jenis and Kelas, then Peran under Lainnya", () => {
    expect(fields.map((f) => [f.key, f.label, f.section])).toEqual([
      ["status", t.thStatus, "column"],
      ["type", t.unType, "column"],
      ["class", t.unClass, "column"],
      ["role", t.usRole, "other"],
    ]);
  });

  test("each offers any of and none of: no unit lacks one", () => {
    for (const field of fields) {
      expect(field.type).toBe("choice");
      expect(field.operators.map((o) => o.value)).toEqual(["in", "notin"]);
    }
  });

  test("Status offers the statuses worst first", () => {
    expect(fields[0]!.options).toEqual([
      { value: "breakdown", label: t.cmBreakdown },
      { value: "standby", label: t.cmStandby },
      { value: "ready", label: t.cmReady },
    ]);
  });

  test("Jenis and Kelas offer the catalogues' entries, none before they arrive", () => {
    expect(fields[1]!.options).toEqual(choices.type);
    expect(fields[2]!.options).toEqual(choices.class);
    expect(unitStatusFilterFields(t)[1]!.options).toEqual([]);
  });

  test("Peran offers Formasi, Support and Tanpa fleet", () => {
    expect(fields[3]!.options).toEqual([
      { value: "formation", label: "Formasi" },
      { value: "support", label: "Support" },
      { value: "none", label: "Tanpa fleet" },
    ]);
  });
});
