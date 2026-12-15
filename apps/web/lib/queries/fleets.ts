import { queryOptions } from "@tanstack/react-query";

import { api, unwrap, type ApiClient } from "@/lib/api";

/**
 * The list query the Setting Fleet screen asks for: search, Status, Angkutan
 * and paging, in the API's own parameter names (ADR-0012). Built from the parsed URL state
 * by `fleetsQuery`, on the server and in the browser.
 */
export type FleetsQuery = {
  q?: string;
  status?: string;
  transport?: string;
  page: number;
  pageSize: number;
};

/** The prefix every fleet read shares, for invalidating after a write. */
export const fleetsKey = ["fleets"] as const;

/**
 * One page of formations with their members, never all of them. The query's
 * abort signal goes to the request, so a superseded search is abandoned.
 * `client` is the browser's by default; the route passes the server's, so the
 * prefetch and the screen share one key and one `queryFn`.
 */
export const fleetsQueryOptions = (
  query: FleetsQuery,
  client: ApiClient = api
) =>
  queryOptions({
    queryKey: [...fleetsKey, "list", query] as const,
    queryFn: ({ signal }) =>
      unwrap(client.v1.fleets.get({ query, fetch: { signal } })),
  });

export type FleetRow = Awaited<
  ReturnType<NonNullable<ReturnType<typeof fleetsQueryOptions>["queryFn"]>>
>["rows"][number];

/**
 * Every formation, slim: the selection list behind the pickers (ADR-0012), so
 * that none of them depends on the fleet list. Under `fleetsKey`, so whatever
 * invalidates the list refreshes it too.
 */
export const fleetOptionsQueryOptions = (client: ApiClient = api) =>
  queryOptions({
    queryKey: [...fleetsKey, "options"] as const,
    queryFn: () => unwrap(client.v1.fleets.options.get()),
  });

/**
 * One formation in the list's row shape, for its edit page. Under `fleetsKey`,
 * so a save or a disbanding refreshes it.
 */
export const fleetQueryOptions = (id: string, client: ApiClient = api) =>
  queryOptions({
    queryKey: [...fleetsKey, "detail", id] as const,
    queryFn: () => unwrap(client.v1.fleets({ id }).get()),
  });

export const noFleetKey = [...fleetsKey, "no-fleet"] as const;

/**
 * The no-fleet entry — every active unit that belongs to no formation.
 *
 * Its own query rather than a row in the list above, because it is not a
 * fleet: no digger, no area, no bus, and nothing to disband. Read-only, and
 * there is no mutation to pair with it: membership is derived from the
 * formations, so the only way to change it is to change a fleet. Fleet Setting
 * pins it above the formations to show what allocation leaves out.
 */
export const noFleetQueryOptions = (client: ApiClient = api) =>
  queryOptions({
    queryKey: noFleetKey,
    queryFn: () => unwrap(client.v1.fleets["no-fleet"].get()),
  });

/**
 * The spare pool's ride — buses and area — as the last import set it
 * (2026-09-15). Under `fleetsKey`, so an import's invalidation refreshes it.
 */
export const spareRideQueryOptions = (client: ApiClient = api) =>
  queryOptions({
    queryKey: [...fleetsKey, "spare-ride"] as const,
    queryFn: () => unwrap(client.v1.fleets["spare-ride"].get()),
  });
