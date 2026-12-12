import { safeReturnTo } from "@/lib/roles-form-rules";
import { RoleForm } from "@/components/menus/role-form";

export const metadata = { title: "Tambah Role" };

/**
 * Reads `returnTo` here, where the URL is known: the form gets a safe address.
 * The add form needs no data of its own, so there is nothing to prefetch.
 */
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ returnTo?: string | string[] }>;
}) {
  const { returnTo } = await searchParams;
  return <RoleForm returnTo={safeReturnTo(returnTo)} />;
}
