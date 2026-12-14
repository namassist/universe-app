import type { QueryClient } from "@tanstack/react-query";

import { prefetchList } from "@/lib/list-prefetch";
import { masterOptionsQueryOptions } from "@/lib/queries/master";
import {
  rosterDocumentsQueryOptions,
  rosterPeriodsQueryOptions,
} from "@/lib/queries/roster";
import {
  rosterDataQuery,
  type RosterDataListState,
} from "@/lib/roster-data-url-state";

/** The catalogue Departemen chooses from, read with the `roster-data` grant. */
export const ROSTER_DATA_CATALOGUES = ["departemen"] as const;

/** What Roster Data paints on first load: its requested page and the filters' choices. */
export const prefetchRosterData = (
  queryClient: QueryClient,
  state: RosterDataListState
): Promise<void> =>
  prefetchList((client) => [
    queryClient.prefetchQuery(
      rosterDocumentsQueryOptions(rosterDataQuery(state), client)
    ),
    queryClient.prefetchQuery(rosterPeriodsQueryOptions(client)),
    ...ROSTER_DATA_CATALOGUES.map((kind) =>
      queryClient.prefetchQuery(masterOptionsQueryOptions(kind, client))
    ),
  ]);
