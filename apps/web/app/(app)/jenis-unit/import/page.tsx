import { catalogueReturnTo } from "@/lib/master-url-state";
import { MasterImport } from "@/components/menus/master-import";

export const metadata = { title: "Import Jenis Unit" };

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ returnTo?: string | string[] }>;
}) {
  const { returnTo } = await searchParams;
  return (
    <MasterImport
      target="jenis-unit"
      returnTo={catalogueReturnTo("jenis-unit", returnTo)}
    />
  );
}
