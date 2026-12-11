import type { QueryClient } from "@tanstack/react-query";

import { toFilters, type RegisterState } from "@/lib/employees-url-state";
import { prefetchList } from "@/lib/list-prefetch";
import { employeesQueryOptions } from "@/lib/queries/employees";
import { masterOptionsQueryOptions } from "@/lib/queries/master";
import { photoSubmissionsQueryOptions } from "@/lib/queries/photo-submissions";

/**
 * What the register paints on first load: its page, the active departments,
 * positions and SIMPER categories and, for a session that may act on photos,
 * the waiting queue. The photo queue is only asked for when the session grants
 * manage access, so a viewer triggers no forbidden request.
 */
export const prefetchEmployeesRegister = (
  queryClient: QueryClient,
  state: RegisterState
): Promise<void> =>
  prefetchList(queryClient, (client) => [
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
