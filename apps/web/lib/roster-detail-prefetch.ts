import type { QueryClient } from "@tanstack/react-query";

import { prefetchList } from "@/lib/list-prefetch";
import { masterOptionsQueryOptions } from "@/lib/queries/master";
import {
  rosterDaysQueryOptions,
  rosterDocumentQueryOptions,
} from "@/lib/queries/roster";
import {
  forDocument,
  rosterDetailQuery,
  type RosterDetailState,
} from "@/lib/roster-detail-url-state";

/** The query keys Roster Detail reads, for a document and a state. */
export const rosterDetailKeys = (
  id: string,
  state: RosterDetailState,
  active = true
) => ({
  document: rosterDocumentQueryOptions(id).queryKey,
  days: rosterDaysQueryOptions(
    id,
    rosterDetailQuery(forDocument(state, active))
  ).queryKey,
});

/**
 * What Roster Detail paints on first load: the document and the requested
 * page of its grid, in flight together (the header and the grid are one
 * screen), and the positions Jabatan chooses from (the `roster-data` view
 * grant reads them). Nothing here rethrows; a failed prefetch leaves the query to the
 * client. No document id, nothing to read.
 */
export const prefetchRosterDetail = (
  queryClient: QueryClient,
  id: string,
  state: RosterDetailState
): Promise<void> =>
  id
    ? prefetchList((client) => [
        /* The grid is read once the document is known: an archived one reads
           without Dikoreksi, and the key must be the one the screen reads. */
        queryClient
          .fetchQuery(rosterDocumentQueryOptions(id, client))
          .then((doc) =>
            queryClient.prefetchQuery(
              rosterDaysQueryOptions(
                id,
                rosterDetailQuery(forDocument(state, doc.status === "aktif")),
                client
              )
            )
          ),
        queryClient.prefetchQuery(masterOptionsQueryOptions("jabatan", client)),
      ])
    : Promise.resolve();
