import { Suspense } from "react";
import { dehydrate, HydrationBoundary } from "@tanstack/react-query";

import { getQueryClient } from "@/lib/query-client";
import { siteToday } from "@/lib/roster-correction-form-rules";
import { prefetchRosterDetail } from "@/lib/roster-detail-prefetch";
import {
  parseRosterDetail,
  type SearchParamsInput,
} from "@/lib/roster-detail-url-state";
import { RosterDetail } from "@/components/menus/roster-detail";

export const metadata = { title: "Detail Roster" };

/** Parses the URL, prefetches the document and the requested grid page, renders the screen. */
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<SearchParamsInput>;
}) {
  const queryClient = getQueryClient();
  const { id, state } = parseRosterDetail(await searchParams);
  await prefetchRosterDetail(queryClient, id, state);

  return (
    <HydrationBoundary state={dehydrate(queryClient)}>
      {/* useSearchParams in the screen needs a boundary for the build. */}
      <Suspense>
        <RosterDetail today={siteToday(new Date())} />
      </Suspense>
    </HydrationBoundary>
  );
}
