import { queryOptions } from "@tanstack/react-query";

import type { RosterCode } from "@universe/contracts";

import { api, API_URL, unwrap, type ApiClient } from "@/lib/api";

/* --------------------------------------------------------------- documents */

/**
 * The list query Roster Data asks for: the filters and paging in the API's own
 * parameter names (ADR-0012, ADR-0013), built from the parsed URL state by
 * `rosterDataQuery` on the server and in the browser. Status stays unwritten
 * at its default; the API applies it.
 */
export type RosterDataQuery = {
  department?: string;
  period?: string;
  status?: string;
  page: number;
  pageSize: number;
};

export const rosterDocumentsKey = ["roster-documents"] as const;

export const rosterDocumentsListKey = (query: RosterDataQuery) =>
  [...rosterDocumentsKey, "list", query] as const;

/**
 * One page of Roster Data, never the whole list. The route passes the server's
 * client, so the prefetch and the screen share one key and one `queryFn`.
 */
export const rosterDocumentsQueryOptions = (
  query: RosterDataQuery,
  client: ApiClient = api
) =>
  queryOptions({
    queryKey: rosterDocumentsListKey(query),
    queryFn: ({ signal }) =>
      unwrap(client.v1.roster.get({ query, fetch: { signal } })),
  });

export const rosterPeriodsKey = ["roster-periods"] as const;

/** The months that have a document in the caller's scope: Periode's choices. */
export const rosterPeriodsQueryOptions = (client: ApiClient = api) =>
  queryOptions({
    queryKey: rosterPeriodsKey,
    queryFn: () => unwrap(client.v1.roster.periods.get()),
  });

export const rosterDocumentKey = (id: string) =>
  ["roster-document", id] as const;

export const rosterDocumentQueryOptions = (
  id: string,
  client: ApiClient = api
) =>
  queryOptions({
    queryKey: rosterDocumentKey(id),
    queryFn: () => unwrap(client.v1.roster({ id }).get()),
  });

/* -------------------------------------------------------------------- grid */

/**
 * What narrows and pages a document's grid: the search, the Tanggal filter as
 * its parameter (`on.<day>` or `between.<day>,<day>`, ADR-0013) and the page.
 * Built from the URL state (`rosterDetailQuery`) on both sides. Ticket #179
 * adds Jabatan, Kode roster and Dikoreksi here.
 */
export type RosterGridQuery = {
  q?: string;
  date?: string;
  /** Jabatan, Kode roster and Dikoreksi, as `operator.value` parameters. */
  position?: string;
  code?: string;
  corrected?: string;
  page: number;
  pageSize: number;
};

export const rosterDaysKey = (id: string, query: RosterGridQuery) =>
  ["roster-days", id, query] as const;

/**
 * One page of a document's grid (API design D8). The route passes the server's
 * client, so the prefetch and the screen share one key and one `queryFn`.
 *
 * The page is a query key member rather than local state sliced out of a
 * loaded month: a month for a large department is tens of thousands of cells,
 * and the whole point of paging it on the server is not to hold it here.
 */
export const rosterDaysQueryOptions = (
  id: string,
  query: RosterGridQuery,
  client: ApiClient = api
) =>
  queryOptions({
    queryKey: rosterDaysKey(id, query),
    queryFn: ({ signal }) =>
      unwrap(client.v1.roster({ id }).days.get({ query, fetch: { signal } })),
  });

/* ---------------------------------------------------------------- in force */

export type InForceFilters = {
  /** ISO `YYYY-MM-DD`. */
  date: string;
  code?: RosterCode;
  departmentId?: string;
};

export const rosterInForceKey = (filters: InForceFilters) =>
  ["roster-in-force", filters] as const;

/** Who carries which code on one date — active documents only. */
export const rosterInForceQueryOptions = (filters: InForceFilters) =>
  queryOptions({
    queryKey: rosterInForceKey(filters),
    queryFn: () =>
      unwrap(
        api.v1.roster["in-force"].get({
          query: {
            date: filters.date,
            ...(filters.code ? { code: filters.code } : {}),
            ...(filters.departmentId
              ? { departmentId: filters.departmentId }
              : {}),
          },
        })
      ),
  });

/* ------------------------------------------------------------------- types */

export type RosterDocumentRow = Awaited<
  ReturnType<
    NonNullable<ReturnType<typeof rosterDocumentsQueryOptions>["queryFn"]>
  >
>["rows"][number];

export type RosterGridResult = Awaited<
  ReturnType<NonNullable<ReturnType<typeof rosterDaysQueryOptions>["queryFn"]>>
>;

export { API_URL };
