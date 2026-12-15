import {
  DEFAULT_PAGE_SIZE,
  FLEET_FILTER_SPEC,
  PAGE_SIZES,
  type PageSize,
} from "@universe/contracts";

import { createListState, type ListState } from "@/lib/list-state";
import type { FleetsQuery } from "@/lib/queries/fleets";

export type { SearchParamsInput } from "@/lib/list-state";

export type FleetsState = ListState<PageSize>;

/** The list's own path, which its add, edit and import pages return to. */
export const FLEETS_PATH = "/fleet-setting";

/**
 * The Setting Fleet list's URL state: the shared list state configured with
 * its filter spec (ADR-0012). The screen and the route's prefetch both read
 * the URL through it, which is what keeps their query keys equal.
 */
export const fleetsListState = createListState<PageSize>({
  spec: FLEET_FILTER_SPEC,
  defaultPageSize: DEFAULT_PAGE_SIZE,
  pageSizes: PAGE_SIZES,
});

/** The list query's filters. Both sides build their key from this. */
export const fleetsQuery = (state: FleetsState): FleetsQuery =>
  fleetsListState.toFilters(state) as FleetsQuery;

/**
 * Whether a search or a filter narrows the list. The fixed entries above the
 * formations are no formation, so they show only while nothing does.
 */
export const fleetsNarrowed = (state: FleetsState): boolean =>
  state.q !== "" || Object.keys(state.filters).length > 0;
