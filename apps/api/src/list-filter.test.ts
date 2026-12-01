/**
 * The shared where builders behind the Table Toolbar's server-filtered pages
 * (`docs/table-filter-api.md` §1.1), run against Postgres rather than checked
 * as SQL text: what matters is which rows survive, nulls included.
 *
 * Every case selects from an inline `VALUES` table, so nothing is written.
 * Needs the dev Postgres:
 *   bun --env-file=.env test src/list-filter.test.ts
 */

import { describe, expect, test } from "bun:test";
import { sql, type SQL } from "drizzle-orm";

import { db } from "./db";
import {
  containsPattern,
  emptyFilter,
  escapeLike,
  inFilter,
  rangeFilter,
  searchFilter,
} from "./list-filter";

/*
 * id | dept | code      | note        | day
 * 1  | a    | DT-01     | rusak ringan | 2026-11-29
 * 2  | b    | DT-02     | null        | 2026-11-30
 * 3  | null | EX_10     | 100% siap   | 2026-12-01
 * 4  | c    | ex-11     | ''          | null
 */
const rows = sql`(values
  (1, 'a', 'DT-01', 'rusak ringan', '2026-11-29'::date),
  (2, 'b', 'DT-02', null, '2026-11-30'::date),
  (3, null, 'EX_10', '100% siap', '2026-12-01'::date),
  (4, 'c', 'ex-11', '', null)
) as t(id, dept, code, note, day)`;

const dept = sql`t.dept`;
const code = sql`t.code`;
const note = sql`t.note`;
const day = sql`t.day`;

/** The ids that pass `where`, in order; no `where` keeps every row. */
async function ids(where: SQL | undefined): Promise<number[]> {
  const result = await db.execute<{ id: number }>(
    where
      ? sql`select t.id from ${rows} where ${where} order by t.id`
      : sql`select t.id from ${rows} order by t.id`
  );
  return [...result].map((r) => Number(r.id));
}

describe("escapeLike / containsPattern", () => {
  test("escapes the three ILIKE metacharacters", () => {
    expect(escapeLike("50%_a\\b")).toBe("50\\%\\_a\\\\b");
  });

  test("wraps the escaped needle for a contains match", () => {
    expect(containsPattern("a_b")).toBe("%a\\_b%");
  });
});

describe("inFilter", () => {
  test("nothing given filters nothing", async () => {
    expect(inFilter(dept, undefined, undefined)).toBeUndefined();
    expect(inFilter(dept, [], [])).toBeUndefined();
  });

  test("blank values are absent", async () => {
    expect(inFilter(dept, [""], ["", ""])).toBeUndefined();
    expect(await ids(inFilter(dept, ["a", ""]))).toEqual([1]);
  });

  test("any of", async () => {
    expect(await ids(inFilter(dept, ["a", "c"]))).toEqual([1, 4]);
  });

  test("none of drops the null rows on a column that cannot be null", async () => {
    expect(await ids(inFilter(dept, undefined, ["a"]))).toEqual([2, 4]);
  });

  test("none of keeps the null rows on a nullable column", async () => {
    expect(
      await ids(inFilter(dept, undefined, ["a"], { nullable: true }))
    ).toEqual([2, 3, 4]);
  });

  test("any of and none of together are ANDed", async () => {
    expect(
      await ids(inFilter(dept, ["a", "b"], ["b"], { nullable: true }))
    ).toEqual([1]);
  });
});

describe("emptyFilter", () => {
  test("absent or blank filters nothing", () => {
    expect(emptyFilter(dept, undefined)).toBeUndefined();
    expect(emptyFilter(dept, "")).toBeUndefined();
  });

  test("empty", async () => {
    expect(await ids(emptyFilter(dept, true))).toEqual([3]);
  });

  test("not empty", async () => {
    expect(await ids(emptyFilter(dept, false))).toEqual([1, 2, 4]);
  });
});

describe("searchFilter", () => {
  test("blank or missing search filters nothing", () => {
    expect(searchFilter([code, note], undefined, undefined)).toBeUndefined();
    expect(searchFilter([code, note], "  ", "")).toBeUndefined();
    expect(searchFilter([], "dt", undefined)).toBeUndefined();
  });

  test("contains, case-insensitive, over any searched column", async () => {
    expect(await ids(searchFilter([code, note], "dt", undefined))).toEqual([
      1, 2,
    ]);
    expect(await ids(searchFilter([code, note], "RUSAK", undefined))).toEqual([
      1,
    ]);
  });

  test("the needle is trimmed", async () => {
    expect(await ids(searchFilter([code], "  ex-11 ", undefined))).toEqual([4]);
  });

  test("% and _ are searched for literally", async () => {
    expect(await ids(searchFilter([note], "%", undefined))).toEqual([3]);
    expect(await ids(searchFilter([code], "_", undefined))).toEqual([3]);
  });

  test("does not contain keeps rows whose searched column is null", async () => {
    expect(await ids(searchFilter([note], undefined, "rusak"))).toEqual([
      2, 3, 4,
    ]);
  });

  test("does not contain excludes a match in any searched column", async () => {
    expect(await ids(searchFilter([code, note], undefined, "siap"))).toEqual([
      1, 2, 4,
    ]);
  });

  test("contains and does not contain together are ANDed", async () => {
    expect(await ids(searchFilter([code], "dt", "02"))).toEqual([1]);
  });
});

describe("rangeFilter", () => {
  test("no ends filters nothing, blank ends are absent", () => {
    expect(rangeFilter(day, undefined, undefined)).toBeUndefined();
    expect(rangeFilter(day, "", "")).toBeUndefined();
  });

  test("both ends are inclusive", async () => {
    expect(await ids(rangeFilter(day, "2026-11-30", "2026-12-01"))).toEqual([
      2, 3,
    ]);
  });

  test("an open start", async () => {
    expect(await ids(rangeFilter(day, undefined, "2026-11-30"))).toEqual([
      1, 2,
    ]);
  });

  test("an open end", async () => {
    expect(await ids(rangeFilter(day, "2026-11-30", ""))).toEqual([2, 3]);
  });
});
