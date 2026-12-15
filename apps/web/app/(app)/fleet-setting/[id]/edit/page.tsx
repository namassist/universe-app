import { notFound } from "next/navigation";
import { dehydrate, HydrationBoundary } from "@tanstack/react-query";

import { isStatus } from "@/lib/api";
import { prefetchFleetForm } from "@/lib/fleets-form-prefetch";
import { safeReturnTo } from "@/lib/fleets-form-rules";
import { fleetQueryOptions } from "@/lib/queries/fleets";
import { getQueryClient } from "@/lib/query-client";
import { FleetForm } from "@/components/menus/fleet-form";

export const metadata = { title: "Edit Fleet" };

/**
 * Prefetches the formation and what the pickers offer. A disbanded or unknown
 * id is the not-found page; any other failed prefetch is dropped and the form
 * reads the formation again in the browser.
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
  await prefetchFleetForm(queryClient, id);

  // The API answers an id that is no uuid with a 422, which is as unknown.
  const refused = queryClient.getQueryState(
    fleetQueryOptions(id).queryKey
  )?.error;
  if (isStatus(refused, 404) || isStatus(refused, 422)) notFound();

  return (
    <HydrationBoundary state={dehydrate(queryClient)}>
      <FleetForm id={id} returnTo={safeReturnTo(returnTo)} />
    </HydrationBoundary>
  );
}
