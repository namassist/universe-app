import { Suspense } from "react";
import { dehydrate, HydrationBoundary } from "@tanstack/react-query";

import { getQueryClient } from "@/lib/query-client";
import { prefetchWalls } from "@/lib/walls-prefetch";
import { wallListStateOf, type SearchParamsInput } from "@/lib/walls-url-state";
import { MenuPage } from "@/components/menus/registry";

export const metadata = { title: "Display Fleet" };

/** Parses the URL, prefetches the requested page, renders the menu. */
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<SearchParamsInput>;
}) {
  const queryClient = getQueryClient();
  await prefetchWalls(
    queryClient,
    "fleet",
    wallListStateOf("fleet").parse(await searchParams)
  );

  return (
    <HydrationBoundary state={dehydrate(queryClient)}>
      {/* useSearchParams in the screen needs a boundary for the build. */}
      <Suspense>
        <MenuPage slug="display-fleet" />
      </Suspense>
    </HydrationBoundary>
  );
}
