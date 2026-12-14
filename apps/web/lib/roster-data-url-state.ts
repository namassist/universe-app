import {
  DEFAULT_PAGE_SIZE,
  PAGE_SIZES,
  ROSTER_FILTER_SPEC,
  type PageSize,
} from "@universe/contracts";

import { createListState, type ListState } from "@/lib/list-state";
import type { RosterDataQuery } from "@/lib/queries/roster";

export type { SearchParamsInput } from "@/lib/list-state";

export type RosterDataListState = ListState<PageSize>;

export const ROSTER_DATA_PATH = "/roster-data";

/**
 * Roster Data's URL state: the shared list state over Departemen, Periode and
 * Status (ADR-0012, ADR-0013). Status is always applied, so the bare path is
 * "the active documents"; `status=all` is the explicit every status. There is
 * no search and no sort: the order is fixed by the API. The screen and the
 * route's prefetch both read the URL through it, which is what keeps their
 * query keys equal.
 */
export const rosterDataListState = createListState<PageSize>({
  spec: ROSTER_FILTER_SPEC,
  defaultPageSize: DEFAULT_PAGE_SIZE,
  pageSizes: PAGE_SIZES,
});

/** The list query of a state. Both sides build their key from this. */
export const rosterDataQuery = (
  state: RosterDataListState
): RosterDataQuery => {
  // A `q` typed into the URL by hand means nothing here: the list has no search.
  const query: Record<string, unknown> = rosterDataListState.toFilters(state);
  delete query.q;
  return query as RosterDataQuery;
};

/**
 * A document's grid, carrying the list as it stands so Kembali can return to
 * it (the grid's own page reads `returnTo` through `safeReturnPath`).
 */
export const rosterDetailHref = (id: string, listUrl: string): string =>
  `${ROSTER_DATA_PATH}/detail?p=${encodeURIComponent(id)}&returnTo=${encodeURIComponent(listUrl)}`;
