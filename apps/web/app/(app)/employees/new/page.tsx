import { dehydrate, HydrationBoundary } from "@tanstack/react-query";

import { prefetchEmployeeForm } from "@/lib/employee-form-prefetch";
import { getQueryClient } from "@/lib/query-client";
import { EmployeeForm } from "@/components/menus/employees-form";

export const metadata = { title: "Tambah Karyawan" };

/** Prefetches the form's catalogues so it paints with its dropdowns filled. */
export default async function Page() {
  const queryClient = getQueryClient();
  await prefetchEmployeeForm(queryClient);

  return (
    <HydrationBoundary state={dehydrate(queryClient)}>
      <EmployeeForm />
    </HydrationBoundary>
  );
}
