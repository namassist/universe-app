import type { QueryClient } from "@tanstack/react-query";

import { prefetchList } from "@/lib/list-prefetch";
import { roleMatrixQueryOptions, rolesQueryOptions } from "@/lib/queries/roles";
import { toFilters, type RoleListState } from "@/lib/roles-url-state";

/**
 * What the role list paints on first load: its requested page and the RBAC
 * matrix below it, which reads every role whatever the list shows.
 */
export const prefetchRoleList = (
  queryClient: QueryClient,
  state: RoleListState
): Promise<void> =>
  prefetchList((client) => [
    queryClient.prefetchQuery(rolesQueryOptions(toFilters(state), client)),
    queryClient.prefetchQuery(roleMatrixQueryOptions(client)),
  ]);
