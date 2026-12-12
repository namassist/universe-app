import { queryOptions } from "@tanstack/react-query";

import { api, unwrap, type ApiClient } from "@/lib/api";

/** The root of everything role: a role write invalidates this and every read below. */
export const rolesKey = ["roles"] as const;

/**
 * The list query the role list asks for: search, filters and paging, in the
 * API's own parameter names (ADR-0012). Built from the parsed URL state by
 * `toFilters` in `roles-url-state`, on the server and in the browser.
 */
export type RoleListQuery = {
  q?: string;
  scope?: string;
  inUse?: string;
  page: number;
  pageSize: number;
};

/** The paged list's key, under `rolesKey` so a role write refreshes it. */
export const roleListKey = (query: RoleListQuery) =>
  [...rolesKey, "list", query] as const;

/**
 * One page of the role list, served by the API: never every role. The query's
 * abort signal goes to the request, so a superseded search is abandoned.
 * `client` is the browser's by default; the route passes the server's, so the
 * prefetch and the screen share one key and one `queryFn`.
 */
export const rolesQueryOptions = (
  query: RoleListQuery,
  client: ApiClient = api
) =>
  queryOptions({
    queryKey: roleListKey(query),
    queryFn: ({ signal }) =>
      unwrap(client.v1.roles.get({ query, fetch: { signal } })),
  });

/**
 * One role, for the edit page: prefetched by its route with the server's
 * client. An unknown id (404) or a malformed one (422) will not change on a
 * retry, so neither is retried.
 */
export const roleDetailKey = (id: string) =>
  [...rolesKey, "detail", id] as const;

export const roleQueryOptions = (id: string, client: ApiClient = api) =>
  queryOptions({
    queryKey: roleDetailKey(id),
    queryFn: () => unwrap(client.v1.roles({ id }).get()),
    retry: (failureCount, error) => {
      const status = (error as { status?: number } | null)?.status;
      if (status === 401 || status === 403 || status === 404 || status === 422)
        return false;
      return failureCount < 2;
    },
  });

/** One row of the role list's table. */
export type RoleRow = Awaited<
  ReturnType<NonNullable<ReturnType<typeof rolesQueryOptions>["queryFn"]>>
>["rows"][number];

/**
 * The RBAC matrix's own read: every role, in creation order, whatever the list
 * above it is showing. Under `rolesKey`, so a role edit refreshes both.
 */
export const roleMatrixQueryOptions = (client: ApiClient = api) =>
  queryOptions({
    queryKey: [...rolesKey, "matrix"] as const,
    queryFn: () => unwrap(client.v1.roles.matrix.get()),
  });

/**
 * The role selection list: every role, slim, by name, readable with `view` on
 * `users` or `roles` (ADR-0012). Under `rolesKey`, so a role change refreshes it.
 */
export const roleOptionsKey = [...rolesKey, "options"] as const;

export const roleOptionsQueryOptionsFor = (client: ApiClient = api) =>
  queryOptions({
    queryKey: roleOptionsKey,
    queryFn: () => unwrap(client.v1.roles.options.get()),
  });

/** The browser's: what the screens read. The server's comes from the factory. */
export const roleOptionsQueryOptions = roleOptionsQueryOptionsFor();

export type RoleOption = Awaited<
  ReturnType<NonNullable<typeof roleOptionsQueryOptions.queryFn>>
>[number];
