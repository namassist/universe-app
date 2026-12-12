import {
  ACCOUNT_DEFAULT_PAGE_SIZE,
  ACCOUNT_FILTER_SPEC,
  ACCOUNT_PAGE_SIZES,
} from "@universe/contracts";

import { safeReturnPath } from "@/lib/form-rules";
import { createListState, type ListState } from "@/lib/list-state";
import type { UserListQuery } from "@/lib/queries/users";

export type { SearchParamsInput } from "@/lib/list-state";

/** The account list's path; the return address of its import page. */
export const ACCOUNT_LIST_PATH = "/users";

export type AccountPageSize = (typeof ACCOUNT_PAGE_SIZES)[number];
export type AccountListState = ListState<AccountPageSize>;

/** The list is the shared list state configured with the account spec. */
const list = createListState<AccountPageSize>({
  spec: ACCOUNT_FILTER_SPEC,
  defaultPageSize: ACCOUNT_DEFAULT_PAGE_SIZE as AccountPageSize,
  pageSizes: ACCOUNT_PAGE_SIZES,
});

export const DEFAULT_STATE: AccountListState = list.defaults;
export const parseAccountState = list.parse;
export const serializeAccountState = list.serialize;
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
export const toFilters = (s: AccountListState): UserListQuery =>
  list.toFilters(s) as UserListQuery;

/**
 * Where the import page returns to: the list as it was left (its own path with
 * the query) or the bare list, through the shared safe-return function.
 */
export const accountReturnTo = (raw: unknown) =>
  safeReturnPath(ACCOUNT_LIST_PATH, raw);
