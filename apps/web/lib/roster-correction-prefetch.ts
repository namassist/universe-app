import type { QueryClient } from "@tanstack/react-query";

import { prefetchList } from "@/lib/list-prefetch";
import { masterOptionsQueryOptions } from "@/lib/queries/master";
import {
  rosterCorrectionCreatorsQueryOptions,
  rosterCorrectionsQueryOptions,
} from "@/lib/queries/roster-corrections";
import {
  rosterCorrectionQuery,
  type RosterCorrectionListState,
} from "@/lib/roster-correction-url-state";

/** The catalogue Departemen chooses from, read with the `roster-correction` grant. */
export const ROSTER_CORRECTION_CATALOGUES = ["departemen"] as const;

/**
 * What Koreksi Roster paints on first load: its requested page and the choices
 * of Departemen (read with the `roster-correction` grant) and Dibuat oleh.
 */
export const prefetchRosterCorrections = (
  queryClient: QueryClient,
  state: RosterCorrectionListState
): Promise<void> =>
  prefetchList((client) => [
    queryClient.prefetchQuery(
      rosterCorrectionsQueryOptions(rosterCorrectionQuery(state), client)
    ),
    ...ROSTER_CORRECTION_CATALOGUES.map((kind) =>
      queryClient.prefetchQuery(masterOptionsQueryOptions(kind, client))
    ),
    queryClient.prefetchQuery(rosterCorrectionCreatorsQueryOptions(client)),
  ]);
