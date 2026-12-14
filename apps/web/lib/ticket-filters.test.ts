import { describe, expect, test } from "bun:test";

import { TICKET_FILTER_SPEC } from "@universe/contracts";

import { dateRangeError, pillItems } from "@/lib/filters";
import { id } from "@/lib/i18n/id";
import { ticketFilterFields } from "@/lib/ticket-filters";
import { ticketListState } from "@/lib/ticket-url-state";

const fields = (opts = {}) =>
  ticketFilterFields(id, { today: "2026-12-14", ...opts });
const pills = (query: string, opts = {}) =>
  pillItems(
    fields(opts),
    ticketListState.parse(new URLSearchParams(query)).filters
  );

describe("Tiket's filter fields", () => {
  test("are the declaration's fields, in its order", () => {
    expect(fields().map((f) => f.key)).toEqual(Object.keys(TICKET_FILTER_SPEC));
  });

  test("a department-scoped caller's Departemen is hidden", () => {
    const dept = (scoped: boolean) =>
      fields({ scoped }).find((f) => f.key === "department")!;
    expect(dept(true).hidden).toBe(true);
    expect(dept(false).hidden).toBeUndefined();
  });

  test("Departemen and Printer take their choices from the lists given", () => {
    const f = fields({
      choices: {
        department: [{ value: "d1", label: "MINING" }],
        printer: [{ value: "p1", label: "Printer 1" }],
      },
    });
    expect(f.find((x) => x.key === "department")!.options).toEqual([
      { value: "d1", label: "MINING" },
    ]);
    expect(f.find((x) => x.key === "printer")!.options).toEqual([
      { value: "p1", label: "Printer 1" },
    ]);
  });

  test("Status, Shift and Tipe offer the slip's own words", () => {
    const labels = (key: string) =>
      fields()
        .find((f) => f.key === key)!
        .options!.map((o) => o.label);
    expect(labels("status")).toEqual(["Tercetak", "Gagal", "Cetak kering"]);
    expect(labels("role")).toEqual(["Tetap", "Spare"]);
    expect(labels("shift")).toHaveLength(2);
  });

  test("only Tipe can be empty", () => {
    const operators = (key: string) =>
      fields()
        .find((f) => f.key === key)!
        .operators.map((o) => o.value);
    expect(operators("role")).toContain("empty");
    for (const key of ["department", "shift", "status", "printer"])
      expect(operators(key)).not.toContain("empty");
  });
});

describe("Tiket's pills", () => {
  test("Tanggal is always shown, Hari ini at its default and resettable", () => {
    const [date] = pills("");
    expect(date!.parts.values).toEqual(["Hari ini"]);
    expect(date!.resettable).toBe(true);
    expect(pills("")).toHaveLength(1);
  });

  test("a preset, a range and a filter read in the reader's words", () => {
    expect(pills("date=last.7")[0]!.parts.values).toEqual(["7 hari terakhir"]);
    expect(pills("date=between.2026-12-01,2026-12-10")[0]!.text).toContain(
      "1 Des – 10 Des 2026"
    );
    const status = pills("status=in.failed,dry")[1]!;
    expect(status.parts.values).toEqual(["Gagal", "Cetak kering"]);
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
