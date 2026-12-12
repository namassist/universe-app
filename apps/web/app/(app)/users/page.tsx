import { Suspense } from "react";
import { dehydrate, HydrationBoundary } from "@tanstack/react-query";

import { prefetchAccountList } from "@/lib/accounts-prefetch";
import {
  parseAccountState,
  type SearchParamsInput,
} from "@/lib/accounts-url-state";
import { getQueryClient } from "@/lib/query-client";
import { MenuPage } from "@/components/menus/registry";

export const metadata = { title: "User" };

/** Parses the URL, prefetches the first view, renders the menu. */
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<SearchParamsInput>;
}) {
  const queryClient = getQueryClient();
  await prefetchAccountList(queryClient, parseAccountState(await searchParams));

  return (
    <HydrationBoundary state={dehydrate(queryClient)}>
      {/* useSearchParams in the screen needs a boundary for the build. */}
      <Suspense>
        <MenuPage slug="users" />
      </Suspense>
    </HydrationBoundary>
  );
}
