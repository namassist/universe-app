import { Suspense } from "react";
import { redirect } from "next/navigation";
import { dehydrate, HydrationBoundary } from "@tanstack/react-query";

import { isoDay } from "@/lib/leaderboard-period";
import { prefetchLeaderboard } from "@/lib/leaderboard-prefetch";
import {
  leaderboardListState,
  leaderboardRedirect,
  type SearchParamsInput,
} from "@/lib/leaderboard-url-state";
import { getQueryClient } from "@/lib/query-client";
import { MenuPage } from "@/components/menus/registry";

export const metadata = { title: "Peringkat Operator" };

/**
 * A bare address, or one whose period cannot be read, is sent to this month
 * by the server's clock, so what is copied from the address bar is always a
 * whole link. Then: parse the URL, prefetch the requested page, render.
 */
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<SearchParamsInput>;
}) {
  const params = await searchParams;
  const today = isoDay(new Date());
  const thisMonth = leaderboardRedirect(params, today);
  if (thisMonth) redirect(thisMonth);

  const queryClient = getQueryClient();
  await prefetchLeaderboard(
    queryClient,
    leaderboardListState.parse(params, today)
  );

  return (
    <HydrationBoundary state={dehydrate(queryClient)}>
      {/* useSearchParams in the screen needs a boundary for the build. */}
      <Suspense>
        <MenuPage slug="leaderboard" />
      </Suspense>
    </HydrationBoundary>
  );
}
