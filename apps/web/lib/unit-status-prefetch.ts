import type { QueryClient } from "@tanstack/react-query";

import { prefetchList } from "@/lib/list-prefetch";
import { masterOptionsQueryOptions } from "@/lib/queries/master";
import { unitStatusListQueryOptions } from "@/lib/queries/unit-status";
import {
  unitStatusQuery,
  type UnitStatusListState,
} from "@/lib/unit-status-url-state";

/** The catalogues Jenis and Kelas choose from, read with the `unit-status` grant. */
export const UNIT_STATUS_CATALOGUES = ["jenis-unit", "kelas-unit"] as const;

/** What Status Unit paints on first load: its requested page and the filters' choices. */
export const prefetchUnitStatus = (
  queryClient: QueryClient,
  state: UnitStatusListState
): Promise<void> =>
  prefetchList((client) => [
    queryClient.prefetchQuery(
      unitStatusListQueryOptions(unitStatusQuery(state), client)
    ),
    ...UNIT_STATUS_CATALOGUES.map((kind) =>
      queryClient.prefetchQuery(masterOptionsQueryOptions(kind, client))
    ),
  ]);
