import { dehydrate, HydrationBoundary } from "@tanstack/react-query";

import { prefetchEmployeeForm } from "@/lib/employee-form-prefetch";
import { safeReturnTo } from "@/lib/employees-form-rules";
import { getQueryClient } from "@/lib/query-client";
import { EmployeeForm } from "@/components/menus/employees-form";

export const metadata = { title: "Tambah Karyawan" };

/**
 * Prefetches the form's catalogues so it paints with its dropdowns filled, and
 * reads `returnTo` here, where the URL is known: the form gets a safe address.
 */
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ returnTo?: string | string[] }>;
}) {
  const { returnTo } = await searchParams;
  const queryClient = getQueryClient();
  await prefetchEmployeeForm(queryClient);

  return (
    <HydrationBoundary state={dehydrate(queryClient)}>
      <EmployeeForm returnTo={safeReturnTo(returnTo)} />
    </HydrationBoundary>
  );
}
