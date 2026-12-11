import { queryOptions } from "@tanstack/react-query";

import type { MasterKind, UnitKind } from "@universe/contracts";

import { api, unwrap, type ApiClient } from "@/lib/api";

/**
 * The list query a catalogue screen asks for: search, filters and paging,
 * in the API's own parameter names (ADR-0012). Built from the parsed URL state
 * by `catalogueListState(kind).toFilters`, on the server and in the browser.
 */
export type CatalogueQuery = {
  q?: string;
  status?: string;
  description?: string;
  company?: string;
  department?: string;
  fleet?: string;
  unitKind?: string;
  page: number;
  pageSize: number;
};

/** The paged list's key. Under `["master", kind]`, so a write that invalidates the kind refreshes it. */
export const masterListKey = (kind: MasterKind, query: CatalogueQuery) =>
  ["master", kind, "list", query] as const;

/** The selection list's key. Under `["master", kind]`, so a catalogue write that invalidates the kind refreshes both. */
export const masterOptionsKey = (kind: MasterKind) =>
  ["master", kind, "options"] as const;

/** How long a selection list is reused before a refetch. */
export const CATALOGUE_STALE_TIME = 10 * 60_000;

/**
 * One page of a catalogue as its management screen reads it: inactive entries
 * included, bounded by the page, never the whole catalogue. The query's abort
 * signal goes to the request, so a superseded search is abandoned.
 *
 * `client` is the browser's by default; the route passes the server's, so the
 * prefetch and the screen share one key and one `queryFn`.
 */
export const masterListQueryOptions = (
  kind: MasterKind,
  query: CatalogueQuery,
  client: ApiClient = api
) =>
  queryOptions({
    queryKey: masterListKey(kind, query),
    queryFn: ({ signal }) =>
      unwrap(client.v1.master({ kind }).get({ query, fetch: { signal } })),
  });

/**
 * A catalogue as a picker reads it (ADR-0012, "Selection lists are not list
 * screens"): active entries only, slim, unbounded, from its own endpoint.
 * Slow-moving, so it outlives the global 30 s default; catalogue writes and
 * imports invalidate it.
 */
export const masterOptionsQueryOptions = (
  kind: MasterKind,
  client: ApiClient = api
) =>
  queryOptions({
    queryKey: masterOptionsKey(kind),
    staleTime: CATALOGUE_STALE_TIME,
    queryFn: () => unwrap(client.v1.master({ kind }).options.get()),
  });

export type MasterOption = Awaited<
  ReturnType<
    NonNullable<ReturnType<typeof masterOptionsQueryOptions>["queryFn"]>
  >
>[number];

export type MasterRecord = Awaited<
  ReturnType<NonNullable<ReturnType<typeof masterListQueryOptions>["queryFn"]>>
>["rows"][number];

/** The owner's id of a selection-list entry, for Departemen and Jabatan. */
export const optionParentId = (option: MasterOption): string =>
  option.companyId ?? option.departmentId ?? "";

/** Not every catalogue carries these; the narrowing is per kind, not per row. */
export const recordDescription = (row: MasterRecord): string =>
  "description" in row ? row.description : "";

/** Companies only — the short form the site refers to them by. */
export const recordCode = (row: MasterRecord): string =>
  "code" in row ? row.code : "";

/** Positions only — whether the allocation engine may draw from this one. */
export const recordFleetAllocation = (row: MasterRecord): boolean =>
  "fleetAllocation" in row ? row.fleetAllocation : false;

/** Unit types only — how the phone draws units of this type. */
export const recordUnitKind = (row: MasterRecord): UnitKind =>
  "unitKind" in row ? row.unitKind : "other";

/**
 * The owner's id, for the two catalogues that have one.
 *
 * One accessor rather than two, because every caller asks the same question —
 * "what does this row hang off" — and which column answers it is a detail of
 * the kind, not of the caller.
 */
export const recordParentId = (row: MasterRecord): string =>
  "companyId" in row
    ? row.companyId
    : "departmentId" in row
      ? row.departmentId
      : "";

/** Departments only: the company's name, carried on the paged row. */
export const recordCompanyName = (row: MasterRecord): string =>
  "companyName" in row ? row.companyName : "";

/** Positions only: the department's name, carried on the paged row. */
export const recordDepartmentName = (row: MasterRecord): string =>
  "departmentName" in row ? row.departmentName : "";

/** Positions only: the code of the department's company. */
export const recordCompanyCode = (row: MasterRecord): string =>
  "companyCode" in row ? row.companyCode : "";
