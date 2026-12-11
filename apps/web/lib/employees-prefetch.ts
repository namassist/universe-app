import type { QueryClient } from "@tanstack/react-query";

import { serverApi } from "@/lib/api";
import { toFilters, type RegisterState } from "@/lib/employees-url-state";
import { employeesQueryOptions } from "@/lib/queries/employees";
import { masterOptionsQueryOptions } from "@/lib/queries/master";
import { photoSubmissionsQueryOptions } from "@/lib/queries/photo-submissions";

/**
 * Fills `queryClient` with what the register paints on first load: its page,
 * the active departments, positions and SIMPER categories and, for a session that may act on photos, the waiting
 * queue. Server only (it forwards the request's cookies).
 *
 * The queries are the screen's own query options, called with the server's
 * client, so key and `queryFn` cannot drift from the client side: a prefetch
 * under a different key is silently unused. The photo queue is only asked for
 * when the session grants manage access, so a viewer triggers no forbidden
 * request. Nothing here rethrows: a failed prefetch leaves the query pending
 * and the client runs it again.
 */
export async function prefetchEmployeesRegister(
  queryClient: QueryClient,
  state: RegisterState
): Promise<void> {
  const client = await serverApi();
  await Promise.all([
    queryClient.prefetchQuery(employeesQueryOptions(toFilters(state), client)),
    queryClient.prefetchQuery(masterOptionsQueryOptions("departemen", client)),
    // The Jabatan and Kategori SIMPER filters' options.
    queryClient.prefetchQuery(masterOptionsQueryOptions("jabatan", client)),
    queryClient.prefetchQuery(masterOptionsQueryOptions("simper", client)),
    queryClient.prefetchQuery(masterOptionsQueryOptions("kode-simper", client)),
    client.v1.auth.session
      .get()
      .then(({ data }) =>
        data?.permissions.employees === "manage"
          ? queryClient.prefetchQuery(
              photoSubmissionsQueryOptions(true, client)
            )
          : undefined
      )
      .catch(() => undefined),
  ]);
}
