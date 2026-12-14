import { describe, expect, test } from "bun:test";

import { pillItems } from "@/lib/filters";
import { id } from "@/lib/i18n/id";
import { rosterDetailList } from "@/lib/roster-detail-url-state";

import { monthBounds, rosterDetailFilterFields } from "./roster-detail-filters";

const fields = (month?: string) => rosterDetailFilterFields(id, { month });
const pills = (query: string) =>
  pillItems(
    fields("2026-12-01"),
    rosterDetailList.parse(new URLSearchParams(query)).filters
  );

describe("Roster Detail's Tanggal field", () => {
  test("is a date field with a day and a range, and no presets", () => {
    const [date] = fields("2026-12-01");
    expect(date!.key).toBe("date");
    expect(date!.operators.map((o) => o.value)).toEqual(["on", "between"]);
    expect(date!.date!.presets).toEqual([]);
    expect(date!.default).toBeUndefined();
  });

  test("its calendar offers only the document's month", () => {
    expect(fields("2026-12-01")[0]!.date).toMatchObject({
      min: "2026-12-01",
      max: "2026-12-31",
    });
    expect(fields("2026-02-01")[0]!.date).toMatchObject({
      min: "2026-02-01",
      max: "2026-02-28",
    });
    expect(fields("2028-02-01")[0]!.date!.max).toBe("2028-02-29");
  });

  test("opens on today when it is in the month, else on the month's first day", () => {
    const open = (today?: string) =>
      rosterDetailFilterFields(id, { month: "2026-12-01", today })[0]!.date!
        .today;
    expect(open("2026-12-14")).toBe("2026-12-14");
    expect(open("2026-11-30")).toBe("2026-12-01");
    expect(open("2027-01-02")).toBe("2026-12-01");
    expect(open()).toBe("2026-12-01");
  });

  test("while the document loads the calendar is not bounded", () => {
    const date = fields()[0]!.date!;
    expect(date.min).toBeUndefined();
    expect(date.max).toBeUndefined();
  });

  test("monthBounds spans the month a document names", () => {
    expect(monthBounds("1999-07-01")).toEqual({
      min: "1999-07-01",
      max: "1999-07-31",
    });
  });
});

describe("Roster Detail's pills", () => {
  test("the bare grid has none", () => {
    expect(pills("")).toEqual([]);
  });

  test("a day and a span read in the reader's words, and are removable", () => {
    const [day] = pills("date=on.2026-12-15");
    expect(day!.parts.values).toEqual(["15 Des 2026"]);
    expect(day!.resettable).toBeFalsy();
    expect(pills("date=between.2026-12-01,2026-12-07")[0]!.text).toContain(
      "1 Des – 7 Des 2026"
    );
  });
});

describe("Roster Detail's choice fields", () => {
  const all = (opts: Parameters<typeof rosterDetailFilterFields>[1] = {}) =>
    rosterDetailFilterFields(id, { month: "2026-12-01", ...opts });
  const keys = (opts?: Parameters<typeof rosterDetailFilterFields>[1]) =>
    all(opts).map((f) => f.key);

  test("Jabatan, Kode roster and Dikoreksi follow Tanggal, in that order", () => {
    expect(keys({ active: true })).toEqual([
      "date",
      "position",
      "code",
      "corrected",
    ]);
  });

  test("Dikoreksi is not offered on an archived document", () => {
    expect(keys({ active: false })).toEqual(["date", "position", "code"]);
    expect(keys()).toEqual(["date", "position", "code"]);
  });

  test("each offers any of and none of only", () => {
    for (const f of all({ active: true }).slice(1))
      expect(f.operators.map((o) => o.value)).toEqual(["in", "notin"]);
  });

  test("Jabatan lists what it is given; Dikoreksi is Ya and Tidak", () => {
    const positions = [{ value: "p1", label: "Operator" }];
    const [, position, code, corrected] = all({ positions, active: true });
    expect(position!.options).toEqual(positions);
    expect(code!.options!.map((o) => o.value)).toContain("N");
    expect(corrected!.options).toEqual([
      { value: "yes", label: "Ya" },
      { value: "no", label: "Tidak" },
    ]);
  });

  test("a pill for each reads in the reader's words", () => {
    const withAll = (query: string) =>
      pillItems(
        all({
          active: true,
          positions: [{ value: "p1", label: "Operator" }],
        }),
        rosterDetailList.parse(new URLSearchParams(query)).filters
      );
    const [p] = withAll("position=notin.p1");
    expect(p!.parts.values).toEqual(["Operator"]);
    expect(withAll("corrected=in.yes")[0]!.parts.values).toEqual(["Ya"]);
    expect(withAll("code=in.N")[0]!.parts.values[0]).toContain("N");
  });

  test("a Dikoreksi in the URL of an archived document shows no pill", () => {
    const items = pillItems(
      all({ active: false }),
      rosterDetailList.parse(new URLSearchParams("corrected=in.yes")).filters
    );
    expect(items).toEqual([]);
  });
});
