/**
 * Where clauses for the ADR-0013 filter kinds, shared by the list endpoints
 * that adopt the grammar after the register: a parsed filter in, an optional
 * clause out. A filter of the wrong type, or one left with no usable value, is
 * ignored (`undefined`), like any malformed parameter.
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
  type SQL,
} from "drizzle-orm";
import type { PgColumn } from "drizzle-orm/pg-core";

import type { Filter } from "@universe/contracts";
import { DatatableToolkit, type DateRange } from "@utils";

import { literalExact, literalPattern } from "./like";

/** A text filter on `column`: case-insensitive, `%` and `_` meaning themselves. */
export function textWhere(
  column: PgColumn,
  filter: Filter | undefined
): SQL | undefined {
  if (filter?.type !== "text") return undefined;
  switch (filter.operator) {
    case "contains":
      return ilike(column, literalPattern(filter.value));
    case "notcontains":
      return not(ilike(column, literalPattern(filter.value)));
    case "eq":
      return ilike(column, literalExact(filter.value));
  }
}

/**
 * A date filter on a `date` column, presets resolved against `today` (the
 * site's date) through `DatatableToolkit.filterDateRange`; `empty` reads the
 * null. Not for a timestamp column, whose day is a range of instants.
 */
export function dateWhere(
  column: PgColumn,
  filter: Filter | undefined,
  today: string
): SQL | undefined {
  if (filter?.type !== "date") return undefined;
  const range: DateRange | null = DatatableToolkit.filterDateRange(
    filter,
    today
  );
  if (!range) return isNull(column);
  return and(
    range.from === undefined ? undefined : gte(column, range.from),
    range.to === undefined ? undefined : lte(column, range.to)
  );
}

/**
 * A choice filter as any of / none of `column`. Values `valid` refuses are
 * dropped and a filter left with none is ignored, so a mistyped id never
 * reaches a uuid or enum cast. On a `nullable` column `empty` and `notempty`
 * read the null, and `notin` keeps the rows that hold nothing.
 */
export function choiceWhere(
  column: PgColumn,
  filter: Filter | undefined,
  valid: (value: string) => boolean,
  nullable = false
): SQL | undefined {
  if (filter?.type !== "choice") return undefined;
  if (nullable && filter.operator === "empty") return isNull(column);
  if (nullable && filter.operator === "notempty") return isNotNull(column);
  if (filter.operator !== "in" && filter.operator !== "notin") return undefined;
  const values = filter.values.filter(valid);
  if (!values.length) return undefined;
  if (filter.operator === "in") return inArray(column, values);
  return nullable
    ? or(isNull(column), notInArray(column, values))
    : notInArray(column, values);
}

/**
 * A two-valued choice over a boolean `condition` (a column or an expression).
 * Listing both values means no narrowing; `notin` of one is the other.
 */
export function flagWhere<V extends string>(
  condition: SQL | PgColumn,
  filter: Filter | undefined,
  valid: (value: string) => value is V,
  isTrue: (value: V) => boolean
): SQL | undefined {
  if (filter?.type !== "choice") return undefined;
  if (filter.operator !== "in" && filter.operator !== "notin") return undefined;
  const listed = filter.values.filter(valid);
  if (!listed.length) return undefined;
  const wanted = new Set(listed.map(isTrue));
  const keep = [true, false].filter((flag) =>
    filter.operator === "in" ? wanted.has(flag) : !wanted.has(flag)
  );
  if (keep.length === 2) return undefined;
  if (!keep.length) return sql`false`;
  return keep[0] ? sql`${condition}` : sql`not ${condition}`;
}

/**
 * A choice filter as any of / none of over a column of a hand-written SQL
 * statement, named by `predicate` (`v.department_id = $1`), for the lists that
 * read one `UNION ALL` view instead of a table (Monitoring FTW, Attendance).
 * Values `valid` refuses are dropped and a filter left with none is ignored.
 * `none of` keeps the rows the predicate cannot answer for (a person the
 * register does not hold, a no-show with no machine), and `empty` / `notempty`
 * read `isEmpty` on a nullable field.
 */
export function choiceClause(
  filter: Filter | undefined,
  valid: (value: string) => boolean,
  predicate: (value: string) => SQL,
  isEmpty?: SQL
): SQL | undefined {
  if (filter?.type !== "choice") return undefined;
  if (isEmpty && filter.operator === "empty") return isEmpty;
  if (isEmpty && filter.operator === "notempty") return sql`not (${isEmpty})`;
  if (filter.operator !== "in" && filter.operator !== "notin") return undefined;
  const values = filter.values.filter(valid);
  if (!values.length) return undefined;
  const any = sql`(${sql.join(values.map(predicate), sql` or `)})`;
  return filter.operator === "in" ? any : sql`not coalesce(${any}, false)`;
}

/** Whether a value is one of a closed list, as the type guard a pill's values pass through. */
export const oneOf =
  <T extends string>(list: readonly T[]) =>
  (value: string): value is T =>
    (list as readonly string[]).includes(value);

/** A register id column of a view, matched as text. */
export const idIn = (column: string) => (value: string) =>
  sql`${sql.raw(column)} = ${value}`;
