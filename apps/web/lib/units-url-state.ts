import {
  UNIT_DEFAULT_PAGE_SIZE,
  UNIT_FILTER_SPEC,
  UNIT_PAGE_SIZES,
} from "@universe/contracts";

import { safeReturnPath } from "@/lib/form-rules";
import { createListState, type ListState } from "@/lib/list-state";
import type { UnitListQuery } from "@/lib/queries/units";

export type { SearchParamsInput } from "@/lib/list-state";

/** The register's path; the return address of its add, edit and import pages. */
export const UNIT_REGISTER_PATH = "/database-unit";

export type UnitPageSize = (typeof UNIT_PAGE_SIZES)[number];
export type UnitRegisterState = ListState<UnitPageSize>;

/** The register is the shared list state configured with the unit spec. */
const register = createListState<UnitPageSize>({
  spec: UNIT_FILTER_SPEC,
  defaultPageSize: UNIT_DEFAULT_PAGE_SIZE as UnitPageSize,
  pageSizes: UNIT_PAGE_SIZES,
});

export const DEFAULT_STATE: UnitRegisterState = register.defaults;
export const parseUnitState = register.parse;
export const serializeUnitState = register.serialize;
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
export const toFilters = (s: UnitRegisterState): UnitListQuery =>
  register.toFilters(s) as UnitListQuery;

/**
 * Where the add, edit and import pages return to: the register as it was left
 * (its own path with the query) or the bare register, through the shared
 * safe-return function.
 */
export const unitReturnTo = (raw: unknown) =>
  safeReturnPath(UNIT_REGISTER_PATH, raw);
