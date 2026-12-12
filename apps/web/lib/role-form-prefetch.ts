import type { QueryClient } from "@tanstack/react-query";

import { serverApi } from "@/lib/api";
import { roleQueryOptions } from "@/lib/queries/roles";

/**
 * Fills `queryClient` with what the edit role form paints on first load: the
 * role itself. The add form needs nothing. Server only (it forwards the
 * request's cookies).
 *
 * The query is the form's own query options, called with the server's client,
 * so key and `queryFn` cannot drift (ADR-0012). `retry: false`: an unknown id
 * (404) would otherwise hold the render for the retry backoff. Nothing here
 * rethrows: a failed prefetch leaves the query to the client, which shows the
 * not-found page.
 */
export async function prefetchRoleForm(
  queryClient: QueryClient,
  id: string
): Promise<void> {
  const client = await serverApi();
  await queryClient.prefetchQuery({
    ...roleQueryOptions(id, client),
    retry: false,
  });
}
