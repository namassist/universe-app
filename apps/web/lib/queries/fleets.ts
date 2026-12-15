import { queryOptions } from "@tanstack/react-query";

import { api, unwrap, type ApiClient } from "@/lib/api";

export const fleetsKey = ["fleets"] as const;

/** The fleet list Fleet Setting shows: every formation with its members. */
export const fleetsQueryOptions = (client: ApiClient = api) =>
  queryOptions({
    queryKey: fleetsKey,
    queryFn: () => unwrap(client.v1.fleets.get()),
  });

export type FleetRow = Awaited<
  ReturnType<NonNullable<ReturnType<typeof fleetsQueryOptions>["queryFn"]>>
>[number];

/**
 * Every formation, slim: the selection list behind the pickers (ADR-0012), so
 * that none of them depends on the fleet list. Under `fleetsKey`, so whatever
 * invalidates the list refreshes it too.
 */
export const fleetOptionsQueryOptions = (client: ApiClient = api) =>
  queryOptions({
    queryKey: ["fleets", "options"] as const,
    queryFn: () => unwrap(client.v1.fleets.options.get()),
  });

export const noFleetKey = ["fleets", "no-fleet"] as const;

/**
 * The no-fleet entry — every active unit that belongs to no formation.
 *
 * Its own query rather than a row in the list above, because it is not a
 * fleet: no digger, no area, no bus, and nothing to disband. Read-only, and
 * there is no mutation to pair with it: membership is derived from the
 * formations, so the only way to change it is to change a fleet. Fleet Setting
 * pins it above the formations to show what allocation leaves out.
 */
export const noFleetQueryOptions = () =>
  queryOptions({
    queryKey: noFleetKey,
    queryFn: () => unwrap(api.v1.fleets["no-fleet"].get()),
  });

/**
 * The spare pool's ride — buses and area — as the last import set it
 * (2026-09-15). Under `fleetsKey`, so an import's invalidation refreshes it.
 */
export const spareRideQueryOptions = () =>
  queryOptions({
    queryKey: ["fleets", "spare-ride"] as const,
    queryFn: () => unwrap(api.v1.fleets["spare-ride"].get()),
  });
