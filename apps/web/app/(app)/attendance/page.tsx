import { Suspense } from "react";
import { dehydrate, HydrationBoundary } from "@tanstack/react-query";

import { prefetchAttendance } from "@/lib/attendance-prefetch";
import {
  attendanceListState,
  type SearchParamsInput,
} from "@/lib/attendance-url-state";
import { getQueryClient } from "@/lib/query-client";
import { MenuPage } from "@/components/menus/registry";

export const metadata = { title: "Attendance" };

/** Parses the URL, prefetches the requested page, renders the menu. */
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<SearchParamsInput>;
}) {
  const queryClient = getQueryClient();
  await prefetchAttendance(
    queryClient,
    attendanceListState.parse(await searchParams)
  );

  return (
    <HydrationBoundary state={dehydrate(queryClient)}>
      {/* useSearchParams in the screen needs a boundary for the build. */}
      <Suspense>
        <MenuPage slug="attendance" />
      </Suspense>
    </HydrationBoundary>
  );
}
