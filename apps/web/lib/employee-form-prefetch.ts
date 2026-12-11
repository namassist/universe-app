import type { QueryClient } from "@tanstack/react-query";

import { serverApi } from "@/lib/api";
import { employeeQueryOptions } from "@/lib/queries/employees";
import { masterQueryOptions } from "@/lib/queries/master";

/**
 * Fills `queryClient` with what the add and edit employee form paints on first
 * load: the six active catalogues behind its dropdowns, the edited employee's
 * record (edit only) and, for a department-scoped session, the caller's own
 * record, which is where Company and Department come from. Server only (it
 * forwards the request's cookies).
 *
 * The queries are the form's own query options, called with the server's
 * client, so key and `queryFn` cannot drift (ADR-0012). Nothing here rethrows:
 * a failed prefetch leaves the query pending and the client runs it again.
 */
export async function prefetchEmployeeForm(
  queryClient: QueryClient,
  nik?: string
): Promise<void> {
  const client = await serverApi();
  await Promise.all([
    queryClient.prefetchQuery(masterQueryOptions("perusahaan", true, client)),
    queryClient.prefetchQuery(masterQueryOptions("departemen", true, client)),
    queryClient.prefetchQuery(masterQueryOptions("jabatan", true, client)),
    queryClient.prefetchQuery(masterQueryOptions("mess", true, client)),
    queryClient.prefetchQuery(masterQueryOptions("simper", true, client)),
    queryClient.prefetchQuery(masterQueryOptions("kode-simper", true, client)),
    nik
      ? queryClient.prefetchQuery(employeeQueryOptions(nik, client))
      : undefined,
    client.v1.auth.session
      .get()
      .then(({ data }) => {
        const principal = data?.principal;
        return principal?.kind === "user" &&
          principal.scope !== "all" &&
          principal.nik
          ? queryClient.prefetchQuery(
              employeeQueryOptions(principal.nik, client)
            )
          : undefined;
      })
      .catch(() => undefined),
  ]);
}
