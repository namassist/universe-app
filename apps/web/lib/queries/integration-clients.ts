import { queryOptions } from "@tanstack/react-query";

import { api, unwrap, type ApiClient } from "@/lib/api";

/**
 * The list query the Integrasi API screen asks for: search, Status and paging,
 * in the API's own parameter names (ADR-0012). Built from the parsed URL state
 * by `integrationsListState.toFilters`, on the server and in the browser.
 */
export type IntegrationClientsQuery = {
  q?: string;
  status?: string;
  page: number;
  pageSize: number;
};

/** The prefix every list key shares, for invalidating after a write. */
export const integrationClientsKey = ["integration-clients"] as const;

/** The paged list's key, under the shared prefix so a write refreshes it. */
export const integrationClientsListKey = (query: IntegrationClientsQuery) =>
  [...integrationClientsKey, "list", query] as const;

/**
 * One page of clients, never the whole table. The query's abort signal goes to
 * the request, so a superseded search is abandoned. `client` is the browser's
 * by default; the route passes the server's, so the prefetch and the screen
 * share one key and one `queryFn`.
 */
export const integrationClientsQueryOptions = (
  query: IntegrationClientsQuery,
  client: ApiClient = api
) =>
  queryOptions({
    queryKey: integrationClientsListKey(query),
    queryFn: ({ signal }) =>
      unwrap(
        client.v1["integration-clients"].get({ query, fetch: { signal } })
      ),
  });

export type IntegrationClientRow = Awaited<
  ReturnType<
    NonNullable<ReturnType<typeof integrationClientsQueryOptions>["queryFn"]>
  >
>["rows"][number];

/** One client's key, under the shared prefix so a write refreshes it too. */
export const integrationClientKey = (id: string) =>
  [...integrationClientsKey, "one", id] as const;

/** One client, for the edit page: never its token. */
export const integrationClientQueryOptions = (
  id: string,
  client: ApiClient = api
) =>
  queryOptions({
    queryKey: integrationClientKey(id),
    queryFn: () => unwrap(client.v1["integration-clients"]({ id }).get()),
  });

export type IntegrationClientRecord = Awaited<
  ReturnType<
    NonNullable<ReturnType<typeof integrationClientQueryOptions>["queryFn"]>
  >
>;
