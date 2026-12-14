import { describe, expect, test } from "bun:test";

import { menuSections, pillItems } from "@/lib/filters";
import { en } from "@/lib/i18n/en";
import { id } from "@/lib/i18n/id";
import { rosterCorrectionListState as list } from "@/lib/roster-correction-url-state";

import {
  rosterCorrectionFilterFields,
  statusFilterRaw,
} from "./roster-correction-filters";

const fields = (opts = {}) =>
  rosterCorrectionFilterFields(id, { today: "2026-12-14", ...opts });
const pills = (query: string, opts = {}) =>
  pillItems(fields(opts), list.parse(new URLSearchParams(query)).filters);

describe("Koreksi Roster's pills", () => {
  test("only Status is shown on the bare list, marked resettable", () => {
    const [status, ...rest] = pills("");
    expect(rest).toEqual([]);
    expect(status!.key).toBe("status");
    expect(status!.text).toBe("Status salah satu dari Aktif");
    expect(status!.resettable).toBe(true);
  });

  test("Dibatalkan and Semua read in the reader's words", () => {
    expect(pills("status=in.withdrawn")[0]!.parts.values).toEqual([
      "Dibatalkan",
    ]);
    expect(pills("status=all")[0]!.parts.values).toEqual(["Semua"]);
  });

  test("Hari ini, a day and a range read as dates", () => {
    const date = (q: string) => pills(q).find((p) => p.key === "date")!;
    expect(date("date=today").parts.values).toEqual(["Hari ini"]);
    expect(date("date=on.2026-12-20").text).toContain("20 Des 2026");
    expect(date("date=between.2026-12-14,2026-12-20").text).toContain(
      "14 Des – 20 Des 2026"
    );
  });

  test("none of and Kode lama's empty keep their wording", () => {
    const toCode = pills("toCode=notin.D").find((p) => p.key === "toCode");
    expect(toCode!.parts.negative).toBe(true);
    expect(toCode!.parts.values).toEqual(["D — Shift siang"]);
    expect(
      pills("fromCode=empty").find((p) => p.key === "fromCode")!.text
    ).toBe("Kode lama kosong");
  });
});

describe("Koreksi Roster's menu", () => {
  const offered = (applied = "", opts = {}) =>
    menuSections(
      fields(opts),
      list.parse(new URLSearchParams(applied)).filters
    ).flatMap((s) => s.fields.map((f) => f.key));

  test("offers every field but Status, in order, each once", () => {
    expect(offered()).toEqual([
      "date",
      "department",
      "toCode",
      "fromCode",
      "createdBy",
    ]);
    expect(offered("toCode=in.D")).not.toContain("toCode");
  });

  test("a department-scoped caller is never offered Departemen", () => {
    expect(offered("", { scoped: true })).not.toContain("department");
  });

  test("only Kode lama offers empty; Tanggal offers Hari ini and no other preset", () => {
    const byKey = Object.fromEntries(fields().map((f) => [f.key, f]));
    const ops = (key: string) => byKey[key]!.operators.map((o) => o.value);
    expect(ops("fromCode")).toEqual(["in", "notin", "empty", "notempty"]);
    expect(ops("toCode")).toEqual(["in", "notin"]);
    expect(ops("date")).toEqual(["on", "between", "today"]);
    expect(byKey.date!.date!.max).toBeUndefined();
  });

  test("Kode baru and Kode lama offer every roster code", () => {
    const toCode = fields().find((f) => f.key === "toCode")!;
    expect(toCode.options).toHaveLength(29);
    expect(toCode.options![0]).toEqual({
      value: "D",
      label: "D — Shift siang",
    });
  });
});

describe("Status's editor", () => {
  test("both statuses chosen is Semua, written `all`", () => {
    expect(statusFilterRaw("in", "active,withdrawn")).toBe("all");
    expect(statusFilterRaw("in", "withdrawn")).toBe("in.withdrawn");
    expect(statusFilterRaw("notin", "active")).toBe("notin.active");
  });

  test("the English words exist too", () => {
    const f = rosterCorrectionFilterFields(en, { today: "2026-12-14" });
    expect(f.find((x) => x.key === "status")!.allLabel).toBe("All");
  });
});
