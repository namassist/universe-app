import type { QueryClient } from "@tanstack/react-query";

import { serverApi, type ApiClient } from "@/lib/api";
import {
  deviceQueryOptions,
  fleetUnitOptionsQueryOptions,
  nextWallIdQueryOptions,
} from "@/lib/queries/devices";
import { fleetOptionsQueryOptions } from "@/lib/queries/fleets";
import type { WallScreenKind } from "@/lib/walls-url-state";

/**
 * Fills `queryClient` with the reads the add and edit wall pages paint on
 * first load, through `client`: the wall with its running texts on edit, the
 * suggested ID on add, and on Display Fleet the formations and the unit
 * options behind its pickers. Display Attendance has nothing to pick.
 *
 * They are the form's own query options, called with the given client, so key
 * and `queryFn` cannot drift (ADR-0012). `retry: false`: an unknown id (404)
 * would otherwise hold the render for the retry backoff. Nothing here
 * rethrows: a failed prefetch leaves the query pending and the client runs it
 * again.
 */
export async function prefetchWallFormWith(
  queryClient: QueryClient,
  client: ApiClient,
  kind: WallScreenKind,
  id?: string
): Promise<void> {
  await Promise.all([
    id
      ? queryClient.prefetchQuery({
          ...deviceQueryOptions(id, client),
          retry: false,
        })
      : queryClient.prefetchQuery({
          ...nextWallIdQueryOptions(kind, client),
          retry: false,
        }),
    kind === "fleet"
      ? queryClient.prefetchQuery({
          ...fleetOptionsQueryOptions(client),
          retry: false,
        })
      : undefined,
    kind === "fleet"
      ? queryClient.prefetchQuery({
          ...fleetUnitOptionsQueryOptions(client),
          retry: false,
        })
      : undefined,
  ]);
}

/** The same for the route: the server's client, which forwards the cookies. */
export async function prefetchWallForm(
  queryClient: QueryClient,
  kind: WallScreenKind,
  id?: string
): Promise<void> {
  await prefetchWallFormWith(queryClient, await serverApi(), kind, id);
}
