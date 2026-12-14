import { Suspense } from "react";
import { dehydrate, HydrationBoundary } from "@tanstack/react-query";

import { getQueryClient } from "@/lib/query-client";
import { prefetchTickets } from "@/lib/ticket-prefetch";
import {
  ticketListState,
  type SearchParamsInput,
} from "@/lib/ticket-url-state";
import { MenuPage } from "@/components/menus/registry";

export const metadata = { title: "Tiket" };

/** Parses the URL, prefetches the requested page, renders the menu. */
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<SearchParamsInput>;
}) {
  const queryClient = getQueryClient();
  await prefetchTickets(queryClient, ticketListState.parse(await searchParams));

  return (
    <HydrationBoundary state={dehydrate(queryClient)}>
      {/* useSearchParams in the screen needs a boundary for the build. */}
      <Suspense>
        <MenuPage slug="tiket" />
      </Suspense>
    </HydrationBoundary>
  );
}
