import type { QueryClient } from "@tanstack/react-query";

import { prefetchList } from "@/lib/list-prefetch";
import { wallsQueryOptions } from "@/lib/queries/devices";
import {
  wallsQuery,
  type WallListState,
  type WallScreenKind,
} from "@/lib/walls-url-state";

/** What a wall list paints on first load: its requested page. */
export const prefetchWalls = (
  queryClient: QueryClient,
  kind: WallScreenKind,
  state: WallListState
): Promise<void> =>
  prefetchList((client) => [
    queryClient.prefetchQuery(
      wallsQueryOptions(wallsQuery(kind, state), client)
    ),
  ]);
