import { describe, expect, test } from "bun:test";

import {
  parseFilters,
  serializeFilters,
  type Filter,
  type FilterSpec,
} from "@universe/contracts";

/*
 * The required, single-value field (ADR-0013, 2026-12-16): the report's Tanggal
 * and Shift, which are one board's day and shift and so never "all".
 */

const spec = {
  date: {
    type: "date",
    presets: ["today", "yesterday"],
    default: "today",
    required: true,
    single: true,
  },
  shift: { type: "choice", default: "in.now", required: true, single: true },
} as const satisfies FilterSpec;

const read = (query: string) => {
  const p = new URLSearchParams(query);
  return (name: string) => p.get(name) ?? undefined;
};
const parse = (query: string) => parseFilters(spec, read(query));

const today: Filter = { type: "date", operator: "today", value: "" };
const now: Filter = { type: "choice", operator: "in", values: ["now"] };

describe("a required field", () => {
  test("rejects `all` and falls back to its default", () => {
    expect(parse("date=all&shift=all")).toEqual({ date: today, shift: now });
  });

  test("removing it (the pill's ×) brings the default back", () => {
    const chosen = parse("date=on.2027-01-02&shift=in.night");
    const rest = { ...chosen };
    delete rest.shift;
    const url = new URLSearchParams(serializeFilters(spec, rest)).toString();
    expect(url).toBe("date=on.2027-01-02");
    expect(parse(url).shift).toEqual(now);
  });
});

describe("a single-valued choice", () => {
  const shiftOf = (raw: string) => parse(`shift=${raw}`).shift;

  test("takes exactly one value with `in`", () => {
    expect(shiftOf("in.night")).toEqual({
      type: "choice",
      operator: "in",
      values: ["night"],
    });
    expect(serializeFilters(spec, parse("shift=in.night"))).toEqual([
      ["shift", "in.night"],
    ]);
  });

  test.each(["in.day,night", "notin.day", "empty", "notempty"])(
    "`%s` is malformed and falls back to the default",
    (raw) => {
      expect(shiftOf(raw)).toEqual(now);
    }
  );

  test("`empty` stays malformed on a nullable column", () => {
    const nullable = {
      status: { type: "choice", single: true, nullable: true },
    } as const satisfies FilterSpec;
    expect(parseFilters(nullable, read("status=empty"))).toEqual({});
    expect(parseFilters(nullable, read("status=notempty"))).toEqual({});
  });
});

describe("a single-valued date", () => {
  const dateOf = (raw: string) => parse(`date=${raw}`).date;

  test("accepts `on` and the presets it declares", () => {
    expect(dateOf("on.2027-01-02")).toEqual({
      type: "date",
      operator: "on",
      value: "2027-01-02",
    });
    expect(dateOf("yesterday")).toEqual({
      type: "date",
      operator: "yesterday",
      value: "",
    });
  });

  test.each([
    "between.2027-01-01,2027-01-02",
    "between.2027-01-01,2027-01-01",
    "last.7",
  ])("`%s` is malformed and falls back to the default", (raw) => {
    expect(dateOf(raw)).toEqual(today);
  });
});
