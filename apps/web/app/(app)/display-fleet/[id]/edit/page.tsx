import { notFound } from "next/navigation";
import { dehydrate, HydrationBoundary } from "@tanstack/react-query";

import { isStatus } from "@/lib/api";
import { deviceKey, type DeviceDetail } from "@/lib/queries/devices";
import { getQueryClient } from "@/lib/query-client";
import { prefetchWallForm } from "@/lib/wall-form-prefetch";
import { safeReturnTo } from "@/lib/walls-form-rules";
import { WallForm } from "@/components/menus/wall-form";

export const metadata = { title: "Edit Display Fleet" };

/**
 * Prefetches the wall with its running texts and, on Display Fleet, the
 * formations and unit options. An unknown id, and a wall of the other menu, are
 * the not-found page; any other failed prefetch is dropped and the form reads
 * the wall again in the browser.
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
  await prefetchWallForm(queryClient, "fleet", id);

  const state = queryClient.getQueryState<DeviceDetail>(deviceKey(id));
  if (
    isStatus(state?.error, 404) ||
    (state?.data && state.data.kind !== "fleet")
  )
    notFound();

  return (
    <HydrationBoundary state={dehydrate(queryClient)}>
      <WallForm
        kind="fleet"
        id={id}
        returnTo={safeReturnTo("fleet", returnTo)}
      />
    </HydrationBoundary>
  );
}
