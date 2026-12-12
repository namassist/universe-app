import { dehydrate, HydrationBoundary } from "@tanstack/react-query";

import { getQueryClient } from "@/lib/query-client";
import { prefetchRoleForm } from "@/lib/role-form-prefetch";
import { safeReturnTo } from "@/lib/roles-form-rules";
import { RoleForm } from "@/components/menus/role-form";

export const metadata = { title: "Edit Role" };

/**
 * Prefetches the role. An unknown id is not an error here: the failed prefetch
 * is dropped and the form shows the not-found page.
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
  await prefetchRoleForm(queryClient, id);

  return (
    <HydrationBoundary state={dehydrate(queryClient)}>
      <RoleForm id={id} returnTo={safeReturnTo(returnTo)} />
    </HydrationBoundary>
  );
}
