import { dehydrate, HydrationBoundary } from "@tanstack/react-query";

import { getQueryClient } from "@/lib/query-client";
import { prefetchWallForm } from "@/lib/wall-form-prefetch";
import { safeReturnTo } from "@/lib/walls-form-rules";
import { WallForm } from "@/components/menus/wall-form";

export const metadata = { title: "Tambah Display Fleet" };

/**
 * Prefetches the next free ID and, on Display Fleet, the formations and unit
 * options, so the form paints filled; reads `returnTo` here, where the URL is
 * known: the form gets a safe address.
 */
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ returnTo?: string | string[] }>;
}) {
  const { returnTo } = await searchParams;
  const queryClient = getQueryClient();
  await prefetchWallForm(queryClient, "fleet");

  return (
    <HydrationBoundary state={dehydrate(queryClient)}>
      <WallForm kind="fleet" returnTo={safeReturnTo("fleet", returnTo)} />
    </HydrationBoundary>
  );
}
