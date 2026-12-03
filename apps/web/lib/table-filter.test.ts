/**
 * The Table Toolbar's filter model, without a browser.
 *
 *   cd apps/web && bun test lib/table-filter.test.ts
 */

import { describe, expect, test } from "bun:test";

import type { RangeLabels } from "./date-range";
import {
  addableFields,
  applyFilter,
  blankFilter,
  canClear,
  chipValue,
  clearFilters,
  columnSearch,
  ensureRequired,
  FILTER_TEXT_MAX,
  FILTER_VALUES_MAX,
  filterRows,
  isAtDefault,
  isComplete,
  normalize,
  opsFor,
  removeFilter,
  withOp,
  type Filter,
  type FilterField,
  type RowAccess,
} from "./table-filter";

const TODAY = "2026-12-01";
const LABELS: RangeLabels = {
  months: [
    "Jan",
    "Feb",
    "Mar",
    "Apr",
    "Mei",
    "Jun",
    "Jul",
    "Agu",
    "Sep",
    "Okt",
    "Nov",
    "Des",
  ],
  since: "sejak",
  until: "s.d.",
  pick: "Pilih tanggal",
};

const DATE_DEFAULT: Filter = {
  key: "date",
  op: "range",
  value: { from: TODAY, to: TODAY },
};

/** A field that holds exactly one of its options, even if nullable. */
const SHIFT: FilterField = {
  key: "shift",
  label: "Shift",
  type: "multi",
  single: true,
  nullable: true,
  options: [
    { value: "day", label: "Siang" },
    { value: "night", label: "Malam" },
  ],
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
    key: "company",
    label: "Perusahaan",
    type: "multi",
    options: [
      { value: "a", label: "PT A" },
      { value: "b", label: "PT B" },
    ],
  },
  {
    key: "dept",
    label: "Departemen",
    type: "multi",
    dependsOn: ["company"],
    options: [
      { value: "mining", label: "Mining" },
      { value: "hse", label: "HSE" },
      { value: "plant", label: "Plant" },
      { value: "engineering", label: "Engineering Support" },
    ],
  },
  {
    key: "scope",
    label: "Lingkup",
    type: "multi",
    locked: true,
    default: { key: "scope", op: "any", value: ["mine"] },
    options: [{ value: "mine", label: "Milik saya" }],
  },
  { key: "secret", label: "Rahasia", type: "text", hidden: true },
];

const field = (key: string) => FIELDS.find((f) => f.key === key)!;

describe("opsFor", () => {
  test("text offers empty and filled only when the column can be empty", () => {
    expect(opsFor(field("unit"))).toEqual([
      "contains",
      "ncontains",
      "is",
      "empty",
      "filled",
    ]);
    expect(
      opsFor({ key: "x", label: "X", type: "text" }).includes("empty")
    ).toBe(false);
  });

  test("a field may narrow its operators", () => {
    expect(opsFor(field("q"))).toEqual(["contains", "ncontains"]);
  });

  test("date and multi", () => {
    expect(opsFor(field("date"))).toEqual(["range"]);
    expect(opsFor(field("dept"))).toEqual(["any", "none"]);
    expect(
      opsFor({
        key: "d",
        label: "D",
        type: "multi",
        options: [],
        nullable: true,
      })
    ).toEqual(["any", "none", "empty", "filled"]);
  });

  /* A report is one shift: there is nothing to exclude and no "all". */
  test("a single choice is only 'adalah'", () => {
    expect(opsFor(SHIFT)).toEqual(["any"]);
  });
});

describe("blankFilter / withOp / isComplete", () => {
  test("a new filter starts on the first operator with nothing chosen", () => {
    expect(blankFilter(field("dept"))).toEqual({
      key: "dept",
      op: "any",
      value: [],
    });
    expect(blankFilter(field("date"))).toEqual({
      key: "date",
      op: "range",
      value: { from: null, to: null },
    });
  });

  test("changing the operator keeps a value that still fits", () => {
    const typed: Filter = { key: "unit", op: "contains", value: "DT" };
    expect(withOp(field("unit"), typed, "is")).toEqual({
      key: "unit",
      op: "is",
      value: "DT",
    });
    expect(withOp(field("unit"), typed, "empty")).toEqual({
      key: "unit",
      op: "empty",
      value: null,
    });
    expect(
      withOp(field("unit"), { key: "unit", op: "empty", value: null }, "is")
    ).toEqual({ key: "unit", op: "is", value: "" });
  });

  test("complete means something to filter by", () => {
    expect(
      isComplete(field("q"), { key: "q", op: "contains", value: "  " })
    ).toBe(false);
    expect(
      isComplete(field("q"), { key: "q", op: "contains", value: "agus" })
    ).toBe(true);
    expect(isComplete(field("dept"), blankFilter(field("dept")))).toBe(false);
    expect(
      isComplete(field("unit"), { key: "unit", op: "empty", value: null })
    ).toBe(true);
  });

  test("a date range must respect the field's limits", () => {
    const date = field("date");
    const range = (from: string, to: string | null): Filter => ({
      key: "date",
      op: "range",
      value: { from, to },
    });
    expect(isComplete(date, range("2026-11-25", TODAY))).toBe(true);
    // One end only is one day, for a field that is not open-ended.
    expect(isComplete(date, range("2026-11-25", null))).toBe(true);
    expect(isComplete(date, range("2026-10-01", TODAY))).toBe(false);
    expect(isComplete(date, range(TODAY, "2026-12-02"))).toBe(false);
  });
});

describe("normalize", () => {
  test("trims text", () => {
    expect(
      normalize(field("q"), { key: "q", op: "contains", value: " agus " })
    ).toEqual({ key: "q", op: "contains", value: "agus" });
  });

  test("orders choices as the options are, without repeats", () => {
    expect(
      normalize(field("dept"), {
        key: "dept",
        op: "any",
        value: ["plant", "mining", "plant"],
      })
    ).toEqual({ key: "dept", op: "any", value: ["mining", "plant"] });
  });

  test("a single choice keeps one value", () => {
    expect(
      normalize(SHIFT, { key: "shift", op: "any", value: ["night", "day"] })
    ).toEqual({ key: "shift", op: "any", value: ["day"] });
  });

  test("a range with one end becomes that one day", () => {
    expect(
      normalize(field("date"), {
        key: "date",
        op: "range",
        value: { from: "2026-11-25", to: null },
      })
    ).toEqual({
      key: "date",
      op: "range",
      value: { from: "2026-11-25", to: "2026-11-25" },
    });
  });

  test("an open-ended field keeps its open end", () => {
    const open: FilterField = {
      key: "d",
      label: "D",
      type: "date",
      openEnded: true,
    };
    expect(
      normalize(open, {
        key: "d",
        op: "range",
        value: { from: TODAY, to: null },
      })
    ).toEqual({ key: "d", op: "range", value: { from: TODAY, to: null } });
  });
});

describe("month and size limits", () => {
  const month: FilterField = {
    key: "m",
    label: "Bulan",
    type: "date",
    mode: "month",
    max: "2026-12-17",
  };

  test("the month in progress can be applied, ending at max", () => {
    const draft: Filter = {
      key: "m",
      op: "range",
      value: { from: "2026-12-01", to: "2026-12-31" },
    };
    expect(isComplete(month, draft)).toBe(true);
    expect(normalize(month, draft)).toEqual({
      key: "m",
      op: "range",
      value: { from: "2026-12-01", to: "2026-12-17" },
    });
  });

  test("text and choices are cut to what the URL keeps", () => {
    const long = normalize(field("q"), {
      key: "q",
      op: "contains",
      value: "x".repeat(500),
    });
    expect((long.value as string).length).toBe(FILTER_TEXT_MAX);
    const many = normalize(field("dept"), {
      key: "dept",
      op: "any",
      value: Array.from({ length: FILTER_VALUES_MAX + 5 }, (_, i) => `v${i}`),
    });
    expect(many.value).toHaveLength(FILTER_VALUES_MAX);
  });
});

describe("required, locked and dependent fields", () => {
  test("required and locked fields are always present, first", () => {
    expect(ensureRequired(FIELDS, [])).toEqual([
      DATE_DEFAULT,
      { key: "scope", op: "any", value: ["mine"] },
    ]);
  });

  test("a locked field keeps its default whatever is asked", () => {
    const asked: Filter = { key: "scope", op: "any", value: ["other"] };
    expect(ensureRequired(FIELDS, [asked])).toContainEqual({
      key: "scope",
      op: "any",
      value: ["mine"],
    });
  });

  test("removing a required filter puts its default back", () => {
    const narrowed: Filter = {
      key: "date",
      op: "range",
      value: { from: "2026-11-25", to: TODAY },
    };
    expect(removeFilter(FIELDS, [narrowed], "date")).toEqual([DATE_DEFAULT]);
  });

  test("removing an optional filter drops it", () => {
    const dept: Filter = { key: "dept", op: "any", value: ["hse"] };
    expect(removeFilter(FIELDS, [DATE_DEFAULT, dept], "dept")).toEqual([
      DATE_DEFAULT,
    ]);
  });

  test("a locked filter cannot be removed", () => {
    const scope = FIELDS.find((f) => f.key === "scope")!.default!;
    expect(removeFilter(FIELDS, [scope], "scope")).toEqual([scope]);
  });

  test("changing a parent clears the fields that depend on it", () => {
    const start: Filter[] = [
      { key: "company", op: "any", value: ["a"] },
      { key: "dept", op: "any", value: ["mining"] },
    ];
    expect(
      applyFilter(FIELDS, start, { key: "company", op: "any", value: ["b"] })
    ).toEqual([{ key: "company", op: "any", value: ["b"] }]);
    expect(removeFilter(FIELDS, start, "company")).toEqual([]);
  });

  test("applying the same value again keeps the dependents", () => {
    const start: Filter[] = [
      { key: "company", op: "any", value: ["a"] },
      { key: "dept", op: "any", value: ["mining"] },
    ];
    expect(
      applyFilter(FIELDS, start, { key: "company", op: "any", value: ["a"] })
    ).toEqual(start);
  });

  test("applying updates in place, or appends", () => {
    const start: Filter[] = [
      DATE_DEFAULT,
      { key: "q", op: "contains", value: "a" },
    ];
    const next: Filter = { key: "q", op: "contains", value: "b" };
    expect(applyFilter(FIELDS, start, next)).toEqual([DATE_DEFAULT, next]);
    const unit: Filter = { key: "unit", op: "empty", value: null };
    expect(applyFilter(FIELDS, start, unit)).toEqual([...start, unit]);
  });

  test("clearing leaves only required and locked fields, at their default", () => {
    expect(clearFilters(FIELDS)).toEqual([
      DATE_DEFAULT,
      { key: "scope", op: "any", value: ["mine"] },
    ]);
  });

  test("there is something to clear only when clearing changes something", () => {
    expect(canClear(FIELDS, ensureRequired(FIELDS, []))).toBe(false);
    expect(
      canClear(FIELDS, [
        ...ensureRequired(FIELDS, []),
        { key: "unit", op: "filled", value: null },
      ])
    ).toBe(true);
  });

  test("a required filter is at its default until narrowed", () => {
    expect(isAtDefault(field("date"), DATE_DEFAULT)).toBe(true);
    expect(
      isAtDefault(field("date"), {
        key: "date",
        op: "range",
        value: { from: "2026-11-30", to: TODAY },
      })
    ).toBe(false);
  });
});

describe("addableFields", () => {
  test("offers what is neither filtered, hidden nor locked", () => {
    const filters: Filter[] = [
      DATE_DEFAULT,
      { key: "q", op: "contains", value: "a" },
    ];
    expect(addableFields(FIELDS, filters).map((f) => f.key)).toEqual([
      "unit",
      "company",
      "dept",
    ]);
  });
});

describe("chipValue", () => {
  const ctx = { today: TODAY, labels: LABELS };

  test("text is quoted; empty and filled have no value", () => {
    expect(
      chipValue(field("q"), { key: "q", op: "contains", value: "agus" }, ctx)
    ).toBe("“agus”");
    expect(
      chipValue(field("unit"), { key: "unit", op: "empty", value: null }, ctx)
    ).toBe("");
  });

  test("choices use their labels and stay short", () => {
    const dept = field("dept");
    const chip = (value: string[]) =>
      chipValue(dept, { key: "dept", op: "any", value }, ctx);
    expect(chip(["hse"])).toBe("HSE");
    expect(chip(["mining", "hse"])).toBe("Mining, HSE");
    expect(chip(["mining", "engineering"])).toBe("Mining +1");
    expect(chip(["mining", "hse", "plant"])).toBe("Mining +2");
  });

  test("a value no longer offered still reads as itself", () => {
    expect(
      chipValue(field("dept"), { key: "dept", op: "any", value: ["gone"] }, ctx)
    ).toBe("gone");
  });

  test("dates read as a range", () => {
    expect(
      chipValue(
        field("date"),
        {
          key: "date",
          op: "range",
          value: { from: "2026-11-25", to: TODAY },
        },
        ctx
      )
    ).toBe("25 Nov – 1 Des");
  });
});

describe("filterRows", () => {
  type Row = {
    date: string;
    name: string;
    nik: string;
    unit: string | null;
    dept: string;
    skills: string[];
  };
  const rows: Row[] = [
    {
      date: "2026-12-01",
      name: "Agus",
      nik: "101",
      unit: "DT4014",
      dept: "mining",
      skills: ["F", "P"],
    },
    {
      date: "2026-11-28",
      name: "Budi",
      nik: "102",
      unit: null,
      dept: "hse",
      skills: [],
    },
    {
      date: "2026-11-10",
      name: "Citra",
      nik: "103",
      unit: "EX4001",
      dept: "plant",
      skills: ["P"],
    },
  ];
  const access: RowAccess<Row> = {
    date: (r) => r.date,
    q: (r) => `${r.name} ${r.nik}`,
    unit: (r) => r.unit,
    dept: (r) => r.dept,
    skills: (r) => r.skills,
    late: { match: (r) => r.name === "Budi" },
  };
  const names = (filters: Filter[]) =>
    filterRows(rows, filters, access).map((r) => r.name);

  test("no filter keeps every row", () => {
    expect(names([])).toEqual(["Agus", "Budi", "Citra"]);
  });

  test("text operators ignore case", () => {
    expect(names([{ key: "q", op: "contains", value: "AGU" }])).toEqual([
      "Agus",
    ]);
    expect(names([{ key: "q", op: "ncontains", value: "agus" }])).toEqual([
      "Budi",
      "Citra",
    ]);
    expect(names([{ key: "unit", op: "is", value: "dt4014" }])).toEqual([
      "Agus",
    ]);
  });

  test("empty and filled", () => {
    expect(names([{ key: "unit", op: "empty", value: null }])).toEqual([
      "Budi",
    ]);
    expect(names([{ key: "skills", op: "empty", value: null }])).toEqual([
      "Budi",
    ]);
    expect(names([{ key: "unit", op: "filled", value: null }])).toEqual([
      "Agus",
      "Citra",
    ]);
  });

  test("a missing value does not contain anything", () => {
    expect(names([{ key: "unit", op: "ncontains", value: "DT" }])).toEqual([
      "Budi",
      "Citra",
    ]);
  });

  test("any of and none of, on one value or several", () => {
    expect(
      names([{ key: "dept", op: "any", value: ["hse", "plant"] }])
    ).toEqual(["Budi", "Citra"]);
    expect(names([{ key: "dept", op: "none", value: ["hse"] }])).toEqual([
      "Agus",
      "Citra",
    ]);
    expect(names([{ key: "skills", op: "any", value: ["F"] }])).toEqual([
      "Agus",
    ]);
    expect(names([{ key: "skills", op: "none", value: ["P"] }])).toEqual([
      "Budi",
    ]);
  });

  test("dates, closed and open", () => {
    expect(
      names([
        {
          key: "date",
          op: "range",
          value: { from: "2026-11-25", to: "2026-12-01" },
        },
      ])
    ).toEqual(["Agus", "Budi"]);
    expect(
      names([
        { key: "date", op: "range", value: { from: null, to: "2026-11-28" } },
      ])
    ).toEqual(["Budi", "Citra"]);
  });

  test("a custom predicate answers for its field", () => {
    expect(names([{ key: "late", op: "any", value: ["yes"] }])).toEqual([
      "Budi",
    ]);
  });

  test("every filter must hold", () => {
    expect(
      names([
        { key: "unit", op: "filled", value: null },
        { key: "dept", op: "none", value: ["mining"] },
      ])
    ).toEqual(["Citra"]);
  });

  test("a filter with no accessor is ignored rather than emptying the table", () => {
    expect(names([{ key: "nope", op: "contains", value: "x" }])).toHaveLength(
      3
    );
  });
});

describe("columnSearch", () => {
  type Row = { name: string; ip: string };
  const rows: Row[] = [
    { name: "Booth Utara", ip: "10.0.0.11" },
    { name: "Booth Selatan", ip: "10.0.0.12" },
  ];
  const access = {
    q: columnSearch<Row>((r) => [r.name, r.ip]),
  };
  const names = (filter: Filter) =>
    filterRows(rows, [filter], access).map((r) => r.name);

  test("contains matches any one column, case-insensitively", () => {
    expect(names({ key: "q", op: "contains", value: "UTARA" })).toEqual([
      "Booth Utara",
    ]);
    expect(names({ key: "q", op: "contains", value: ".12" })).toEqual([
      "Booth Selatan",
    ]);
  });

  test("a needle never spans two columns", () => {
    expect(names({ key: "q", op: "contains", value: "utara 10" })).toEqual([]);
  });

  test("does-not-contain keeps the rows no column holds it in", () => {
    expect(names({ key: "q", op: "ncontains", value: "utara" })).toEqual([
      "Booth Selatan",
    ]);
  });

  test("an empty column is skipped, not matched", () => {
    const sparse = { q: columnSearch<Row>((r) => [r.name, null]) };
    expect(
      filterRows(rows, [{ key: "q", op: "contains", value: "10." }], sparse)
    ).toEqual([]);
  });
});
