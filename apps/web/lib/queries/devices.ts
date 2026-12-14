import { queryOptions } from "@tanstack/react-query";

import type { DeviceKind } from "@universe/contracts";

import { api, unwrap, type ApiClient } from "@/lib/api";

/**
 * The list query a wall screen asks for: its kind, search, filters and paging,
 * in the API's own parameter names (ADR-0012). Built from the parsed URL state
 * by `wallsQuery`, on the server and in the browser.
 */
export type WallsQuery = {
  kind: DeviceKind;
  q?: string;
  status?: string;
  connection?: string;
  sound?: string;
  /** Display Fleet only. */
  subject?: string;
  layout?: string;
  cardLayout?: string;
  page: number;
  pageSize: number;
};

/** The prefix every list of one kind shares, for invalidating after a write. */
export const wallsKey = (kind: DeviceKind) => ["devices", kind] as const;
/** The same root, as the writes of the form and the row actions spell it. */
export const devicesKey = wallsKey;

/** The paged list's key, under its kind's root so a write refreshes it. */
export const wallsListKey = (query: WallsQuery) =>
  [...wallsKey(query.kind), "list", query] as const;

/**
 * One page of walls, never the whole table. The online state is derived from a
 * heartbeat, so the list refetches every 30 seconds; the Koneksi filter and
 * the badge are re-judged each time. The query's abort signal goes to the
 * request, so a superseded search is abandoned. `client` is the browser's by
 * default; the route passes the server's, so the prefetch and the screen share
 * one key and one `queryFn`.
 */
export const wallsQueryOptions = (query: WallsQuery, client: ApiClient = api) =>
  queryOptions({
    queryKey: wallsListKey(query),
    queryFn: ({ signal }) =>
      unwrap(client.v1.devices.get({ query, fetch: { signal } })),
    refetchInterval: 30_000,
  });

export type DeviceRow = Awaited<
  ReturnType<NonNullable<ReturnType<typeof wallsQueryOptions>["queryFn"]>>
>["rows"][number];

/**
 * The ID the add form suggests for a kind. Under the kind's root, so a created
 * wall refreshes it, and read afresh each time the form opens (never from
 * cache): an ID somebody else just took is not suggested twice.
 */
export const nextWallIdQueryOptions = (
  kind: DeviceKind,
  client: ApiClient = api
) =>
  queryOptions({
    queryKey: [...wallsKey(kind), "next-id"] as const,
    queryFn: () =>
      unwrap(client.v1.devices["next-id"].get({ query: { kind } })),
    staleTime: 0,
  });

/**
 * The units a per-unit fleet wall may be given: active and in Fleet Setting.
 * Under `fleetsKey`'s root so a Fleet Setting import refreshes it too.
 */
export const fleetUnitOptionsQueryOptions = (client: ApiClient = api) =>
  queryOptions({
    queryKey: ["fleets", "unit-options"] as const,
    queryFn: () => unwrap(client.v1.devices["fleet-units"].get()),
  });

export type FleetUnitOption = Awaited<
  ReturnType<
    NonNullable<ReturnType<typeof fleetUnitOptionsQueryOptions>["queryFn"]>
  >
>[number];

/**
 * One wall with its own running texts, for the form that edits both. An empty
 * `runTexts` is not "no data": it is the wall following the master list
 * (design D8). Its own root, so a list's key never matches it.
 */
export const deviceKey = (deviceId: string) => ["device", deviceId] as const;

export const deviceQueryOptions = (deviceId: string, client: ApiClient = api) =>
  queryOptions({
    queryKey: deviceKey(deviceId),
    queryFn: () => unwrap(client.v1.devices({ id: deviceId }).get()),
    // A form must never open on a copy older than the wall.
    staleTime: 0,
  });

export type DeviceDetail = Awaited<
  ReturnType<NonNullable<ReturnType<typeof deviceQueryOptions>["queryFn"]>>
>;
