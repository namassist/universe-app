import { catalogueReturnTo } from "@/lib/master-url-state";
import { MasterImport } from "@/components/menus/master-import";

export const metadata = { title: "Import Departemen" };

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ returnTo?: string | string[] }>;
}) {
  const { returnTo } = await searchParams;
  return (
    <MasterImport
      target="departemen"
      returnTo={catalogueReturnTo("departemen", returnTo)}
    />
  );
}
