import { safeReturnTo } from "@/lib/fleets-form-rules";
import { FleetImport } from "@/components/menus/fleet-setting-import";

export const metadata = { title: "Import Fleet" };

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ returnTo?: string | string[] }>;
}) {
  const { returnTo } = await searchParams;
  return <FleetImport returnTo={safeReturnTo(returnTo)} />;
}
