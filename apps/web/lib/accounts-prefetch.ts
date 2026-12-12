import type { QueryClient } from "@tanstack/react-query";

import { toFilters, type AccountListState } from "@/lib/accounts-url-state";
import { prefetchList } from "@/lib/list-prefetch";
import { usersQueryOptions } from "@/lib/queries/users";

/** What the account list paints on first load: its requested page. */
export const prefetchAccountList = (
  queryClient: QueryClient,
  state: AccountListState
): Promise<void> =>
  prefetchList((client) => [
    queryClient.prefetchQuery(usersQueryOptions(toFilters(state), client)),
  ]);
