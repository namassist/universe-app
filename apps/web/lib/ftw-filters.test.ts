import { describe, expect, test } from "bun:test";

import { ftwCategoryOf } from "@universe/contracts";

import { dateRangeError, pillItems } from "@/lib/filters";
import { ftwListState } from "@/lib/ftw-url-state";
import { id } from "@/lib/i18n/id";

import { ftwFilterFields, halfNow, shiftRaw } from "./ftw-filters";

const fields = (withNow = false) =>
  ftwFilterFields(id, { today: "2026-12-14", now: "1", withNow });
const pills = (query: string, withNow = true) =>
  pillItems(
    fields(withNow),
    ftwListState.parse(new URLSearchParams(query)).filters
  );

describe("Monitoring FTW's pills", () => {
  test("Shift and Tanggal are always shown, Shift marked as now", () => {
    const [shift, date] = pills("");
    expect(shift!.text).toBe("Shift salah satu dari Shift 1 · sekarang");
    expect(shift!.resettable).toBe(true);
    expect(date!.parts.values).toEqual(["Hari ini"]);
    expect(date!.resettable).toBe(true);
  });

  test("shift=all reads as every shift, and a chosen half as itself", () => {
    expect(pills("shift=all")[0]!.parts.values).toEqual(["Semua shift"]);
    expect(pills("shift=in.2")[0]!.parts.values).toEqual(["Shift 2"]);
  });

  test("a range and a preset read in the reader's words", () => {
    expect(pills("date=last.7")[1]!.parts.values).toEqual(["7 hari terakhir"]);
    expect(pills("date=between.2026-12-01,2026-12-10")[1]!.text).toContain(
      "1 Des – 10 Des 2026"
    );
  });

  test("the editor never offers the now option", () => {
    expect(
      fields(false)
        .find((f) => f.key === "shift")!
        .options!.map((o) => o.value)
    ).toEqual(["1", "2"]);
  });

  test("a range over 62 days is refused in the editor, with the field's message", () => {
    const date = fields().find((f) => f.key === "date")!;
    expect(
      dateRangeError(date, {
        operator: "between",
        value: "2026-01-01,2026-12-10",
      })
    ).toBe("Maksimal 62 hari");
    expect(
      dateRangeError(date, {
        operator: "between",
        value: "2026-11-01,2026-12-10",
      })
    ).toBeNull();
  });

  test("Tanggal offers exactly its four presets", () => {
    expect(
      fields()
        .find((f) => f.key === "date")!
        .date!.presets.map((p) => p.value)
    ).toEqual(["today", "yesterday", "last.7", "last.30"]);
  });
});

describe("the Shift editor and the clock", () => {
  test("choosing both halves is shift=all, never in.1,2", () => {
    expect(shiftRaw("in", "1,2")).toBe("all");
    expect(shiftRaw("in", "2")).toBe("in.2");
    expect(shiftRaw("notin", "1,2")).toBe("notin.1,2");
  });

  test("the default's own value is dropped when a half is chosen beside it", () => {
    expect(shiftRaw("in", "now,2")).toBe("in.2");
    expect(shiftRaw("in", "now,1,2")).toBe("all");
    expect(shiftRaw("in", "now")).toBe("in.now");
  });

  test("the half now follows noon", () => {
    expect(halfNow(new Date(2026, 11, 14, 11, 59))).toBe("1");
    expect(halfNow(new Date(2026, 11, 14, 12, 0))).toBe("2");
  });
});

describe("the category grouping", () => {
  test("Dapat is fit, Tidak is tidak, any other wording rests, none is unfiled", () => {
    expect(ftwCategoryOf("Dapat Bekerja")).toBe("fit");
    expect(ftwCategoryOf("Tidak Boleh Bekerja")).toBe("tidak");
    expect(ftwCategoryOf("Istirahat 30 Menit")).toBe("istirahat");
    expect(ftwCategoryOf(null)).toBe("belum");
  });
});

describe("the remaining pills", () => {
  const catalogues = {
    department: [{ value: "d1", label: "Produksi" }],
    position: [{ value: "p1", label: "Operator" }],
    mess: [{ value: "m1", label: "Mess 7" }],
  };
  const all = () =>
    ftwFilterFields(id, { today: "2026-12-14", now: "1", catalogues });
  const field = (key: string) => all().find((f) => f.key === key)!;
  const pill = (query: string) =>
    pillItems(all(), ftwListState.parse(new URLSearchParams(query)).filters);

  test("the menu lists the fields in the declaration's order", () => {
    expect(all().map((f) => f.key)).toEqual([
      "department",
      "position",
      "mess",
      "employeeStatus",
      "roster",
      "shift",
      "ftw",
      "late",
      "date",
    ]);
  });

  test("Departemen, Jabatan and Mess read their choices from the catalogues", () => {
    expect(field("department").options).toEqual(catalogues.department);
    expect(field("position").options).toEqual(catalogues.position);
    expect(field("mess").options).toEqual(catalogues.mess);
  });

  test("only Mess and Roster offer empty and not empty", () => {
    const ops = (key: string) => field(key).operators.map((o) => o.value);
    expect(ops("mess")).toEqual(["in", "notin", "empty", "notempty"]);
    expect(ops("roster")).toEqual(["in", "notin", "empty", "notempty"]);
    for (const key of [
      "department",
      "position",
      "employeeStatus",
      "ftw",
      "late",
    ])
      expect(ops(key)).toEqual(["in", "notin"]);
  });

  test("the closed lists carry the reader's words", () => {
    const labels = (key: string) => field(key).options!.map((o) => o.label);
    expect(labels("employeeStatus")).toEqual([
      "Aktif",
      "Standby",
      "Standby · Induksi",
      "Nonaktif",
    ]);
    expect(labels("roster")).toEqual(["D", "N", "Kode lain"]);
    expect(labels("ftw")).toEqual([
      "Tidak Boleh Bekerja",
      "Istirahat",
      "Dapat Bekerja",
      "Belum upload",
    ]);
    expect(labels("late")).toEqual(["Telat", "Tepat waktu"]);
  });

  test("an applied pill names its values", () => {
    expect(
      pill("department=in.d1&ftw=notin.belum&mess=empty").map((p) => p.text)
    ).toEqual(
      expect.arrayContaining([
        expect.stringContaining("Produksi"),
        expect.stringContaining("Belum upload"),
      ])
    );
  });
});
