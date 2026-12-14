import { Suspense } from "react";
import { dehydrate, HydrationBoundary } from "@tanstack/react-query";

import { getQueryClient } from "@/lib/query-client";
import { prefetchRosterCorrections } from "@/lib/roster-correction-prefetch";
import {
  rosterCorrectionListState,
  type SearchParamsInput,
} from "@/lib/roster-correction-url-state";
import { MenuPage } from "@/components/menus/registry";

export const metadata = { title: "Koreksi Roster" };

/** Parses the URL, prefetches the requested page, renders the menu. */
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<SearchParamsInput>;
}) {
  const queryClient = getQueryClient();
  await prefetchRosterCorrections(
    queryClient,
    rosterCorrectionListState.parse(await searchParams)
  );

  return (
    <HydrationBoundary state={dehydrate(queryClient)}>
      {/* useSearchParams in the screen needs a boundary for the build. */}
      <Suspense>
        <MenuPage slug="roster-correction" />
      </Suspense>
    </HydrationBoundary>
  );
}
