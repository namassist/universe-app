import { queryOptions } from "@tanstack/react-query";

import type { ReportKind } from "@universe/contracts";

import { api, unwrap, type ApiClient } from "@/lib/api";

/** The departments this caller may narrow a report to — scoped by the API. */
export const reportDepartmentsQueryOptions = (client: ApiClient = api) =>
  queryOptions({
    queryKey: ["reports", "departments"] as const,
    queryFn: () => unwrap(client.v1.reports.departments.get()),
  });

/**
 * The list query a report asks for: the filters and paging in the API's own
 * parameter names (ADR-0012). Tanggal and Shift stay relative (`today`,
 * `in.now`): the API resolves them against the site's clock. Built from the
 * parsed URL state by `reportQuery`, on the server and in the browser.
 */
export type ReportQuery = {
  q?: string;
  date?: string;
  shift?: string;
  department?: string;
  position?: string;
  page: number;
  pageSize: number;
};

export const reportListKey = (kind: ReportKind, query: ReportQuery) =>
  ["reports", "list", kind, query] as const;

/**
 * One page of one report. The route passes the server's client, so the
 * prefetch and the screen share one key and one `queryFn`.
 */
export const reportQueryOptions = (
  kind: ReportKind,
  query: ReportQuery,
  client: ApiClient = api
) =>
  queryOptions({
    queryKey: reportListKey(kind, query),
    queryFn: ({ signal }) =>
      unwrap(
        client.v1.reports({ kind }).list.get({ query, fetch: { signal } })
      ),
  });
