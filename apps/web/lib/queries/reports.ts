import { queryOptions } from "@tanstack/react-query";

import { REPORT_TODAY_ONLY, type ReportKind } from "@universe/contracts";

import { api, unwrap } from "@/lib/api";
import type { Filter } from "@/lib/table-filter";
import { filtersToQuery, type QuerySpecs } from "@/lib/table-filter-query";

/** The departments this caller may narrow a report to — scoped by the API. */
export const reportDepartmentsQueryOptions = () =>
  queryOptions({
    queryKey: ["reports", "departments"] as const,
    queryFn: () => unwrap(api.v1.reports.departments.get()),
  });

/**
 * A report's query as the API takes it (`apps/api/docs/table-filter-api.md`
 * §2.7): the date and shift it is computed for, then the departments and
 * positions it is narrowed to, by id.
 */
export type ReportQuery = NonNullable<
  NonNullable<
    Parameters<ReturnType<(typeof api.v1)["reports"]>["get"]>[0]
  >["query"]
>;

/** Which API parameter each toolbar field speaks. */
const REPORT_QUERY: QuerySpecs = {
  date: { kind: "day", param: "date" },
  shift: {
    kind: "pair",
    param: "shift",
    values: { day: "day", night: "night" },
  },
  department: { kind: "list", param: "department", uuid: true },
  position: { kind: "list", param: "position", uuid: true },
};

/**
 * What a report is asked with — the report and its export alike.
 *
 * A today-only report sends no date and no shift (owner, 2026-10-30): the API
 * reads today by its own clock and refuses any other day, so a date carried
 * over from another report must not reach it. The position is Final
 * Validation's alone (owner, 2026-10-11), so one left in the URL from it
 * cannot narrow another report silently.
 */
export function reportQuery(
  kind: ReportKind,
  filters: readonly Filter[]
): ReportQuery {
  const todayOnly = REPORT_TODAY_ONLY[kind];
  const sent = filters.filter(
    (f) =>
      !(todayOnly && (f.key === "date" || f.key === "shift")) &&
      !(kind !== "final-validation" && f.key === "position")
  );
  /* A single-choice shift never asks for "none of both", so this is never
     the impossible query. */
  return (filtersToQuery(sent, REPORT_QUERY) ?? {}) as ReportQuery;
}

/**
 * One report. Keyed by `day` as well as the query: a today-only report sends
 * no date, but its rows are still one day's, and a page left open past
 * midnight must ask again rather than show yesterday's from the cache.
 */
export const reportQueryOptions = (
  kind: ReportKind,
  query: ReportQuery,
  day: string
) =>
  queryOptions({
    queryKey: ["reports", kind, day, query] as const,
    queryFn: () => unwrap(api.v1.reports({ kind }).get({ query })),
  });
