/**
 * Filters to and from the URL — the URL being a string anybody can type.
 *
 *   cd apps/web && bun test lib/table-filter-url.test.ts
 */

import { describe, expect, test } from "bun:test";

import type { Filter, FilterField } from "./table-filter";
import {
  carriesFilters,
  filtersToParams,
  mergeFilterParams,
  parseFilters,
  URL_TEXT_MAX,
  URL_VALUES_MAX,
} from "./table-filter-url";

const TODAY = "2026-12-01";
const DATE_DEFAULT: Filter = {
  key: "date",
  op: "range",
  value: { from: TODAY, to: TODAY },
};

const FIELDS: FilterField[] = [
  {
    key: "date",
    label: "Tanggal",
    type: "date",
    required: true,
    default: DATE_DEFAULT,
    maxSpanDays: 31,
    max: TODAY,
  },
  {
    key: "q",
    label: "Pencarian",
    type: "text",
    ops: ["contains", "ncontains"],
  },
  { key: "unit", label: "Unit", type: "text", nullable: true },
  {
    key: "dept",
    label: "Departemen",
    type: "multi",
    options: [
      { value: "mining", label: "Mining" },
      { value: "hse", label: "HSE" },
      { value: "pt-a,tbk", label: "PT A, Tbk" },
    ],
  },
  { key: "shift", label: "Shift", type: "multi", options: [] },
  { key: "since", label: "Sejak", type: "date", openEnded: true },
  { key: "day", label: "Hari", type: "date", mode: "day" },
  { key: "month", label: "Bulan", type: "date", mode: "month" },
  {
    key: "scope",
    label: "Lingkup",
    type: "multi",
    locked: true,
    default: { key: "scope", op: "any", value: ["mine"] },
    options: [{ value: "mine", label: "Milik saya" }],
  },
];

const parse = (query: string) =>
  parseFilters(FIELDS, new URLSearchParams(query));
const write = (filters: Filter[]) =>
  filtersToParams(FIELDS, filters).toString();

describe("filtersToParams", () => {
  test("the default operator has no suffix; others name themselves", () => {
    expect(
      write([
        { key: "q", op: "contains", value: "agus" },
        { key: "unit", op: "ncontains", value: "DT" },
        { key: "dept", op: "none", value: ["hse"] },
      ])
    ).toBe("q=agus&unit.not=DT&dept.not=hse");
  });

  test("several choices repeat the key, so a comma in a value is safe", () => {
    expect(
      write([{ key: "dept", op: "any", value: ["mining", "pt-a,tbk"] }])
    ).toBe("dept=mining&dept=pt-a%2Ctbk");
  });

  test("empty and filled carry no value", () => {
    expect(
      write([
        { key: "unit", op: "empty", value: null },
        { key: "shift", op: "filled", value: null },
      ])
    ).toBe("unit.empty=&shift.filled=");
  });

  test("dates: a range, one day, an open end, a month", () => {
    expect(
      write([
        { key: "date", op: "range", value: { from: "2026-11-25", to: TODAY } },
        { key: "since", op: "range", value: { from: "2026-11-24", to: null } },
        { key: "day", op: "range", value: { from: TODAY, to: TODAY } },
        {
          key: "month",
          op: "range",
          value: { from: "2026-12-01", to: "2026-12-31" },
        },
      ])
    ).toBe(
      "date=2026-11-25..2026-12-01&since=2026-11-24..&day=2026-12-01&month=2026-12"
    );
  });

  test("a required field at its default and a locked field are left out", () => {
    expect(
      write([DATE_DEFAULT, { key: "scope", op: "any", value: ["mine"] }])
    ).toBe("");
  });
});

describe("parseFilters", () => {
  test("reads what filtersToParams writes", () => {
    const filters: Filter[] = [
      { key: "date", op: "range", value: { from: "2026-11-25", to: TODAY } },
      { key: "q", op: "ncontains", value: "agus" },
      { key: "unit", op: "empty", value: null },
      { key: "dept", op: "any", value: ["mining", "pt-a,tbk"] },
      { key: "since", op: "range", value: { from: null, to: "2026-11-24" } },
      { key: "day", op: "range", value: { from: TODAY, to: TODAY } },
      {
        key: "month",
        op: "range",
        value: { from: "2026-02-01", to: "2026-02-28" },
      },
    ];
    expect(parse(write(filters))).toEqual(filters);
  });

  test("keeps the URL's order", () => {
    expect(parse("unit.filled=&q=a").map((f) => f.key)).toEqual(["unit", "q"]);
  });

  test("ignores parameters that are not filters", () => {
    expect(parse("mode=actual&nik=123&q=a")).toEqual([
      { key: "q", op: "contains", value: "a" },
    ]);
  });

  test("drops an operator the field does not offer", () => {
    // The search has no "is"; a non-nullable field has no "empty".
    expect(parse("q.is=a")).toEqual([]);
    expect(parse("dept.empty=")).toEqual([]);
    expect(parse("q.bogus=a")).toEqual([]);
  });

  test("drops choices the field does not offer, and the filter if none is left", () => {
    expect(parse("dept=mining&dept=hacker")).toEqual([
      { key: "dept", op: "any", value: ["mining"] },
    ]);
    expect(parse("dept=hacker")).toEqual([]);
  });

  test("keeps choices while a field's options have not loaded", () => {
    expect(parse("shift=1&shift=2")).toEqual([
      { key: "shift", op: "any", value: ["1", "2"] },
    ]);
  });

  test("caps how much a URL can carry", () => {
    const long = "a".repeat(URL_TEXT_MAX + 50);
    expect(parse(`q=${long}`)).toEqual([
      { key: "q", op: "contains", value: "a".repeat(URL_TEXT_MAX) },
    ]);
    const many = Array.from(
      { length: URL_VALUES_MAX + 10 },
      (_, i) => `shift=${i}`
    );
    const [shift] = parse(many.join("&"));
    expect(shift?.value).toHaveLength(URL_VALUES_MAX);
  });

  test("drops blank text", () => {
    expect(parse("q=%20%20")).toEqual([]);
  });

  test("drops dates that are not dates, or break the field's limits", () => {
    expect(parse("date=2026-02-30..2026-03-01")).toEqual([]);
    expect(parse("date=yesterday")).toEqual([]);
    expect(parse("date=2026-12-01..2026-11-01")).toEqual([]); // reversed
    expect(parse("date=2026-01-01..2026-12-01")).toEqual([]); // over 31 days
    expect(parse("date=2026-12-05")).toEqual([]); // after max
    expect(parse("month=2026-13")).toEqual([]);
    // Open ends only where the field allows them.
    expect(parse("date=2026-11-25..")).toEqual([]);
  });

  test("the month in progress reads up to max", () => {
    const capped = parseFilters(
      [
        {
          key: "month",
          label: "Bulan",
          type: "date",
          mode: "month",
          max: TODAY,
        },
      ],
      new URLSearchParams("month=2026-12")
    );
    expect(capped).toEqual([
      { key: "month", op: "range", value: { from: "2026-12-01", to: TODAY } },
    ]);
  });

  test("one day in range mode is that day", () => {
    expect(parse("date=2026-11-30")).toEqual([
      {
        key: "date",
        op: "range",
        value: { from: "2026-11-30", to: "2026-11-30" },
      },
    ]);
  });

  test("never reads a locked field from the URL", () => {
    expect(parse("scope=mine")).toEqual([]);
  });

  test("the first readable operator wins when a field appears twice", () => {
    expect(parse("q=a&q.not=b")).toEqual([
      { key: "q", op: "contains", value: "a" },
    ]);
  });
});

describe("mergeFilterParams", () => {
  test("replaces the filter keys and keeps the page's own", () => {
    const current = new URLSearchParams("mode=actual&q=old&dept=hse&page=2");
    const next = mergeFilterParams(current, FIELDS, [
      { key: "dept", op: "none", value: ["mining"] },
    ]);
    expect(next.toString()).toBe("mode=actual&page=2&dept.not=mining");
    // The input is not touched.
    expect(current.toString()).toBe("mode=actual&q=old&dept=hse&page=2");
  });

  /* A field locked here may be free in another view of the page (Report's
     date, fixed on its today-only report): what the URL says for it is kept
     for that view rather than wiped by an edit made in this one. */
  test("keeps what the URL says for a locked field", () => {
    const current = new URLSearchParams("scope=other&q=old");
    expect(mergeFilterParams(current, FIELDS, []).toString()).toBe(
      "scope=other"
    );
  });

  test("does not mistake a longer key for a filter's", () => {
    const current = new URLSearchParams("query=keep&q=drop");
    expect(mergeFilterParams(current, FIELDS, []).toString()).toBe(
      "query=keep"
    );
  });
});

describe("carriesFilters", () => {
  /* A page's own default applies to a link that names no filter at all, not
     to one that removed it. */
  test("whether any parameter is a filter's", () => {
    expect(carriesFilters(new URLSearchParams("mode=actual"), FIELDS)).toBe(
      false
    );
    expect(carriesFilters(new URLSearchParams("dept.not=hse"), FIELDS)).toBe(
      true
    );
    expect(carriesFilters(new URLSearchParams("query=x"), FIELDS)).toBe(false);
  });
});
