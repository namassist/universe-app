/**
 * Koreksi Roster's list query (spec #174, ticket #177): what a request means
 * as a where clause and an order, kept apart from the routes so a later field
 * or sort column (#180, #181) is one more case here and one more entry in the
 * contracts' declaration, and nothing else.
 *
 * Search, Tanggal, Departemen, Status, Kode baru, Kode lama and Dibuat oleh
 * all run in the database, with the page and the count. Relative values
 * (`today`) are resolved against the site's clock, never the caller's.
 */

import {
  and,
  asc,
  desc,
  gte,
  ilike,
  inArray,
  isNotNull,
  isNull,
  lte,
  notInArray,
  or,
  type SQL,
} from "drizzle-orm";
import type { PgColumn } from "drizzle-orm/pg-core";
import {
  isRosterCode,
  isRosterCorrectionStatus,
  parseFilters,
  parseSort,
  ROSTER_CORRECTION_FILTER_SPEC,
  ROSTER_CORRECTION_SORT_SPEC,
  type Filter,
  type Filters,
  type RosterCorrectionStatus,
  type Sort,
} from "@universe/contracts";

import { schema } from "../../db/index";
import { literalPattern } from "../../libs/like";
import { isUuid } from "../../libs/uuid";
import { localDate } from "../muster/service";

const fix = schema.rosterCorrections;
const emp = schema.employees;

/** The request as the query reads it. */
export type CorrectionListFilter = {
  q?: string;
  /** The parsed pills (`ROSTER_CORRECTION_FILTER_SPEC`), Status's default included. */
  filters: Filters;
  /** The column sort, or null for the default order. */
  sort: Sort | null;
  /** The site's calendar day when the request arrived: what Hari ini means. */
  today: string;
};

/** The query parameters the list reads; every one is optional text. */
export type CorrectionListQuery = { q?: string; sort?: string } & Partial<
  Record<keyof typeof ROSTER_CORRECTION_FILTER_SPEC, string>
>;

/** A request as a filter, relative values resolved at `now`. */
export function correctionFilterOf(
  query: CorrectionListQuery,
  now: Date
): CorrectionListFilter {
  return {
    q: query.q,
    filters: parseFilters(
      ROSTER_CORRECTION_FILTER_SPEC,
      (name) => query[name as keyof CorrectionListQuery]
    ),
    sort: parseSort(ROSTER_CORRECTION_SORT_SPEC, query.sort),
    today: localDate(now),
  };
}

/** The corrected days Tanggal covers, inclusive; null when it does not narrow. */
export function correctionDays(
  filter: Filter | undefined,
  today: string
): { from: string; to: string } | null {
  if (filter?.type !== "date") return null;
  switch (filter.operator) {
    case "today":
      return { from: today, to: today };
    case "on":
      return { from: filter.value, to: filter.value };
    case "between": {
      const [from, to] = filter.value.split(",");
      return from && to ? { from, to } : null;
    }
    default:
      return null;
  }
}

/**
 * The statuses Status keeps, or null when it keeps both. `in` lists what is
 * kept, `notin` what is dropped; `all` is both. A value nobody knows is the
 * default, Aktif, rather than an empty or an unfiltered list.
 */
export function correctionStatuses(
  filter: Filter | undefined
): RosterCorrectionStatus[] | null {
  if (filter?.type === "all") return null;
  if (filter?.type !== "choice") return ["active"];
  const listed = filter.values.filter(isRosterCorrectionStatus);
  if (!listed.length) return ["active"];
  const kept =
    filter.operator === "notin"
      ? (["active", "withdrawn"] as const).filter((s) => !listed.includes(s))
      : [...new Set(listed)];
  return kept.length === 2 ? null : kept;
}

/**
 * A choice pill as any of / none of `column`. Values `valid` refuses are
 * dropped and a pill left with none is ignored, so a mistyped id never reaches
 * a uuid cast. On a nullable column `empty` and `notempty` read the null, and
 * `notin` keeps the rows that hold nothing.
 */
function choiceWhere(
  column: PgColumn,
  filter: Filter | undefined,
  valid: (value: string) => boolean,
  nullable = false
): SQL | undefined {
  if (filter?.type !== "choice") return undefined;
  if (filter.operator === "empty") return isNull(column);
  if (filter.operator === "notempty") return isNotNull(column);
  const values = filter.values.filter(valid);
  if (!values.length) return undefined;
  if (filter.operator === "in") return inArray(column, values);
  return nullable
    ? or(isNull(column), notInArray(column, values))
    : notInArray(column, values);
}

/**
 * The list's where clause, over `roster_corrections` joined to the employee
 * and the creator. The caller's scope is added by the route.
 */
export function correctionWhere(filter: CorrectionListFilter): SQL | undefined {
  const { filters } = filter;
  const needle = filter.q?.trim();
  const pattern = needle ? literalPattern(needle) : null;
  const days = correctionDays(filters.date, filter.today);
  const statuses = correctionStatuses(filters.status);
  return and(
    pattern ? or(ilike(emp.nik, pattern), ilike(emp.name, pattern)) : undefined,
    days ? gte(fix.date, days.from) : undefined,
    days ? lte(fix.date, days.to) : undefined,
    choiceWhere(emp.departmentId, filters.department, isUuid),
    statuses
      ? statuses[0] === "active"
        ? isNull(fix.revokedAt)
        : isNotNull(fix.revokedAt)
      : undefined,
    choiceWhere(fix.toCode, filters.toCode, isRosterCode),
    choiceWhere(fix.fromCode, filters.fromCode, isRosterCode, true),
    choiceWhere(fix.createdBy, filters.createdBy, isUuid)
  );
}

/**
 * The list's order: the corrected day, then the time it was made, newest
 * first, or the column the reader sorted by. Ties fall back to the other
 * default key and finally the id, so equal rows never swap places.
 */
export function correctionOrder(sort: Sort | null): SQL[] {
  const dir = sort?.direction === "asc" ? asc : desc;
  switch (sort?.column) {
    case "date":
      return [dir(fix.date), desc(fix.createdAt), asc(fix.id)];
    case "createdAt":
      return [dir(fix.createdAt), desc(fix.date), asc(fix.id)];
    default:
      return [desc(fix.date), desc(fix.createdAt), asc(fix.id)];
  }
}
