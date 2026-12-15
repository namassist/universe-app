import {
  DEFAULT_PAGE_SIZE,
  PAGE_SIZES,
  UNIT_STATUS_FILTER_SPEC,
  UNIT_STATUS_SORT_SPEC,
  type PageSize,
} from "@universe/contracts";

import { createListState, type ListState } from "@/lib/list-state";
import type { UnitStatusListQuery } from "@/lib/queries/unit-status";

export type { SearchParamsInput } from "@/lib/list-state";

export type UnitStatusListState = ListState<PageSize>;

/**
 * Status Unit's URL state: the shared list state over its filters and the
 * Update terakhir sort (ADR-0012, ADR-0013). The screen and the route's prefetch both read the URL
 * through it, which is what keeps their query keys equal.
 */
export const unitStatusListState = createListState<PageSize>({
  spec: UNIT_STATUS_FILTER_SPEC,
  sorts: UNIT_STATUS_SORT_SPEC,
  defaultPageSize: DEFAULT_PAGE_SIZE,
  pageSizes: PAGE_SIZES,
});

/** The list query of a state. Both sides build their key from this. */
export const unitStatusQuery = (
  state: UnitStatusListState
): UnitStatusListQuery =>
  unitStatusListState.toFilters(state) as UnitStatusListQuery;
