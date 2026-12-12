import { notFound } from "next/navigation";
import { dehydrate, HydrationBoundary } from "@tanstack/react-query";

import { prefetchAccountForm } from "@/lib/account-form-prefetch";
import { safeReturnTo } from "@/lib/accounts-form-rules";
import { isStatus } from "@/lib/api";
import { userKey } from "@/lib/queries/users";
import { getQueryClient } from "@/lib/query-client";
import { AccountForm } from "@/components/menus/account-form";

export const metadata = { title: "Edit User" };

/**
 * Prefetches the account and the role selection list. An unknown id is the
 * not-found page; any other failed prefetch is dropped and the form reads the
 * account again in the browser.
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
  await prefetchAccountForm(queryClient, id);

  // The API answers an id that is no uuid with a 422, which is as unknown.
  const refused = queryClient.getQueryState(userKey(id))?.error;
  if (isStatus(refused, 404) || isStatus(refused, 422)) notFound();

  return (
    <HydrationBoundary state={dehydrate(queryClient)}>
      <AccountForm id={id} returnTo={safeReturnTo(returnTo)} />
    </HydrationBoundary>
  );
}
