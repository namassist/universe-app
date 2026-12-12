import { accountReturnTo } from "@/lib/accounts-url-state";
import { AccountImport } from "@/components/menus/um-users-import";

export const metadata = { title: "Import Akun" };

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ returnTo?: string | string[] }>;
}) {
  const { returnTo } = await searchParams;
  return <AccountImport returnTo={accountReturnTo(returnTo)} />;
}
