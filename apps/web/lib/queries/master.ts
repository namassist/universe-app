import { queryOptions } from "@tanstack/react-query";

import type { MasterKind, UnitKind } from "@universe/contracts";

import { api, unwrap, type ApiClient } from "@/lib/api";

export const masterKey = (kind: MasterKind) => ["master", kind, "all"] as const;

/** The selection list's key. Under `["master", kind]`, so a catalogue write that invalidates the kind refreshes both. */
export const masterOptionsKey = (kind: MasterKind) =>
  ["master", kind, "options"] as const;

/** How long a selection list is reused before a refetch. */
export const CATALOGUE_STALE_TIME = 10 * 60_000;

/** The catalogue as its management screen reads it: every entry, inactive included. */
export const masterQueryOptions = (kind: MasterKind, client: ApiClient = api) =>
  queryOptions({
    queryKey: masterKey(kind),
    queryFn: () => unwrap(client.v1.master({ kind }).get({ query: {} })),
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
  ReturnType<NonNullable<ReturnType<typeof masterQueryOptions>["queryFn"]>>
>[number];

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
