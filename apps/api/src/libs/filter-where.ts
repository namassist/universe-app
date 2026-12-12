/**
 * Where clauses for the ADR-0013 filter kinds, shared by the list endpoints
 * that adopt the grammar after the register: a parsed filter in, an optional
 * clause out. A filter of the wrong type, or one left with no usable value, is
 * ignored (`undefined`), like any malformed parameter.
 */

import {
  inArray,
  isNotNull,
  isNull,
  notInArray,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import type { PgColumn } from "drizzle-orm/pg-core";

import type { Filter } from "@universe/contracts";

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
