import { redirect } from "next/navigation";

import { ftwHistoryTarget } from "@/lib/ftw-history-redirect";
import type { SearchParamsInput } from "@/lib/list-state";

/** The history page is the list now (spec #166): old links land there. */
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<SearchParamsInput>;
}) {
  redirect(ftwHistoryTarget(await searchParams));
}
