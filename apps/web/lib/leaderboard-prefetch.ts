import type { QueryClient } from "@tanstack/react-query";

import {
  leaderboardQuery,
  type LeaderboardListState,
} from "@/lib/leaderboard-url-state";
import { prefetchList } from "@/lib/list-prefetch";
import {
  leaderboardDepartmentsQueryOptions,
  leaderboardQueryOptions,
} from "@/lib/queries/leaderboard";

/** What Peringkat Operator paints on first load: its requested page and
    Departemen's choices. */
export const prefetchLeaderboard = (
  queryClient: QueryClient,
  state: LeaderboardListState
): Promise<void> =>
  prefetchList((client) => [
    queryClient.prefetchQuery(
      leaderboardQueryOptions(leaderboardQuery(state), client)
    ),
    queryClient.prefetchQuery(leaderboardDepartmentsQueryOptions(client)),
  ]);
