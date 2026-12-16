import { Suspense } from "react";
import { notFound } from "next/navigation";
import { dehydrate, HydrationBoundary } from "@tanstack/react-query";

import { isReportKind } from "@universe/contracts";

import { getQueryClient } from "@/lib/query-client";
import { prefetchReport } from "@/lib/report-prefetch";
import {
  reportListState,
  type SearchParamsInput,
} from "@/lib/report-url-state";
import { ReportSheetMenu } from "@/components/menus/report-sheet";

export const metadata = { title: "Laporan" };

/** Parses the URL, prefetches the requested page, renders the report. */
export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ kind: string }>;
  searchParams: Promise<SearchParamsInput>;
}) {
  const { kind } = await params;
  if (!isReportKind(kind)) notFound();

  const queryClient = getQueryClient();
  await prefetchReport(
    queryClient,
    kind,
    reportListState(kind).parse(await searchParams)
  );

  return (
    <HydrationBoundary state={dehydrate(queryClient)}>
      {/* useSearchParams in the screen needs a boundary for the build. */}
      <Suspense>
        <ReportSheetMenu key={kind} kind={kind} />
      </Suspense>
    </HydrationBoundary>
  );
}
