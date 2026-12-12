import {
  DEFAULT_PAGE_SIZE,
  EMPLOYEE_FILTER_SPEC,
  PAGE_SIZES,
  type PageSize,
} from "@universe/contracts";

import { createListState, type ListState } from "@/lib/list-state";
import type { EmployeeFilters } from "@/lib/queries/employees";

export type { SearchParamsInput } from "@/lib/list-state";

export type RegisterState = ListState<PageSize>;

/** The register is the shared list state configured with the employee spec. */
const register = createListState<PageSize>({
  spec: EMPLOYEE_FILTER_SPEC,
  defaultPageSize: DEFAULT_PAGE_SIZE,
  pageSizes: PAGE_SIZES,
});

export const DEFAULT_STATE: RegisterState = register.defaults;
export const parseRegisterState = register.parse;
export const serializeRegisterState = register.serialize;
export const withSearch = register.withSearch;
export const withFilter = register.withFilter;
export const withoutFilter = register.withoutFilter;
export const withoutFilters = register.withoutFilters;
export const resetView = register.resetView;
export const withPageSize = register.withPageSize;
export const withPage = register.withPage;
export const isPastEnd = register.isPastEnd;
export const clampPage = register.clampPage;
export const toExportQuery = register.toExportQuery;

/** The list query's filters. Both sides build their key from this. */
export const toFilters = (s: RegisterState): EmployeeFilters =>
  register.toFilters(s) as EmployeeFilters;
