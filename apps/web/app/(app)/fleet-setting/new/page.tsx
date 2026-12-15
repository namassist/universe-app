import { dehydrate, HydrationBoundary } from "@tanstack/react-query";

import { prefetchFleetForm } from "@/lib/fleets-form-prefetch";
import { safeReturnTo } from "@/lib/fleets-form-rules";
import { getQueryClient } from "@/lib/query-client";
import { FleetForm } from "@/components/menus/fleet-form";

export const metadata = { title: "Tambah Fleet" };

/**
 * Prefetches what the pickers offer so the form paints filled, and reads
 * `returnTo` here, where the URL is known: the form gets a safe address.
 */
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ returnTo?: string | string[] }>;
}) {
  const { returnTo } = await searchParams;
  const queryClient = getQueryClient();
  await prefetchFleetForm(queryClient);

  return (
    <HydrationBoundary state={dehydrate(queryClient)}>
      <FleetForm returnTo={safeReturnTo(returnTo)} />
    </HydrationBoundary>
  );
}
