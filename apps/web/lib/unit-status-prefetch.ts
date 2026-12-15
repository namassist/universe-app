import type { QueryClient } from "@tanstack/react-query";

import { prefetchList } from "@/lib/list-prefetch";
import { unitStatusListQueryOptions } from "@/lib/queries/unit-status";
import {
  unitStatusQuery,
  type UnitStatusListState,
} from "@/lib/unit-status-url-state";

/**
 * What Status Unit paints on first load: its requested page. Its one filter's
 * choices are the contracts' own, so there is nothing to read for them.
 */
export const prefetchUnitStatus = (
  queryClient: QueryClient,
  state: UnitStatusListState
): Promise<void> =>
  prefetchList((client) => [
    queryClient.prefetchQuery(
      unitStatusListQueryOptions(unitStatusQuery(state), client)
    ),
  ]);
