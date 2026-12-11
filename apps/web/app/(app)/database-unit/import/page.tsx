import { unitReturnTo } from "@/lib/units-url-state";
import { MasterImport } from "@/components/menus/master-import";

export const metadata = { title: "Import Database Unit" };

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ returnTo?: string | string[] }>;
}) {
  const { returnTo } = await searchParams;
  return (
    <MasterImport target="database-unit" returnTo={unitReturnTo(returnTo)} />
  );
}
