import {
  DEFAULT_PAGE_SIZE,
  PAGE_SIZES,
  ROSTER_CORRECTION_FILTER_SPEC,
  ROSTER_CORRECTION_SORT_SPEC,
  type PageSize,
} from "@universe/contracts";

import { createListState, type ListState } from "@/lib/list-state";
import type { RosterCorrectionQuery } from "@/lib/queries/roster-corrections";

export type { SearchParamsInput } from "@/lib/list-state";

export type RosterCorrectionListState = ListState<PageSize>;

/**
 * Koreksi Roster's URL state: the shared list state over its declared fields
 * and sort columns (ADR-0012, ADR-0013). Tanggal has no default and Status
 * defaults to Aktif, so the bare path is every day's standing corrections,
 * newest corrected day first. The screen and the route's prefetch both read
 * the URL through it, which is what keeps their query keys equal.
 */
export const rosterCorrectionListState = createListState<PageSize>({
  spec: ROSTER_CORRECTION_FILTER_SPEC,
  defaultPageSize: DEFAULT_PAGE_SIZE,
  pageSizes: PAGE_SIZES,
  sorts: ROSTER_CORRECTION_SORT_SPEC,
});

/** The list query of a state. Both sides build their key from this. */
export const rosterCorrectionQuery = (
  state: RosterCorrectionListState
): RosterCorrectionQuery =>
  rosterCorrectionListState.toFilters(state) as RosterCorrectionQuery;

/** The list's path with its view, what Tambah koreksi hands on as `returnTo`. */
export const ROSTER_CORRECTION_PATH = "/roster-correction";
export const rosterCorrectionHref = (
  state: RosterCorrectionListState
): string => {
  const qs = rosterCorrectionListState.serialize(state);
  return qs ? `${ROSTER_CORRECTION_PATH}?${qs}` : ROSTER_CORRECTION_PATH;
};

/**
 * Tambah koreksi, carrying the list as it is now so that after saving (or
 * Kembali) the reader lands back on it (ADR-0015).
 */
export const rosterCorrectionNewHref = (
  state: RosterCorrectionListState
): string =>
  `${ROSTER_CORRECTION_PATH}/new?returnTo=${encodeURIComponent(rosterCorrectionHref(state))}`;
