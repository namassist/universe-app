import { dehydrate, HydrationBoundary } from "@tanstack/react-query";

import { prefetchEmployeeForm } from "@/lib/employee-form-prefetch";
import { safeReturnTo } from "@/lib/employees-form-rules";
import { isPhotoFailed } from "@/lib/employees-photo-handoff";
import { getQueryClient } from "@/lib/query-client";
import { EmployeeForm } from "@/components/menus/employees-form";

export const metadata = { title: "Edit Karyawan" };

/**
 * Prefetches the record and the catalogues. An unknown NIK is not an error
 * here: the failed prefetch is dropped and the form shows its own not-found
 * state.
 */
export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ nik: string }>;
  searchParams: Promise<{
    returnTo?: string | string[];
    photo?: string | string[];
  }>;
}) {
  const { nik } = await params;
  const { returnTo, photo } = await searchParams;
  const queryClient = getQueryClient();
  await prefetchEmployeeForm(queryClient, nik);

  return (
    <HydrationBoundary state={dehydrate(queryClient)}>
      <EmployeeForm
        nik={nik}
        returnTo={safeReturnTo(returnTo)}
        photoFailed={isPhotoFailed(photo)}
      />
    </HydrationBoundary>
  );
}
