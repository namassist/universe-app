import { Suspense } from "react";
import { dehydrate, HydrationBoundary } from "@tanstack/react-query";

import { getQueryClient } from "@/lib/query-client";
import { prefetchRosterData } from "@/lib/roster-data-prefetch";
import {
  rosterDataListState,
  type SearchParamsInput,
} from "@/lib/roster-data-url-state";
import { MenuPage } from "@/components/menus/registry";

export const metadata = { title: "Data Roster" };

/** Parses the URL, prefetches the requested page, renders the menu. */
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<SearchParamsInput>;
}) {
  const queryClient = getQueryClient();
  await prefetchRosterData(
    queryClient,
    rosterDataListState.parse(await searchParams)
  );

  return (
    <HydrationBoundary state={dehydrate(queryClient)}>
      {/* useSearchParams in the screen needs a boundary for the build. */}
      <Suspense>
        <MenuPage slug="roster-data" />
      </Suspense>
    </HydrationBoundary>
  );
}
