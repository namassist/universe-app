import { Suspense } from "react";
import { dehydrate, HydrationBoundary } from "@tanstack/react-query";

import { getQueryClient } from "@/lib/query-client";
import { prefetchWalls } from "@/lib/walls-prefetch";
import { wallListStateOf, type SearchParamsInput } from "@/lib/walls-url-state";
import { MenuPage } from "@/components/menus/registry";

export const metadata = { title: "Display Attendance" };

/** Parses the URL, prefetches the requested page, renders the menu. */
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<SearchParamsInput>;
}) {
  const queryClient = getQueryClient();
  await prefetchWalls(
    queryClient,
    "att",
    wallListStateOf("att").parse(await searchParams)
  );

  return (
    <HydrationBoundary state={dehydrate(queryClient)}>
      {/* useSearchParams in the screen needs a boundary for the build. */}
      <Suspense>
        <MenuPage slug="display-attendance" />
      </Suspense>
    </HydrationBoundary>
  );
}
