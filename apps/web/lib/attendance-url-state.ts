import {
  ATTENDANCE_FILTER_SPEC,
  ATTENDANCE_SORT_SPEC,
  DEFAULT_PAGE_SIZE,
  PAGE_SIZES,
  type PageSize,
} from "@universe/contracts";

import { createListState, type ListState } from "@/lib/list-state";
import type { AttendanceQuery } from "@/lib/queries/readiness";

export type { SearchParamsInput } from "@/lib/list-state";

export type AttendanceListState = ListState<PageSize>;

/**
 * Attendance's URL state: the shared list state over Tanggal and Roster
 * (ADR-0012, ADR-0013). Both are always applied, so the bare path is "today,
 * on the shift the desk is asking about"; a link keeps meaning that tomorrow.
 * The screen and the route's prefetch both read the URL through it, which is
 * what keeps their query keys equal.
 */
export const attendanceListState = createListState<PageSize>({
  spec: ATTENDANCE_FILTER_SPEC,
  defaultPageSize: DEFAULT_PAGE_SIZE,
  pageSizes: PAGE_SIZES,
  sorts: ATTENDANCE_SORT_SPEC,
});

/** The list query of a state. Both sides build their key from this. */
export const attendanceQuery = (state: AttendanceListState): AttendanceQuery =>
  attendanceListState.toFilters(state) as AttendanceQuery;
