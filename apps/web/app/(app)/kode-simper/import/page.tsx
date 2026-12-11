import { catalogueReturnTo } from "@/lib/master-url-state";
import { MasterImport } from "@/components/menus/master-import";

export const metadata = { title: "Import Kode SIMPER" };

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ returnTo?: string | string[] }>;
}) {
  const { returnTo } = await searchParams;
  return (
    <MasterImport
      target="kode-simper"
      returnTo={catalogueReturnTo("kode-simper", returnTo)}
    />
  );
}
