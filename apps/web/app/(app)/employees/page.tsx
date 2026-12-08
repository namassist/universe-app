import { Suspense } from "react";
import { dehydrate, HydrationBoundary } from "@tanstack/react-query";

import { serverApi } from "@/lib/api";
import {
  parseRegisterState,
  toFilters,
  type SearchParamsInput,
} from "@/lib/employees-url-state";
import { employeesKey } from "@/lib/queries/employees";
import { masterKey } from "@/lib/queries/master";
import { photoSubmissionsKey } from "@/lib/queries/photo-submissions";
import { getQueryClient } from "@/lib/query-client";
import { MenuPage } from "@/components/menus/registry";

export const metadata = { title: "Karyawan" };

/**
 * The register's first page, fetched on the server so the HTML already holds
 * its rows, the department filter and (for an admin who can act on photos) the
 * waiting-photo badge.
 *
 * The URL is parsed with the same module the screen reads it with, and the key
 * is built from the same filters: a prefetch under a different key is silently
 * unused. `serverApi()` forwards the session; without it the prefetch would be
 * anonymous. A failed prefetch is not rethrown, the client queries run anyway.
 *
 * The photo queue is only asked for when the session grants manage access, so a
 * viewer triggers no forbidden request.
 */
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<SearchParamsInput>;
}) {
  const state = parseRegisterState(await searchParams);
  const queryClient = getQueryClient();
  const client = await serverApi();

  await Promise.all([
    queryClient.prefetchQuery({
      queryKey: employeesKey(toFilters(state)),
      queryFn: async () => {
        const { data, error } = await client.v1.employees.get({
          query: toFilters(state),
        });
        if (error) throw error;
        return data;
      },
    }),
    queryClient.prefetchQuery({
      queryKey: masterKey("departemen", true),
      queryFn: async () => {
        const { data, error } = await client.v1
          .master({ kind: "departemen" })
          .get({ query: { active: true } });
        if (error) throw error;
        return data;
      },
    }),
    client.v1.auth.session
      .get()
      .then(({ data }) =>
        data?.permissions.employees === "manage"
          ? queryClient.prefetchQuery({
              queryKey: photoSubmissionsKey,
              queryFn: async () => {
                const { data, error } = await client.v1.employees[
                  "photo-submissions"
                ].get({ query: {} });
                if (error) throw error;
                return data;
              },
            })
          : undefined
      )
      .catch(() => undefined),
  ]);

  return (
    <HydrationBoundary state={dehydrate(queryClient)}>
      {/* useSearchParams in the screen needs a boundary for the build. */}
      <Suspense>
        <MenuPage slug="employees" />
      </Suspense>
    </HydrationBoundary>
  );
}
