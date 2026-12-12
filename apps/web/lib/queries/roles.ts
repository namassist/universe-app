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

/**
 * The role selection list: every role, slim, by name, readable with `view` on
 * `users` or `roles` (ADR-0012). Under `rolesKey`, so a role change refreshes it.
 */
export const roleOptionsKey = [...rolesKey, "options"] as const;

export const roleOptionsQueryOptions = queryOptions({
  queryKey: roleOptionsKey,
  queryFn: () => unwrap(api.v1.roles.options.get()),
});

export type RoleOption = Awaited<
  ReturnType<NonNullable<typeof roleOptionsQueryOptions.queryFn>>
>[number];
