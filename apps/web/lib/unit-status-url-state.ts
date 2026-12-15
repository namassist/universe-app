import {
  DEFAULT_PAGE_SIZE,
  PAGE_SIZES,
  UNIT_STATUS_FILTER_SPEC,
  UNIT_STATUS_SORT_SPEC,
  type PageSize,
} from "@universe/contracts";

import {
  createListState,
  firstParam,
  type ListState,
  type SearchParamsInput,
} from "@/lib/list-state";
import type { UnitStatusListQuery } from "@/lib/queries/unit-status";

export type { SearchParamsInput } from "@/lib/list-state";

export type UnitStatusListState = ListState<PageSize> & {
  /** The unit whose history drawer is open; a link opens straight onto it. */
  unit?: string;
};

const listState = createListState<PageSize>({
  spec: UNIT_STATUS_FILTER_SPEC,
  sorts: UNIT_STATUS_SORT_SPEC,
  defaultPageSize: DEFAULT_PAGE_SIZE,
  pageSizes: PAGE_SIZES,
});

/**
 * A code the API can be asked for in a path: a dot segment is rewritten away on
 * the way there, and `list` is the list's own route.
 */
function unitParam(input: SearchParamsInput): string | undefined {
  const code = firstParam(input, "unit")?.trim();
  return code && ![".", "..", "list"].includes(code) ? code : undefined;
}

/**
 * Status Unit's URL state: the shared list state over its filters and the
 * Update terakhir sort (ADR-0012, ADR-0013), plus `unit`, which is no filter:
 * a change of view keeps it and it changes nothing about the view. The screen
 * and the route's prefetch both read the URL through it, which is what keeps
 * their query keys equal.
 */
export const unitStatusListState = {
  ...listState,
  parse: (input: SearchParamsInput): UnitStatusListState => {
    const unit = unitParam(input);
    return { ...listState.parse(input), ...(unit ? { unit } : {}) };
  },
  serialize: (state: UnitStatusListState): string => {
    const params = new URLSearchParams(listState.serialize(state));
    if (state.unit) params.set("unit", state.unit);
    return params.toString();
  },
  /* The other changes spread the state and so carry `unit`; the reset starts
     from the defaults and has to be told. */
  resetView: (state: UnitStatusListState): UnitStatusListState => ({
    ...listState.resetView(state),
    unit: state.unit,
  }),
  withUnit: (
    state: UnitStatusListState,
    unit: string | undefined
  ): UnitStatusListState => ({ ...state, unit }),
};

/** The list query of a state. Both sides build their key from this. */
export const unitStatusQuery = (
  state: UnitStatusListState
): UnitStatusListQuery =>
  unitStatusListState.toFilters(state) as UnitStatusListQuery;
