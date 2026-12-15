import { Suspense } from "react";
import { dehydrate, HydrationBoundary } from "@tanstack/react-query";

import { getQueryClient } from "@/lib/query-client";
import { prefetchUnitStatus } from "@/lib/unit-status-prefetch";
import {
  unitStatusListState,
  type SearchParamsInput,
} from "@/lib/unit-status-url-state";
import { MenuPage } from "@/components/menus/registry";

export const metadata = { title: "Status Unit" };

/** Parses the URL, prefetches the first view, renders the menu. */
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<SearchParamsInput>;
}) {
  const queryClient = getQueryClient();
  await prefetchUnitStatus(
    queryClient,
    unitStatusListState.parse(await searchParams)
  );

  return (
    <HydrationBoundary state={dehydrate(queryClient)}>
      {/* useSearchParams in the screen needs a boundary for the build. */}
      <Suspense>
        <MenuPage slug="unit-status" />
      </Suspense>
    </HydrationBoundary>
  );
}
