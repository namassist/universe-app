import type { QueryClient } from "@tanstack/react-query";

import { serverApi, type ApiClient } from "@/lib/api";
import {
  fleetOptionsQueryOptions,
  fleetQueryOptions,
} from "@/lib/queries/fleets";
import { unitOptionsQueryOptions } from "@/lib/queries/units";

/**
 * Fills `queryClient` with what the add and edit fleet pages paint on first
 * load, through `client`: the unit options behind the pickers, every formation
 * (for the units already held) and, on edit, the formation itself.
 *
 * They are the form's own query options, called with the given client, so key
 * and `queryFn` cannot drift (ADR-0012). `retry: false`: a disbanded id (404)
 * would otherwise hold the render for the retry backoff. Nothing here
 * rethrows: a failed prefetch leaves the query pending and the client runs it
 * again.
 */
export async function prefetchFleetFormWith(
  queryClient: QueryClient,
  client: ApiClient,
  id?: string
): Promise<void> {
  await Promise.all([
    queryClient.prefetchQuery({
      ...unitOptionsQueryOptions(client),
      retry: false,
    }),
    queryClient.prefetchQuery({
      ...fleetOptionsQueryOptions(client),
      retry: false,
    }),
    id
      ? queryClient.prefetchQuery({
          ...fleetQueryOptions(id, client),
          retry: false,
        })
      : undefined,
  ]);
}

/** The same for the route: the server's client, which forwards the cookies. */
export async function prefetchFleetForm(
  queryClient: QueryClient,
  id?: string
): Promise<void> {
  await prefetchFleetFormWith(queryClient, await serverApi(), id);
}
