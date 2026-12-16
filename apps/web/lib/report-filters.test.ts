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
      expect(
        menuSections(reportFilterFields(t, kind), {}).flatMap((s) =>
          s.fields.map((f) => f.key)
        )
      ).toEqual(kind === "equipment-no-operator" ? [] : ["position"]);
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

describe("a report's Posisi pill", () => {
  const positions = [
    { id: "p1", name: "Dozer Operator" },
    { id: "p2", name: "HD Operator, Coal" },
  ];
  const position = (opts: Parameters<typeof reportFilterFields>[2]) =>
    reportFilterFields(t, "final-validation", opts).find(
      (f) => f.key === "position"
    );

  test("is any of or none of the positions the sheet holds", () => {
    const field = position({ positions });
    expect(field).toMatchObject({ label: "Posisi", type: "choice" });
    expect(field?.operators.map((o) => o.value)).toEqual(["in", "notin"]);
    expect(field?.options).toEqual([
      { value: "p1", label: "Dozer Operator" },
      { value: "p2", label: "HD Operator, Coal" },
    ]);
  });

  test("is not on Equipment No Operator", () => {
    expect(
      reportFilterFields(t, "equipment-no-operator", { positions }).map(
        (f) => f.key
      )
    ).toEqual(["date", "shift"]);
  });

  /* Carried by a tab to a sheet that does not hold it (#219): the pill still
     names it, and the editor can untick it. */
  test("names a chosen position the sheet does not hold", () => {
    const opts = {
      positions,
      chosen: [positions[0]!, { id: "p9", name: "Driver" }],
    };
    expect(position(opts)?.options?.map((o) => o.value)).toEqual([
      "p1",
      "p2",
      "p9",
    ]);
    const pill = pillItems(
      reportFilterFields(t, "final-validation", opts),
      reportListState("final-validation").parse(
        new URLSearchParams("position=notin.p9")
      ).filters
    ).find((p) => p.key === "position");
    expect(pill?.parts.values).toEqual(["Driver"]);
    expect(pill).toMatchObject({ resettable: false });
  });
});
