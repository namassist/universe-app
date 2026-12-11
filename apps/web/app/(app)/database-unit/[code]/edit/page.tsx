import { dehydrate, HydrationBoundary } from "@tanstack/react-query";

import { getQueryClient } from "@/lib/query-client";
import { prefetchUnitForm } from "@/lib/unit-form-prefetch";
import { safeReturnTo } from "@/lib/units-form-rules";
import { UnitForm } from "@/components/menus/unit-form";

export const metadata = { title: "Edit Unit" };

/**
 * Prefetches the unit and the catalogues. An unknown code is not an error
 * here: the failed prefetch is dropped and the form shows its own not-found
 * state.
 */
export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ code: string }>;
  searchParams: Promise<{ returnTo?: string | string[] }>;
}) {
  const { code: raw } = await params;
  const { returnTo } = await searchParams;
  const code = decodeURIComponent(raw);
  const queryClient = getQueryClient();
  await prefetchUnitForm(queryClient, code);

  return (
    <HydrationBoundary state={dehydrate(queryClient)}>
      <UnitForm code={code} returnTo={safeReturnTo(returnTo)} />
    </HydrationBoundary>
  );
}
