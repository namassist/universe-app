import type { QueryClient } from "@tanstack/react-query";

import { serverApi, type ApiClient } from "@/lib/api";
import { roleOptionsQueryOptionsFor } from "@/lib/queries/roles";
import { userQueryOptions } from "@/lib/queries/users";

/**
 * Fills `queryClient` with the reads the add and edit account form paints on
 * first load: the role selection list behind its checklist and, on edit, the
 * account itself, through `client`.
 *
 * They are the form's own query options, called with the given client, so key
 * and `queryFn` cannot drift (ADR-0012). `retry: false`: an unknown id (404)
 * would otherwise hold the render for the retry backoff. Nothing here
 * rethrows: a failed prefetch leaves the query pending and the client runs it
 * again.
 */
export async function prefetchAccountFormWith(
  queryClient: QueryClient,
  client: ApiClient,
  id?: string
): Promise<void> {
  await Promise.all([
    queryClient.prefetchQuery({
      ...roleOptionsQueryOptionsFor(client),
      retry: false,
    }),
    id
      ? queryClient.prefetchQuery({
          ...userQueryOptions(id, client),
          retry: false,
        })
      : undefined,
  ]);
}

/** The same for the route: the server's client, which forwards the cookies. */
export async function prefetchAccountForm(
  queryClient: QueryClient,
  id?: string
): Promise<void> {
  await prefetchAccountFormWith(queryClient, await serverApi(), id);
}
