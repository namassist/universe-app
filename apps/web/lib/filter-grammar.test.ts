import { describe, expect, test } from "bun:test";

import {
  EMPLOYEE_FILTER_SPEC,
  formatFilter,
  parseFilter,
  parseFilters,
  serializeFilters,
  type FilterSpec,
} from "@universe/contracts";

/*
 * The grammar's additions for Monitoring FTW (ADR-0013, 2026-12-14): past date
 * presets, a preset list per field, a field default with `all`, and a maximum
 * range. The existing fields' behaviour is covered by the other filter tests.
 */

const PAST = ["today", "yesterday", "last.7", "last.30"] as const;

const spec = {
  date: {
    type: "date",
    presets: PAST,
    default: "today",
    maxRangeDays: 62,
  },
  shift: { type: "choice", default: "in.now" },
  free: { type: "date", presets: PAST },
  plain: { type: "choice" },
} as const satisfies FilterSpec;

const read = (query: string) => {
  const p = new URLSearchParams(query);
  return (name: string) => p.get(name) ?? undefined;
};
const parse = (query: string) => parseFilters(spec, read(query));

describe("past date presets", () => {
  test("a field that declares them parses and writes them back", () => {
    for (const preset of PAST) {
      const f = parseFilter("date", preset, spec.free);
      expect(f).toEqual({ type: "date", operator: preset, value: "" });
      expect(formatFilter(f!)).toBe(preset);
    }
  });

  test("a preset a field does not declare is malformed", () => {
    expect(parseFilter("date", "expired", spec.free)).toBeNull();
    expect(parseFilter("date", "empty", spec.free)).toBeNull();
    expect(
      parseFilter("date", "today", EMPLOYEE_FILTER_SPEC.simperExp)
    ).toBeNull();
    expect(
      parseFilter("date", "last.7", EMPLOYEE_FILTER_SPEC.simperExp)
    ).toBeNull();
  });

  test("a field that declares none keeps the expiry presets, as before", () => {
    for (const p of ["expired", "within.7", "within.30", "within.60", "empty"])
      expect(
        parseFilter("date", p, EMPLOYEE_FILTER_SPEC.simperExp)
      ).not.toBeNull();
    expect(
      parseFilter("date", "within.14", EMPLOYEE_FILTER_SPEC.simperExp)
    ).toBeNull();
    expect(parseFilter("date", "expired")).not.toBeNull();
    expect(parseFilter("date", "today")).toBeNull();
  });

  test("a preset takes no value", () => {
    expect(parseFilter("date", "last.7.x", spec.free)).toBeNull();
    expect(parseFilter("date", "last.14", spec.free)).toBeNull();
  });

  test("a malformed preset falls back to the field's default", () => {
    expect(parse("date=expired").date).toEqual({
      type: "date",
      operator: "today",
      value: "",
    });
    expect(parse("free=expired").free).toBeUndefined();
  });
});

describe("a field with a default", () => {
  test("applies when the parameter is absent, relative and unresolved", () => {
    expect(parse("")).toEqual({
      date: { type: "date", operator: "today", value: "" },
      shift: { type: "choice", operator: "in", values: ["now"] },
    });
  });

  test("a stated value replaces the default", () => {
    const f = parse("date=last.30&shift=in.1");
    expect(f.date).toEqual({ type: "date", operator: "last.30", value: "" });
    expect(f.shift).toEqual({ type: "choice", operator: "in", values: ["1"] });
  });

  test("`all` removes the default and means no narrowing", () => {
    expect(parse("shift=all").shift).toEqual({ type: "all" });
    expect(formatFilter({ type: "all" })).toBe("all");
  });

  test("`all` is valid only on a field that declares a default", () => {
    expect(parse("plain=all").plain).toBeUndefined();
    expect(parseFilter("choice", "all")).toBeNull();
    expect(parseFilter("choice", "all", spec.plain)).toBeNull();
  });

  test("a date field with a maximum range cannot be `all`", () => {
    expect(parse("date=all").date).toEqual({
      type: "date",
      operator: "today",
      value: "",
    });
  });

  test("a default is not written, `all` and any other value are", () => {
    expect(serializeFilters(spec, parse(""))).toEqual([]);
    expect(serializeFilters(spec, parse("date=today&shift=in.now"))).toEqual(
      []
    );
    expect(serializeFilters(spec, parse("shift=all&date=last.7"))).toEqual([
      ["date", "last.7"],
      ["shift", "all"],
    ]);
  });

  test("a field without a default is untouched when absent", () => {
    expect(parse("").plain).toBeUndefined();
    expect(parse("plain=in.a").plain).toEqual({
      type: "choice",
      operator: "in",
      values: ["a"],
    });
  });
});

describe("a maximum range", () => {
  const day = (from: string, to: string) => `between.${from},${to}`;

  test("a range of exactly the maximum days is accepted", () => {
    // 1 Jan to 3 Mar 2027 is 62 days, both ends counted.
    expect(parse(`date=${day("2027-01-01", "2027-03-03")}`).date?.type).toBe(
      "date"
    );
    expect(parse(`date=${day("2027-01-01", "2027-03-03")}`).date).toEqual({
      type: "date",
      operator: "between",
      value: "2027-01-01,2027-03-03",
    });
  });

  test("a longer range is malformed and falls back to the default", () => {
    expect(parse(`date=${day("2027-01-01", "2027-03-04")}`).date).toEqual({
      type: "date",
      operator: "today",
      value: "",
    });
  });

  test("a reversed long range is measured after ordering", () => {
    expect(parse(`date=${day("2027-03-04", "2027-01-01")}`).date).toMatchObject(
      {
        operator: "today",
      }
    );
  });

  test("a single day and a field without a maximum are not capped", () => {
    expect(parse("date=on.2020-01-01").date).toMatchObject({ operator: "on" });
    expect(
      parseFilter("date", day("2020-01-01", "2027-01-01"), spec.free)
    ).toMatchObject({ operator: "between" });
  });
});

/* Postgres has no year 0, so a date in it would be a 500 wherever it is asked. */
describe("year 0000", () => {
  test("is malformed, on and between alike", () => {
    expect(parseFilter("date", "on.0000-01-01")).toBeNull();
    expect(parseFilter("date", "between.0000-01-01,2026-01-01")).toBeNull();
    expect(parseFilter("date", "on.0001-01-01")).not.toBeNull();
  });
});
