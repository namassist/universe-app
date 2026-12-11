import type { SearchParamsInput } from "@/lib/master-url-state";
import { CataloguePage } from "@/components/menus/master-route";

export const metadata = { title: "Departemen" };

export default function Page({
  searchParams,
}: {
  searchParams: Promise<SearchParamsInput>;
}) {
  return <CataloguePage kind="departemen" searchParams={searchParams} />;
}
