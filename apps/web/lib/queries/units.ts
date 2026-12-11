import { queryOptions } from "@tanstack/react-query";

import { api, unwrap, type ApiClient } from "@/lib/api";

/**
 * The list query the register asks for: search, filters and paging, in the
 * API's own parameter names (ADR-0012). Built from the parsed URL state by
 * `toFilters` in `units-url-state`, on the server and in the browser.
 */
export type UnitListQuery = {
  q?: string;
  class?: string;
  type?: string;
  model?: string;
  brand?: string;
  simperCode?: string;
  department?: string;
  status?: string;
  ftw?: string;
  engineBrand?: string;
  description?: string;
  page: number;
  pageSize: number;
};

/** The paged list's key. Under `["units"]`, so a unit write refreshes it. */
export const unitsKey = (query: UnitListQuery) =>
  ["units", "list", query] as const;

/**
 * One page of the register, served by the API: never the whole registry. The
 * query's abort signal goes to the request, so a superseded search is
 * abandoned. `client` is the browser's by default; the route passes the
 * server's, so the prefetch and the screen share one key and one `queryFn`.
 */
export const unitsQueryOptions = (
  query: UnitListQuery,
  client: ApiClient = api
) =>
  queryOptions({
    queryKey: unitsKey(query),
    queryFn: ({ signal }) =>
      unwrap(client.v1.units.get({ query, fetch: { signal } })),
  });

export const unitKey = (code: string) => ["unit", code] as const;

export const unitQueryOptions = (code: string, client: ApiClient = api) =>
  queryOptions({
    queryKey: unitKey(code),
    queryFn: () => unwrap(client.v1.units({ code }).get()),
  });

/** One row of the register's table. */
export type UnitRow = Awaited<
  ReturnType<NonNullable<ReturnType<typeof unitsQueryOptions>["queryFn"]>>
>["rows"][number];

/**
 * The unit selection list: every active unit, slim, unpaged. Fleet Setting's
 * pickers read it, so paging the register truncates none of them. Keyed under
 * `units` so every unit write that invalidates `["units"]` refreshes it.
 */
export const unitOptionsQueryOptions = (client: ApiClient = api) =>
  queryOptions({
    queryKey: ["units", "options"] as const,
    queryFn: () => unwrap(client.v1.units.options.get()),
    staleTime: 10 * 60_000,
  });

export type UnitOption = Awaited<
  ReturnType<NonNullable<ReturnType<typeof unitOptionsQueryOptions>["queryFn"]>>
>[number];
