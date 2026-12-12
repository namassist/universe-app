import { dehydrate, HydrationBoundary } from "@tanstack/react-query";

import { safeReturnTo } from "@/lib/integrations-form-rules";
import { prefetchIntegrationClient } from "@/lib/integrations-prefetch";
import { getQueryClient } from "@/lib/query-client";
import { IntegrationForm } from "@/components/menus/integration-form";

export const metadata = { title: "Edit Klien Integrasi API" };

/**
 * Reads `returnTo` here, where the URL is known, and prefetches the client so
 * the form paints with its record. An unknown id is not an error here: the
 * failed prefetch is dropped and the form shows its own not-found state.
 */
export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ returnTo?: string | string[] }>;
}) {
  const { id } = await params;
  const { returnTo } = await searchParams;
  const queryClient = getQueryClient();
  await prefetchIntegrationClient(queryClient, id);

  return (
    <HydrationBoundary state={dehydrate(queryClient)}>
      <IntegrationForm id={id} returnTo={safeReturnTo(returnTo)} />
    </HydrationBoundary>
  );
}
