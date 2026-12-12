import {
  DEFAULT_PAGE_SIZE,
  PAGE_SIZES,
  ROLE_FILTER_SPEC,
  type PageSize,
} from "@universe/contracts";

import { safeReturnPath } from "@/lib/form-rules";
import { createListState, type ListState } from "@/lib/list-state";
import type { RoleListQuery } from "@/lib/queries/roles";

export type { SearchParamsInput } from "@/lib/list-state";

/** The role list's path; the return address of its add and edit form. */
export const ROLE_LIST_PATH = "/roles";

export type RoleListState = ListState<PageSize>;

/** The list is the shared list state configured with the role spec. */
const list = createListState<PageSize>({
  spec: ROLE_FILTER_SPEC,
  defaultPageSize: DEFAULT_PAGE_SIZE,
  pageSizes: PAGE_SIZES,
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
 * Where the role form (add and edit) returns to: the list as it was left (its own
 * path with the query) or the bare list, through the shared safe-return
 * function.
 */
export const roleReturnTo = (raw: unknown) =>
  safeReturnPath(ROLE_LIST_PATH, raw);
