import type { QueryClient } from "@tanstack/react-query";

import { serverApi } from "@/lib/api";
import { employeeQueryOptions } from "@/lib/queries/employees";
import { masterOptionsQueryOptions } from "@/lib/queries/master";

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
  // Every prefetch below is `retry: false`: an unknown NIK (404) would
  // otherwise hold the render for the retry backoff, and the client runs a
  // failed query again anyway.
  await Promise.all([
    queryClient.prefetchQuery({
      ...masterOptionsQueryOptions("perusahaan", client),
      retry: false,
    }),
    queryClient.prefetchQuery({
      ...masterOptionsQueryOptions("departemen", client),
      retry: false,
    }),
    queryClient.prefetchQuery({
      ...masterOptionsQueryOptions("jabatan", client),
      retry: false,
    }),
    queryClient.prefetchQuery({
      ...masterOptionsQueryOptions("mess", client),
      retry: false,
    }),
    queryClient.prefetchQuery({
      ...masterOptionsQueryOptions("simper", client),
      retry: false,
    }),
    queryClient.prefetchQuery({
      ...masterOptionsQueryOptions("kode-simper", client),
      retry: false,
    }),
    nik
      ? queryClient.prefetchQuery({
          ...employeeQueryOptions(nik, client),
          retry: false,
        })
      : undefined,
    client.v1.auth.session
      .get()
      .then(({ data }) => {
        const principal = data?.principal;
        return principal?.kind === "user" &&
          principal.scope !== "all" &&
          principal.nik
          ? queryClient.prefetchQuery({
              ...employeeQueryOptions(principal.nik, client),
              retry: false,
            })
          : undefined;
      })
      .catch(() => undefined),
  ]);
}
