import { describe, expect, test } from "bun:test";

import { REPORT_KINDS, type ReportKind } from "@universe/contracts";

import { menuSections, pillItems } from "./filters";
import { id as t } from "./i18n/id";
import { reportFilterFields } from "./report-filters";
import { reportListState } from "./report-url-state";

const pills = (kind: ReportKind, query: string, now?: "day" | "night") =>
  pillItems(
    reportFilterFields(t, kind, { withNow: true, now }),
    reportListState(kind).parse(new URLSearchParams(query)).filters
  ).map(({ text, resettable, locked }) => ({
    text,
    resettable,
    locked: !!locked,
  }));

const shiftKinds = REPORT_KINDS.filter((k) => k !== "induction-operators");

describe("a report's filter pills", () => {
  test("show Tanggal and Shift always, the desk shift by name", () => {
    for (const kind of shiftKinds)
      expect(pills(kind, "", "night")).toEqual([
        { text: "Tanggal: Hari ini", resettable: true, locked: false },
        { text: "Shift: Malam · sekarang", resettable: true, locked: false },
      ]);
  });

  test("name the shift now alone until the API has said which it is", () => {
    expect(pills("final-validation", "")[1]?.text).toBe("Shift: Sekarang");
  });

  test("read a chosen day and shift", () => {
    expect(
      pills("final-validation", "date=on.2026-12-01&shift=in.night").map(
        (p) => p.text
      )
    ).toEqual(["Tanggal pada 1 Des 2026", "Shift: Malam"]);
  });

  test("lock Induction Operators to today, with no Shift", () => {
    expect(
      pills("induction-operators", "date=on.2026-12-01&shift=in.night")
    ).toEqual([{ text: "Tanggal: Hari ini", resettable: false, locked: true }]);
  });

  test("never offer Tanggal or Shift in the menu", () => {
    for (const kind of REPORT_KINDS)
      expect(menuSections(reportFilterFields(t, kind), {})).toEqual([]);
  });

  test("edit one day and one shift, never Sekarang", () => {
    const [date, shift] = reportFilterFields(t, "final-validation");
    expect(date).toMatchObject({ key: "date", single: true, required: true });
    expect(date?.operators.map((o) => o.value)).toEqual([
      "on",
      "today",
      "yesterday",
    ]);
    expect(shift).toMatchObject({ key: "shift", single: true, required: true });
    expect(shift?.options?.map((o) => o.value)).toEqual(["day", "night"]);
  });
});
