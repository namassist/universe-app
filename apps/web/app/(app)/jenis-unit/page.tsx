import type { SearchParamsInput } from "@/lib/master-url-state";
import { CataloguePage } from "@/components/menus/master-route";

export const metadata = { title: "Jenis Unit" };

export default function Page({
  searchParams,
}: {
  searchParams: Promise<SearchParamsInput>;
}) {
  return <CataloguePage kind="jenis-unit" searchParams={searchParams} />;
}
