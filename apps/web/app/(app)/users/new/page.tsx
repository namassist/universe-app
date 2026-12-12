import { dehydrate, HydrationBoundary } from "@tanstack/react-query";

import { prefetchAccountForm } from "@/lib/account-form-prefetch";
import { safeReturnTo } from "@/lib/accounts-form-rules";
import { getQueryClient } from "@/lib/query-client";
import { AccountForm } from "@/components/menus/account-form";

export const metadata = { title: "Tambah User" };

/**
 * Prefetches the role selection list so the checklist paints filled, and reads
 * `returnTo` here, where the URL is known: the form gets a safe address.
 */
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ returnTo?: string | string[] }>;
}) {
  const { returnTo } = await searchParams;
  const queryClient = getQueryClient();
  await prefetchAccountForm(queryClient);

  return (
    <HydrationBoundary state={dehydrate(queryClient)}>
      <AccountForm returnTo={safeReturnTo(returnTo)} />
    </HydrationBoundary>
  );
}
