import type { QueryClient } from "@tanstack/react-query";

import type { MasterKind } from "@universe/contracts";

import { prefetchList } from "@/lib/list-prefetch";
import {
  catalogueListState,
  type CatalogueState,
} from "@/lib/master-url-state";
import { employeeQueryOptions } from "@/lib/queries/employees";
import {
  masterListQueryOptions,
  masterOptionsQueryOptions,
  type CatalogueQuery,
} from "@/lib/queries/master";

/** The catalogue a kind's add dialog picks its parent from. */
const PARENT_KIND: Partial<Record<MasterKind, MasterKind>> = {
  departemen: "perusahaan",
  jabatan: "departemen",
};

/**
 * What a catalogue screen paints on first load: its requested page, the
 * selection list behind its parent picker and, for a department-scoped
 * session on Jabatan, the caller's own employee record (where their
 * department comes from).
 */
export const prefetchCatalogue = (
  queryClient: QueryClient,
  kind: MasterKind,
  state: CatalogueState
): Promise<void> =>
  prefetchList(queryClient, (client) => {
    const parent = PARENT_KIND[kind];
    return [
      queryClient.prefetchQuery(
        masterListQueryOptions(
          kind,
          catalogueListState(kind).toFilters(state) as CatalogueQuery,
          client
        )
      ),
      ...(parent
        ? [queryClient.prefetchQuery(masterOptionsQueryOptions(parent, client))]
        : []),
      // A position's department is labelled with its company.
      ...(kind === "jabatan"
        ? [
            queryClient.prefetchQuery(
              masterOptionsQueryOptions("perusahaan", client)
            ),
          ]
        : []),
      ...(kind === "jabatan"
        ? [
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
          ]
        : []),
    ];
  });
