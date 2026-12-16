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

  /* "Hari ini" alone would not say which day the rows on screen are of: the
     laptop's today may not be the site's. */
  test("say the day the rows are for, once the API has", () => {
    const day = (kind: ReportKind, query: string, date?: string) =>
      pillItems(
        reportFilterFields(t, kind, { date }),
        reportListState(kind).parse(new URLSearchParams(query)).filters
      )[0]?.text;
    expect(day("final-validation", "", "2026-12-16")).toBe(
      "Tanggal: Hari ini · 16 Des 2026"
    );
    expect(day("final-validation", "date=yesterday", "2026-12-15")).toBe(
      "Tanggal: Kemarin · 15 Des 2026"
    );
    expect(day("induction-operators", "", "2026-12-16")).toBe(
      "Tanggal: Hari ini · 16 Des 2026"
    );
    expect(day("final-validation", "date=on.2026-12-01", "2026-12-01")).toBe(
      "Tanggal pada 1 Des 2026"
    );
    expect(day("final-validation", "")).toBe("Tanggal: Hari ini");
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
      ).toEqual(
        kind === "equipment-no-operator"
          ? ["department"]
          : ["department", "position"]
      );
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
    ).toEqual(["date", "shift", "department"]);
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

  /* The names arrive with the list: while it loads, or after it was refused,
     an id from the address has none, and a uuid says nothing to a reader. */
  test("counts the chosen positions it cannot name, never their ids", () => {
    const [a, b] = [crypto.randomUUID(), crypto.randomUUID()];
    const pill = (
      query: string,
      opts: Parameters<typeof reportFilterFields>[2] = {}
    ) =>
      pillItems(
        reportFilterFields(t, "final-validation", opts),
        reportListState("final-validation").parse(new URLSearchParams(query))
          .filters
      ).find((p) => p.key === "position")!;

    expect(pill(`position=in.${a},${b}`)).toMatchObject({
      text: "Posisi salah satu dari 2 dipilih",
      parts: { values: ["2 dipilih"], more: 0 },
      /* What the editor ticks is still the ids. */
      value: `${a},${b}`,
    });
    expect(
      pill(`position=notin.p1,${a}`, { positions, chosen: [positions[0]!] })
        .parts.values
    ).toEqual(["Dozer Operator", "1 dipilih"]);
  });
});

describe("a report's Departemen", () => {
  const departments = [
    { id: "d1", name: "Plant", company: "BUMA" },
    { id: "d2", name: "Plant", company: "KPP" },
  ];
  const fieldsOf = (kind: ReportKind, scoped = false) =>
    reportFilterFields(t, kind, { scoped, departments });
  const department = (kind: ReportKind, scoped = false) =>
    fieldsOf(kind, scoped).find((f) => f.key === "department")!;

  test("is on every report, after Tanggal and Shift", () => {
    for (const kind of shiftKinds)
      expect(fieldsOf(kind).map((f) => f.key)).toEqual([
        "date",
        "shift",
        "department",
        ...(kind === "equipment-no-operator" ? [] : ["position"]),
      ]);
    expect(fieldsOf("induction-operators").map((f) => f.key)).toEqual([
      "date",
      "department",
      "position",
    ]);
  });

  test("takes any of or none of the departments the caller may read", () => {
    const field = department("final-validation");
    expect(field.operators.map((o) => o.value)).toEqual(["in", "notin"]);
    expect(field.options).toEqual([
      { value: "d1", label: "Plant · BUMA" },
      { value: "d2", label: "Plant · KPP" },
    ]);
    expect(field.single).toBeUndefined();
    expect(field.hidden).toBeUndefined();
  });

  test("is filed with the columns, or under Lainnya where no column prints it", () => {
    for (const kind of REPORT_KINDS)
      expect(department(kind).section).toBe(
        kind === "equipment-no-operator" ? "other" : "column"
      );
  });

  test("is hidden from a department-scoped caller, and never offered", () => {
    for (const kind of REPORT_KINDS) {
      expect(department(kind, true).hidden).toBe(true);
      expect(
        menuSections(fieldsOf(kind, true), {}).flatMap((s) =>
          s.fields.map((f) => f.key)
        )
      ).toEqual(kind === "equipment-no-operator" ? [] : ["position"]);
    }
  });

  test("reads as a pill, several departments and none of them", () => {
    const text = (query: string) =>
      pillItems(
        fieldsOf("induction-operators"),
        reportListState("induction-operators").parse(new URLSearchParams(query))
          .filters
      ).map((p) => p.text);
    expect(text("department=in.d1,d2")).toEqual([
      "Tanggal: Hari ini",
      "Departemen salah satu dari Plant · BUMA, Plant · KPP",
    ]);
    expect(text("department=notin.d2")).toEqual([
      "Tanggal: Hari ini",
      "Departemen bukan salah satu dari Plant · KPP",
    ]);
  });
});
