import type { QueryClient } from "@tanstack/react-query";

import type { ApiClient } from "@/lib/api";
import { prefetchList } from "@/lib/list-prefetch";
import {
  unitStatusHistoryQueryOptions,
  unitStatusListQueryOptions,
  unitStatusUnitQueryOptions,
} from "@/lib/queries/unit-status";
import {
  unitStatusQuery,
  type UnitStatusListState,
} from "@/lib/unit-status-url-state";

/**
 * Fills `queryClient` with what Status Unit paints on first load, through
 * `client`: its requested page and, when the URL names a unit, the drawer's
 * unit and history. The one filter's choices are the contracts' own, so there
 * is nothing to read for them.
 */
export async function prefetchUnitStatusWith(
  queryClient: QueryClient,
  client: ApiClient,
  state: UnitStatusListState
): Promise<void> {
  const { unit } = state;
  /* `retry: false`: an unknown code (404) would otherwise hold the render for
     the retry backoff. */
  await Promise.all([
    queryClient.prefetchQuery(
      unitStatusListQueryOptions(unitStatusQuery(state), client)
    ),
    unit
      ? queryClient.prefetchQuery({
          ...unitStatusUnitQueryOptions(unit, client),
          retry: false,
        })
      : undefined,
    unit
      ? queryClient.prefetchQuery({
          ...unitStatusHistoryQueryOptions(unit, client),
          retry: false,
        })
      : undefined,
  ]);
}

/** The same for the route: the server's client, which forwards the cookies. */
export const prefetchUnitStatus = (
  queryClient: QueryClient,
  state: UnitStatusListState
): Promise<void> =>
  prefetchList((client) => [
    prefetchUnitStatusWith(queryClient, client, state),
  ]);
