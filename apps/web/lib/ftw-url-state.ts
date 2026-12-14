import {
  DEFAULT_PAGE_SIZE,
  FTW_FILTER_SPEC,
  FTW_SORT_SPEC,
  PAGE_SIZES,
  type PageSize,
} from "@universe/contracts";

import { createListState, type ListState } from "@/lib/list-state";
import type { FtwQuery } from "@/lib/queries/readiness";

export type { SearchParamsInput } from "@/lib/list-state";

export type FtwListState = ListState<PageSize>;

/**
 * Monitoring FTW's URL state: the shared list state over Tanggal and Shift
 * (ADR-0012, ADR-0013). Both are always applied, so the bare path is "today,
 * in the upload half the site is in now"; a link keeps meaning that tomorrow.
 * The screen and the route's prefetch both read the URL through it, which is
 * what keeps their query keys equal.
 */
export const ftwListState = createListState<PageSize>({
  spec: FTW_FILTER_SPEC,
  defaultPageSize: DEFAULT_PAGE_SIZE,
  pageSizes: PAGE_SIZES,
  sorts: FTW_SORT_SPEC,
});

/** The list query of a state. Both sides build their key from this. */
export const ftwQuery = (state: FtwListState): FtwQuery =>
  ftwListState.toFilters(state) as FtwQuery;
