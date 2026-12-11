import type { QueryClient } from "@tanstack/react-query";

import { serverApi } from "@/lib/api";

type ServerClient = Awaited<ReturnType<typeof serverApi>>;

/**
 * Fills `queryClient` with what a list screen paints on first load: its
 * requested page and its first-paint companions (ADR-0012). Server only (the
 * client forwards the request's cookies).
 *
 * `queries` receives the server's client and returns the prefetches, each built
 * from the screen's own query options so key and `queryFn` cannot drift from
 * the client side: a prefetch under a different key is silently unused.
 * Nothing here rethrows: a failed prefetch leaves the query pending and the
 * client runs it again.
 */
export async function prefetchList(
  queryClient: QueryClient,
  queries: (client: ServerClient) => Promise<unknown>[]
): Promise<void> {
  try {
    await Promise.all(queries(await serverApi()));
  } catch {
    // The client query runs instead.
  }
}
