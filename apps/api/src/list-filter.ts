/**
 * Where builders for the list endpoints the Table Toolbar filters on the
 * server (`docs/table-filter-api.md` §1.1). Each returns `undefined` when its
 * filter was not asked for, so an endpoint spreads them into one `and(...)`:
 *
 *   .where(and(scope, inFilter(...), searchFilter(...)))
 *
 * Access scope stays the first term; these only narrow it.
 *
 * One rule runs through all of them: a blank string, or an array of nothing
 * but blanks, means the parameter is absent. The query schemas
 * (`routes/list-filter.ts`) let a blank through on purpose, so the rule lives
 * in one place: here.
 */

import {
  and,
  gte,
  ilike,
  inArray,
  isNotNull,
  isNull,
  lte,
  not,
  notInArray,
  or,
  sql,
  type Column,
  type SQL,
} from "drizzle-orm";

/** A table column, or an expression such as a joined name or `sql\`t.x\``. */
export type FilterColumn = Column | SQL;

/**
 * The column as a plain expression. Drizzle's `inArray`, `gte` and kin are
 * overloaded per argument kind and will not take the union; the values are
 * ids, enum literals and `YYYY-MM-DD` strings, which need no column encoding.
 */
const expr = (col: FilterColumn): SQL => sql`${col}`;

/** `%`, `_` and the escape itself read as themselves in an ILIKE pattern. */
export const escapeLike = (value: string): string =>
  value.replace(/[\\%_]/g, (c) => `\\${c}`);

/** An ILIKE pattern matching `needle` anywhere, taken literally. */
export const containsPattern = (needle: string): string =>
  `%${escapeLike(needle)}%`;

/** The values given, blanks dropped. */
export const present = <T extends string>(
  values: readonly T[] | undefined
): T[] => (values ?? []).filter((v) => v !== "");

const filled = (value: string | undefined): string | undefined =>
  value?.trim() || undefined;

/**
 * `col IN (values)` and `col NOT IN (notValues)`, ANDed when both are given.
 * On a `nullable` column, "none of" keeps the rows with no value at all: a
 * unit with no department is not in department A, and SQL's three-valued
 * `NOT IN` would otherwise drop it.
 */
export function inFilter<T extends string>(
  col: FilterColumn,
  values: readonly T[] | undefined,
  notValues?: readonly T[],
  options: { nullable?: boolean } = {}
): SQL | undefined {
  const anyOf = present(values);
  const noneOf = present(notValues);
  const excluded = noneOf.length ? notInArray(expr(col), noneOf) : undefined;
  return and(
    anyOf.length ? inArray(expr(col), anyOf) : undefined,
    excluded && options.nullable ? or(excluded, isNull(col)) : excluded
  );
}

/** `col IS NULL` for `true`, `col IS NOT NULL` for `false`. */
export function emptyFilter(
  col: FilterColumn,
  empty: boolean | "" | undefined
): SQL | undefined {
  if (empty === undefined || empty === "") return undefined;
  return empty ? isNull(col) : isNotNull(col);
}

/**
 * The page's search box: `q` matches when any column contains it, `qNot`
 * when none does. Both case-insensitive, trimmed, and literal (`%` finds a
 * percent sign). For `qNot` a null column counts as not containing the
 * needle, so a row with no note survives "note does not contain X".
 */
export function searchFilter(
  cols: readonly FilterColumn[],
  q: string | undefined,
  qNot?: string
): SQL | undefined {
  if (!cols.length) return undefined;
  const needle = filled(q);
  const notNeedle = filled(qNot);
  return and(
    needle ? anyContains(cols, needle) : undefined,
    notNeedle
      ? not(
          anyContains(
            cols.map((col) => sql`coalesce(${col}, '')`),
            notNeedle
          )
        )
      : undefined
  );
}

/** `(c1 ILIKE p OR c2 ILIKE p …)` for a non-empty list of columns. */
const anyContains = (cols: readonly FilterColumn[], needle: string): SQL => {
  const pattern = containsPattern(needle);
  return sql`(${sql.join(
    cols.map((col) => ilike(col, pattern)),
    sql` or `
  )})`;
};

/** `from <= col <= to`, either end optional. Dates as `YYYY-MM-DD`. */
export function rangeFilter(
  col: FilterColumn,
  from: string | undefined,
  to: string | undefined
): SQL | undefined {
  const start = filled(from);
  const end = filled(to);
  return and(
    start ? gte(expr(col), start) : undefined,
    end ? lte(expr(col), end) : undefined
  );
}
