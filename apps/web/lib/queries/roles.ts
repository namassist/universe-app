import { queryOptions } from "@tanstack/react-query";

import { api, unwrap } from "@/lib/api";

export const rolesKey = ["roles"] as const;

export const rolesQueryOptions = queryOptions({
  queryKey: rolesKey,
  queryFn: () => unwrap(api.v1.roles.get()),
});

export type RoleRow = Awaited<
  ReturnType<NonNullable<typeof rolesQueryOptions.queryFn>>
>[number];

/**
 * The RBAC matrix's own read: every role, in creation order, whatever the list
 * above it is showing. Under `rolesKey`, so a role edit refreshes both.
 */
export const roleMatrixQueryOptions = queryOptions({
  queryKey: [...rolesKey, "matrix"] as const,
  queryFn: () => unwrap(api.v1.roles.matrix.get()),
});
