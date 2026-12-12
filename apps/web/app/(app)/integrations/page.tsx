import { Suspense } from "react";
import { dehydrate, HydrationBoundary } from "@tanstack/react-query";

import { prefetchIntegrationClients } from "@/lib/integrations-prefetch";
import {
  integrationsListState,
  type SearchParamsInput,
} from "@/lib/integrations-url-state";
import { getQueryClient } from "@/lib/query-client";
import { MenuPage } from "@/components/menus/registry";

export const metadata = { title: "Integrasi API" };

/** Parses the URL, prefetches the requested page, renders the menu. */
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<SearchParamsInput>;
}) {
  const queryClient = getQueryClient();
  await prefetchIntegrationClients(
    queryClient,
    integrationsListState.parse(await searchParams)
  );

  return (
    <HydrationBoundary state={dehydrate(queryClient)}>
      {/* useSearchParams in the screen needs a boundary for the build. */}
      <Suspense>
        <MenuPage slug="integrations" />
      </Suspense>
    </HydrationBoundary>
  );
}
