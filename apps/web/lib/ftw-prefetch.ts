import type { QueryClient } from "@tanstack/react-query";

import { ftwQuery, type FtwListState } from "@/lib/ftw-url-state";
import { prefetchList } from "@/lib/list-prefetch";
import { masterOptionsQueryOptions } from "@/lib/queries/master";
import { ftwQueryOptions } from "@/lib/queries/readiness";

/** The catalogues Departemen, Jabatan and Mess choose from, read with the `fit-to-work` grant. */
export const FTW_CATALOGUES = ["departemen", "jabatan", "mess"] as const;

/** What Monitoring FTW paints on first load: its requested page and the filters' choices. */
export const prefetchFtw = (
  queryClient: QueryClient,
  state: FtwListState
): Promise<void> =>
  prefetchList((client) => [
    queryClient.prefetchQuery(ftwQueryOptions(ftwQuery(state), client)),
    ...FTW_CATALOGUES.map((kind) =>
      queryClient.prefetchQuery(masterOptionsQueryOptions(kind, client))
    ),
  ]);
