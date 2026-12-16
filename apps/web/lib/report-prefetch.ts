import type { QueryClient } from "@tanstack/react-query";

import type { ReportKind } from "@universe/contracts";

import { prefetchList } from "@/lib/list-prefetch";
import {
  reportDepartmentsQueryOptions,
  reportQueryOptions,
} from "@/lib/queries/reports";
import { reportQuery, type ReportListState } from "@/lib/report-url-state";

/** What a report's page paints on first load: its requested page and
    Departemen's choices. */
export const prefetchReport = (
  queryClient: QueryClient,
  kind: ReportKind,
  state: ReportListState
): Promise<void> =>
  prefetchList((client) => [
    queryClient.prefetchQuery(
      reportQueryOptions(kind, reportQuery(kind, state), client)
    ),
    queryClient.prefetchQuery(reportDepartmentsQueryOptions(client)),
  ]);
