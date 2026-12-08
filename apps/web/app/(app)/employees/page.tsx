import { Suspense } from "react";
import { dehydrate, HydrationBoundary } from "@tanstack/react-query";

import { prefetchEmployeesRegister } from "@/lib/employees-prefetch";
import {
  parseRegisterState,
  type SearchParamsInput,
} from "@/lib/employees-url-state";
import { getQueryClient } from "@/lib/query-client";
import { MenuPage } from "@/components/menus/registry";

export const metadata = { title: "Karyawan" };

/** Parses the URL, prefetches the first view, renders the menu. */
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<SearchParamsInput>;
}) {
  const queryClient = getQueryClient();
  await prefetchEmployeesRegister(
    queryClient,
    parseRegisterState(await searchParams)
  );

  return (
    <HydrationBoundary state={dehydrate(queryClient)}>
      {/* useSearchParams in the screen needs a boundary for the build. */}
      <Suspense>
        <MenuPage slug="employees" />
      </Suspense>
    </HydrationBoundary>
  );
}
