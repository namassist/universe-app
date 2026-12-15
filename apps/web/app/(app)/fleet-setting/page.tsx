import { Suspense } from "react";
import { dehydrate, HydrationBoundary } from "@tanstack/react-query";

import { prefetchFleets } from "@/lib/fleets-prefetch";
import {
  fleetsListState,
  type SearchParamsInput,
} from "@/lib/fleets-url-state";
import { getQueryClient } from "@/lib/query-client";
import { MenuPage } from "@/components/menus/registry";

export const metadata = { title: "Setting Fleet" };

/** Parses the URL, prefetches the requested page, renders the menu. */
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<SearchParamsInput>;
}) {
  const queryClient = getQueryClient();
  await prefetchFleets(queryClient, fleetsListState.parse(await searchParams));

  return (
    <HydrationBoundary state={dehydrate(queryClient)}>
      {/* useSearchParams in the screen needs a boundary for the build. */}
      <Suspense>
        <MenuPage slug="fleet-setting" />
      </Suspense>
    </HydrationBoundary>
  );
}
