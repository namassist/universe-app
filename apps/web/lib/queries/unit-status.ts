import { queryOptions } from "@tanstack/react-query";

import { api, isStatus, unwrap, type ApiClient } from "@/lib/api";

/**
 * The list query Status Unit asks for: search, the filters, the sort and paging
 * in the API's own parameter names (ADR-0012). Built from the parsed URL state by
 * `unitStatusQuery`, on the server and in the browser.
 */
export type UnitStatusListQuery = {
  q?: string;
  status?: string;
  type?: string;
  class?: string;
  role?: string;
  sort?: string;
  page: number;
  pageSize: number;
};

/** The root of every unit status read, for a status change to invalidate. */
export const unitStatusKey = ["unit-status"] as const;

export const unitStatusListKey = (query: UnitStatusListQuery) =>
  [...unitStatusKey, "list", query] as const;

/**
 * One page of the active units with their status, and the counts of the whole
 * filtered set. The route passes the server's client, so the prefetch and the
 * screen share one key and one `queryFn`.
 */
export const unitStatusListQueryOptions = (
  query: UnitStatusListQuery,
  client: ApiClient = api
) =>
  queryOptions({
    queryKey: unitStatusListKey(query),
    queryFn: ({ signal }) =>
      unwrap(client.v1["unit-status"].list.get({ query, fetch: { signal } })),
  });

/** One unit's routes. A code is free text, sent as one path segment. */
export const unitRoute = (client: ApiClient, code: string) =>
  client.v1["unit-status"]({ code: encodeURIComponent(code) });

/* An unknown or inactive unit answers 404, which no retry changes. */
const retryUnlessUnknown = (failureCount: number, error: unknown) =>
  !isStatus(error, 404) && failureCount < 2;

export const unitStatusUnitKey = (code: string) =>
  [...unitStatusKey, code, "unit"] as const;

/** One active unit in the list's row shape: the history drawer's header. */
export const unitStatusUnitQueryOptions = (
  code: string,
  client: ApiClient = api
) =>
  queryOptions({
    queryKey: unitStatusUnitKey(code),
    queryFn: ({ signal }) =>
      unwrap(unitRoute(client, code).get({ fetch: { signal } })),
    retry: retryUnlessUnknown,
  });

export const unitStatusHistoryKey = (code: string) =>
  [...unitStatusKey, code, "history"] as const;

export const unitStatusHistoryQueryOptions = (
  code: string,
  client: ApiClient = api
) =>
  queryOptions({
    queryKey: unitStatusHistoryKey(code),
    queryFn: ({ signal }) =>
      unwrap(unitRoute(client, code).history.get({ fetch: { signal } })),
    retry: retryUnlessUnknown,
  });

export type UnitStatusList = Awaited<
  ReturnType<
    NonNullable<ReturnType<typeof unitStatusListQueryOptions>["queryFn"]>
  >
>;
export type UnitStatusRow = UnitStatusList["rows"][number];

export type UnitStatusHistoryRow = Awaited<
  ReturnType<
    NonNullable<ReturnType<typeof unitStatusHistoryQueryOptions>["queryFn"]>
  >
>[number];
