/**
 * The list query toolkit, called directly: no store, no route. What reaches a
 * repository from `?page=…&filter[key]=…`, and what it refuses.
 */
import { describe, expect, test } from "bun:test";
import { asc, sql, type SQL } from "drizzle-orm";
import {
  integer,
  PgDialect,
  pgTable,
  text,
  timestamp,
} from "drizzle-orm/pg-core";
import { BadRequestError } from "@errors";
import { DatatableToolkit } from "@utils";

const url = (search: string) => `http://localhost/v1/things/?${search}`;

describe("DatatableToolkit.parseFilter", () => {
  test("reads the bracketed filters off the URL beside the validated paging", () => {
    const parsed = DatatableToolkit.parseFilter(
      { page: 2, perPage: 25, search: "budi" },
      url(
        "page=2&perPage=25&search=budi&filter[department]=notin.a,b&filter[simperExp]=within.30"
      )
    );

    expect(parsed).toEqual({
      page: 2,
      perPage: 25,
      search: "budi",
      sort: undefined,
      sortDirection: undefined,
      filter: { department: "notin.a,b", simperExp: "within.30" },
    });
  });

  test("decodes an encoded bracket and value", () => {
    const parsed = DatatableToolkit.parseFilter(
      { page: 1, perPage: 10 },
      url("filter%5Bname%5D=contains.budi%20s")
    );

    expect(parsed.filter).toEqual({ name: "contains.budi s" });
  });

  test("a blank search is no search", () => {
    const parsed = DatatableToolkit.parseFilter(
      { page: 1, perPage: 10, search: "   " },
      url("search=%20%20%20")
    );

    expect(parsed.search).toBeUndefined();
  });

  test("refuses a filter key given twice, since a field is used at most once", () => {
    expect(() =>
      DatatableToolkit.parseFilter(
        { page: 1, perPage: 10 },
        url("filter[status]=in.aktif&filter[status]=in.standby")
      )
    ).toThrow(BadRequestError);
  });
});

const ID_A = "00000000-0000-4000-8000-00000000000a";
const ID_B = "00000000-0000-4000-8000-00000000000b";

/** A screen's declaration as it would sit in `@universe/contracts`. */
const SPEC = {
  name: { type: "text" },
  department: { type: "choice" },
  category: { type: "choice", nullable: true },
  status: { type: "choice" },
  codes: { type: "set" },
  expiry: { type: "date" },
  day: { type: "date", presets: ["today", "last.7"], default: "today" },
} as const;

const FIELDS = DatatableToolkit.fieldsOf(SPEC, {
  department: { kind: "id" },
  category: { kind: "id" },
  codes: { kind: "id" },
  status: { enum: ["aktif", "standby", "nonaktif"] },
});

/** The refusal `readFilters` throws for `filter`, or null when it reads. */
function refusal(filter: Record<string, string>): BadRequestError | null {
  try {
    DatatableToolkit.readFilters(filter, FIELDS);
    return null;
  } catch (error) {
    if (error instanceof BadRequestError) return error;
    throw error;
  }
}

describe("DatatableToolkit.readFilters", () => {
  test("parses each value by its field's type, operators included", () => {
    expect(
      DatatableToolkit.readFilters(
        {
          name: "notcontains.budi",
          department: `notin.${ID_A},${ID_B}`,
          category: "empty",
          status: "in.aktif,standby",
          codes: `all.${ID_A}`,
          expiry: "within.30",
          day: "last.7",
        },
        FIELDS
      )
    ).toEqual({
      name: { type: "text", operator: "notcontains", value: "budi" },
      department: { type: "choice", operator: "notin", values: [ID_A, ID_B] },
      category: { type: "choice", operator: "empty", values: [] },
      status: { type: "choice", operator: "in", values: ["aktif", "standby"] },
      codes: { type: "set", operator: "all", values: [ID_A] },
      expiry: { type: "date", operator: "within.30", value: "" },
      day: { type: "date", operator: "last.7", value: "" },
    });
  });

  test("applies a field's default when its key is absent, and reads all", () => {
    expect(DatatableToolkit.readFilters({}, FIELDS)).toEqual({
      day: { type: "date", operator: "today", value: "" },
    });
    expect(DatatableToolkit.readFilters({ day: "all" }, FIELDS)).toEqual({
      day: { type: "all" },
    });
  });

  test("refuses a key the list does not declare, naming it", () => {
    const error = refusal({ colour: "in.red" });

    expect(error?.code).toBe("filter_unknown");
    expect(error?.errors).toEqual([
      { field: "filter[colour]", message: expect.any(String) },
    ]);
  });

  test.each([
    ["an unknown operator", { name: "startswith.bu" }],
    ["a date that does not exist", { expiry: "on.2026-02-30" }],
    ["a preset the field does not offer", { day: "within.30" }],
    ["empty on a column that is never empty", { department: "empty" }],
    ["all on a field without a default", { status: "all" }],
    ["a value outside the enum", { status: "in.aktif,cuti" }],
    ["an id that is not a uuid", { department: "in.not-a-uuid" }],
    ["a set id that is not a uuid", { codes: "any.x" }],
  ])("refuses %s as filter_invalid", (_, filter) => {
    const error = refusal(filter);
    const [key] = Object.keys(filter);

    expect(error?.code).toBe("filter_invalid");
    expect(error?.errors).toEqual([
      { field: `filter[${key}]`, message: expect.any(String) },
    ]);
  });
});

const things = pgTable("things", {
  id: integer("id"),
  name: text("name"),
  status: text("status"),
  updatedAt: timestamp("updated_at"),
});

const ORDERABLE = {
  name: things.name,
  /** A compound key: the active first, then the most recently edited. */
  recent: [sql`(${things.status} <> 'nonaktif')`, things.updatedAt],
};
const DEFAULT_SORT = { sort: "recent", direction: "desc" } as const;
const TIE_BREAKERS = [asc(things.id)];

/** The ORDER BY list as Postgres receives it. */
const orderSql = (order: SQL[]) =>
  new PgDialect().sqlToQuery(sql.join(order, sql`, `)).sql;

const sortOf = (sort?: string, sortDirection?: "asc" | "desc") =>
  orderSql(
    DatatableToolkit.parseSort(
      ORDERABLE,
      { sort, sortDirection },
      DEFAULT_SORT,
      TIE_BREAKERS
    )
  );

describe("DatatableToolkit.parseSort", () => {
  test("with no sort, orders by the list's own default, then its tie-breakers", () => {
    expect(sortOf()).toBe(
      `("things"."status" <> 'nonaktif') desc, "things"."updated_at" desc, "things"."id" asc`
    );
  });

  test("a requested key replaces the default, in the requested direction", () => {
    expect(sortOf("name", "asc")).toBe(
      `"things"."name" asc, "things"."id" asc`
    );
  });

  test("a key without a direction points the default's way", () => {
    expect(sortOf("name")).toBe(`"things"."name" desc, "things"."id" asc`);
  });

  test("refuses a key the list does not sort by", () => {
    expect(() => sortOf("colour", "asc")).toThrow(BadRequestError);
  });
});

describe("DatatableToolkit.filterDateRange", () => {
  const TODAY = "2026-03-10";

  test.each([
    ["on a day", "on.2026-01-05", { from: "2026-01-05", to: "2026-01-05" }],
    [
      "between two days",
      "between.2026-01-05,2026-01-09",
      { from: "2026-01-05", to: "2026-01-09" },
    ],
    ["already expired: before today", "expired", { to: "2026-03-09" }],
    [
      "expires within 30 days, today included",
      "within.30",
      { from: "2026-03-10", to: "2026-04-09" },
    ],
    ["today", "today", { from: "2026-03-10", to: "2026-03-10" }],
    ["yesterday", "yesterday", { from: "2026-03-09", to: "2026-03-09" }],
    [
      "the last 7 days, today included",
      "last.7",
      { from: "2026-03-04", to: "2026-03-10" },
    ],
    ["empty: no date at all", "empty", null],
  ])("%s", (_, raw, expected) => {
    const [filter] = Object.values(
      DatatableToolkit.readFilters({ day: raw }, [
        {
          field: "day",
          type: "date",
          presets: [
            "expired",
            "within.30",
            "today",
            "yesterday",
            "last.7",
            "empty",
          ],
        },
      ])
    );

    if (filter?.type !== "date") throw new Error(`"${raw}" read as no date`);
    expect(DatatableToolkit.filterDateRange(filter, TODAY)).toEqual(expected);
  });
});
