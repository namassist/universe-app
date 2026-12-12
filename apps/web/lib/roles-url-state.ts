import {
  ROLE_DEFAULT_PAGE_SIZE,
  ROLE_FILTER_SPEC,
  ROLE_PAGE_SIZES,
} from "@universe/contracts";

import { safeReturnPath } from "@/lib/form-rules";
import { createListState, type ListState } from "@/lib/list-state";
import type { RoleListQuery } from "@/lib/queries/roles";

export type { SearchParamsInput } from "@/lib/list-state";

/** The role list's path; the return address of its future add and edit pages. */
export const ROLE_LIST_PATH = "/roles";

export type RolePageSize = (typeof ROLE_PAGE_SIZES)[number];
export type RoleListState = ListState<RolePageSize>;

/** The list is the shared list state configured with the role spec. */
const list = createListState<RolePageSize>({
  spec: ROLE_FILTER_SPEC,
  defaultPageSize: ROLE_DEFAULT_PAGE_SIZE as RolePageSize,
  pageSizes: ROLE_PAGE_SIZES,
});

export const DEFAULT_STATE: RoleListState = list.defaults;
export const parseRoleState = list.parse;
export const serializeRoleState = list.serialize;
export const withSearch = list.withSearch;
export const withFilter = list.withFilter;
export const withoutFilter = list.withoutFilter;
export const withoutFilters = list.withoutFilters;
export const resetView = list.resetView;
export const withPageSize = list.withPageSize;
export const withPage = list.withPage;
export const isPastEnd = list.isPastEnd;
export const clampPage = list.clampPage;
export const toExportQuery = list.toExportQuery;

/** The list query's filters. Both sides build their key from this. */
export const toFilters = (s: RoleListState): RoleListQuery =>
  list.toFilters(s) as RoleListQuery;

/**
 * Where the add and edit pages return to: the list as it was left (its own
 * path with the query) or the bare list, through the shared safe-return
 * function.
 */
export const roleReturnTo = (raw: unknown) =>
  safeReturnPath(ROLE_LIST_PATH, raw);
