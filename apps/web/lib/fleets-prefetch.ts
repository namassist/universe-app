import type { QueryClient } from "@tanstack/react-query";

import { fleetsQuery, type FleetsState } from "@/lib/fleets-url-state";
import { prefetchList } from "@/lib/list-prefetch";
import {
  fleetOptionsQueryOptions,
  fleetsQueryOptions,
  noFleetQueryOptions,
  spareRideQueryOptions,
} from "@/lib/queries/fleets";
import { unitOptionsQueryOptions } from "@/lib/queries/units";

/**
 * What Setting Fleet paints on first load: its requested page, the fixed
 * entries above it (no-fleet's units and the spare pool's ride), the unit
 * options that name each leader's model, and the selection list the bulk
 * delete and the dialog read.
 */
export const prefetchFleets = (
  queryClient: QueryClient,
  state: FleetsState
): Promise<void> =>
  prefetchList((client) => [
    queryClient.prefetchQuery(fleetsQueryOptions(fleetsQuery(state), client)),
    queryClient.prefetchQuery(noFleetQueryOptions(client)),
    queryClient.prefetchQuery(spareRideQueryOptions(client)),
    queryClient.prefetchQuery(unitOptionsQueryOptions(client)),
    queryClient.prefetchQuery(fleetOptionsQueryOptions(client)),
  ]);
