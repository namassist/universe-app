import { Suspense } from "react";
import { dehydrate, HydrationBoundary } from "@tanstack/react-query";

import { getQueryClient } from "@/lib/query-client";
import { prefetchRoleList } from "@/lib/roles-prefetch";
import { parseRoleState, type SearchParamsInput } from "@/lib/roles-url-state";
import { MenuPage } from "@/components/menus/registry";

export const metadata = { title: "Role" };

/** Parses the URL, prefetches the first view and the matrix, renders the menu. */
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<SearchParamsInput>;
}) {
  const queryClient = getQueryClient();
  await prefetchRoleList(queryClient, parseRoleState(await searchParams));

  return (
    <HydrationBoundary state={dehydrate(queryClient)}>
      {/* useSearchParams in the screen needs a boundary for the build. */}
      <Suspense>
        <MenuPage slug="roles" />
      </Suspense>
    </HydrationBoundary>
  );
}
