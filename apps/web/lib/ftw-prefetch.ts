import type { QueryClient } from "@tanstack/react-query";

import { ftwQuery, type FtwListState } from "@/lib/ftw-url-state";
import { prefetchList } from "@/lib/list-prefetch";
import { ftwQueryOptions } from "@/lib/queries/readiness";

/** What Monitoring FTW paints on first load: its requested page. */
export const prefetchFtw = (
  queryClient: QueryClient,
  state: FtwListState
): Promise<void> =>
  prefetchList((client) => [
    queryClient.prefetchQuery(ftwQueryOptions(ftwQuery(state), client)),
  ]);
