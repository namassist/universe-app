import { queryOptions } from "@tanstack/react-query";

import type { RosterCode, RosterDocumentStatus } from "@universe/contracts";

import { api, API_URL, unwrap, type ApiClient } from "@/lib/api";

/* --------------------------------------------------------------- documents */

export type RosterFilters = {
  q?: string;
  /** A department id. */
  departmentId?: string;
  /** `YYYY-MM`. */
  month?: string;
  status?: RosterDocumentStatus;
};

export const rosterDocumentsKey = (filters: RosterFilters = {}) =>
  ["roster-documents", filters] as const;

/**
 * Search and every filter are served by the API, never applied to a full list
 * in the browser.
 *
 * The same reasoning as the employee register, one size larger: the search has
 * to reach the joined department and uploader names, which the client holds
 * only as rendered text — and a year of uploads across a dozen departments is
 * not a list worth shipping whole to filter three rows out of.
 */
export const rosterDocumentsQueryOptions = (filters: RosterFilters = {}) =>
  queryOptions({
    queryKey: rosterDocumentsKey(filters),
    queryFn: () =>
      unwrap(
        api.v1.roster.get({
          query: {
            ...(filters.q ? { q: filters.q } : {}),
            ...(filters.departmentId
              ? { departmentId: filters.departmentId }
              : {}),
            ...(filters.month ? { month: filters.month } : {}),
            ...(filters.status ? { status: filters.status } : {}),
          },
        })
      ),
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
>[number];

export type RosterGridResult = Awaited<
  ReturnType<NonNullable<ReturnType<typeof rosterDaysQueryOptions>["queryFn"]>>
>;

export { API_URL };
