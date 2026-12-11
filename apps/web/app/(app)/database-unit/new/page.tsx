import { dehydrate, HydrationBoundary } from "@tanstack/react-query";

import { getQueryClient } from "@/lib/query-client";
import { prefetchUnitForm } from "@/lib/unit-form-prefetch";
import { safeReturnTo } from "@/lib/units-form-rules";
import { UnitForm } from "@/components/menus/unit-form";

export const metadata = { title: "Tambah Unit" };

/**
 * Prefetches the form's catalogues so it paints with its pickers filled, and
 * reads `returnTo` here, where the URL is known: the form gets a safe address.
 */
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ returnTo?: string | string[] }>;
}) {
  const { returnTo } = await searchParams;
  const queryClient = getQueryClient();
  await prefetchUnitForm(queryClient);

  return (
    <HydrationBoundary state={dehydrate(queryClient)}>
      <UnitForm returnTo={safeReturnTo(returnTo)} />
    </HydrationBoundary>
  );
}
