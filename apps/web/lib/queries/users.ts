import { queryOptions } from "@tanstack/react-query";

import { api, unwrap, type ApiClient } from "@/lib/api";

/**
 * The list query the account list asks for: search, filters and paging, in
 * the API's own parameter names (ADR-0012). Built from the parsed URL state by
 * `toFilters` in `accounts-url-state`, on the server and in the browser.
 */
export type UserListQuery = {
  q?: string;
  role?: string;
  status?: string;
  password?: string;
  defaultRole?: string;
  page: number;
  pageSize: number;
};

/** Every account read lives under this key, so a write refreshes them all. */
export const usersKey = ["users"] as const;

/** The paged list's key. Under `["users"]`, so an account write refreshes it. */
export const usersListKey = (query: UserListQuery) =>
  ["users", "list", query] as const;

/**
 * One page of the account list, served by the API: never every account. The
 * query's abort signal goes to the request, so a superseded search is
 * abandoned. `client` is the browser's by default; the route passes the
 * server's, so the prefetch and the screen share one key and one `queryFn`.
 */
export const usersQueryOptions = (
  query: UserListQuery,
  client: ApiClient = api
) =>
  queryOptions({
    queryKey: usersListKey(query),
    queryFn: ({ signal }) =>
      unwrap(client.v1.users.get({ query, fetch: { signal } })),
  });

/** One row of the account list's table. */
export type UserRow = Awaited<
  ReturnType<NonNullable<ReturnType<typeof usersQueryOptions>["queryFn"]>>
>["rows"][number];

/** One account's key, under `usersKey` so an account write refreshes it. */
export const userKey = (id: string) => ["users", "detail", id] as const;

/**
 * One account, for the edit page. `client` is the browser's by default; the
 * route passes the server's, so the prefetch and the form share one key and
 * one `queryFn` (ADR-0012).
 */
export const userQueryOptions = (id: string, client: ApiClient = api) =>
  queryOptions({
    queryKey: userKey(id),
    queryFn: () => unwrap(client.v1.users({ id }).get()),
  });

/** The account the form edits. */
export type AccountRecord = Awaited<
  ReturnType<NonNullable<ReturnType<typeof userQueryOptions>["queryFn"]>>
>;

/** Employees matching a typed NIK or email, for the account form (≤ 8). */
export const loadEmployeeSuggestions = (q: string) =>
  unwrap(api.v1.users["employee-suggestions"].get({ query: { q } }));

export type EmployeeSuggestion = Awaited<
  ReturnType<typeof loadEmployeeSuggestions>
>[number];
