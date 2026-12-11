import { Suspense } from "react";
import { dehydrate, HydrationBoundary } from "@tanstack/react-query";

import type { MasterKind } from "@universe/contracts";

import { prefetchCatalogue } from "@/lib/master-prefetch";
import {
  catalogueListState,
  type SearchParamsInput,
} from "@/lib/master-url-state";
import { getQueryClient } from "@/lib/query-client";
import { MenuPage } from "@/components/menus/registry";

/**
 * A catalogue's route: parses the URL with the catalogue's list state,
 * prefetches the requested page and what its first paint needs, renders the
 * menu. The ten catalogue routes are one line each over this.
 */
export async function CataloguePage({
  kind,
  searchParams,
}: {
  kind: MasterKind;
  searchParams: Promise<SearchParamsInput>;
}) {
  const queryClient = getQueryClient();
  await prefetchCatalogue(
    queryClient,
    kind,
    catalogueListState(kind).parse(await searchParams)
  );

  return (
    <HydrationBoundary state={dehydrate(queryClient)}>
      {/* useSearchParams in the screen needs a boundary for the build. */}
      <Suspense>
        <MenuPage slug={kind} />
      </Suspense>
    </HydrationBoundary>
  );
}
