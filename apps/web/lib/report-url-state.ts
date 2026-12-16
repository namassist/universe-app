import {
  DEFAULT_PAGE_SIZE,
  isReportShiftValue,
  PAGE_SIZES,
  parseFilter,
  REPORT_SHIFT_FIELD,
  reportFilterSpec,
  type Filter,
  type PageSize,
  type ReportKind,
} from "@universe/contracts";

import {
  createListState,
  type ListState,
  type SearchParamsInput,
} from "@/lib/list-state";
import type { ReportQuery } from "@/lib/queries/reports";

export type { SearchParamsInput } from "@/lib/list-state";

export type ReportListState = ListState<PageSize>;

const DESK_SHIFT: Filter = parseFilter(
  "choice",
  REPORT_SHIFT_FIELD.default,
  REPORT_SHIFT_FIELD
)!;

function createReportListState(kind: ReportKind) {
  const list = createListState<PageSize>({
    spec: reportFilterSpec(kind),
    defaultPageSize: DEFAULT_PAGE_SIZE,
    pageSizes: PAGE_SIZES,
  });
  return {
    ...list,
    /* The grammar takes any one id for Shift; a word that is no shift reads
       as the default, as the API reads it. */
    parse: (input: SearchParamsInput): ReportListState => {
      const state = list.parse(input);
      const { shift } = state.filters;
      return shift?.type === "choice" && !isReportShiftValue(shift.values[0]!)
        ? { ...state, filters: { ...state.filters, shift: DESK_SHIFT } }
        : state;
    },
  };
}

const lists = new Map<ReportKind, ReturnType<typeof createReportListState>>();

/**
 * One report's URL state: the shared list state (ADR-0012) over the fields
 * that kind has (ADR-0013). The screen and the route's prefetch both read the
 * URL through it, which is what keeps their query keys equal.
 */
export function reportListState(kind: ReportKind) {
  let list = lists.get(kind);
  if (!list) lists.set(kind, (list = createReportListState(kind)));
  return list;
}

/** The list query of a state. Both sides build their key from this. */
export const reportQuery = (
  kind: ReportKind,
  state: ReportListState
): ReportQuery => reportListState(kind).toFilters(state) as ReportQuery;

/**
 * Whether the search or a filter narrows the sheet. Tanggal and Shift say which
 * sheet it is, so they narrow nothing; nor does a `scoped` caller's Departemen,
 * which the API applies whether or not the address names it.
 */
export const isNarrowed = (
  { q, filters }: ReportListState,
  scoped = false
): boolean =>
  q !== "" ||
  Object.keys(filters).some(
    (field) =>
      field !== "date" &&
      field !== "shift" &&
      !(scoped && field === "department")
  );

/* Equipment No Operator lists units, and its search is a unit code. */
const listsPeople = (kind: ReportKind) => kind !== "equipment-no-operator";

/**
 * A tab's address: what carries from the report on screen to another. The
 * filters the target has go with it (serialising by its own fields drops the
 * rest, so Induction Operators gets no Tanggal and no Shift), the page size
 * stays and the page is the first. The search goes between reports that search
 * the same thing, so a person's name is never searched as a unit code.
 */
export function reportHref(
  to: ReportKind,
  from: ReportListState,
  fromKind: ReportKind
): string {
  const list = reportListState(to);
  const query = list.serialize({
    ...list.defaults,
    q: listsPeople(to) === listsPeople(fromKind) ? from.q : "",
    pageSize: from.pageSize,
    filters: from.filters,
  });
  return query ? `/report/${to}?${query}` : `/report/${to}`;
}
