/**
 * Peringkat Operator's URL state: the shared list state (ADR-0012) plus what
 * chooses the leaderboard — the period and the unit type. Departemen is the
 * list's one filter (ADR-0013), and defines the leaderboard with them. The
 * screen, the route's prefetch and Rincian Poin all read the address through
 * this.
 *
 * Unlike other lists, the period is always written: a link must keep showing
 * the month it was sent in (ADR-0012, amendment of 2026-12-17).
 */

import {
  DEFAULT_PAGE_SIZE,
  LEADERBOARD_FILTER_SPEC,
  PAGE_SIZES,
  serializeFilters,
  type Filter,
  type PageSize,
} from "@universe/contracts";

import {
  isoDay,
  monthPeriod,
  readPeriod,
  type Period,
} from "@/lib/leaderboard-period";
import {
  createListState,
  firstParam,
  type ListState,
  type SearchParamsInput,
} from "@/lib/list-state";
import type { LeaderboardChoice } from "@/lib/queries/leaderboard";

export type { SearchParamsInput } from "@/lib/list-state";

export type LeaderboardListState = ListState<PageSize> &
  Period & {
    /** A unit type id; empty for every type. */
    unitType: string;
  };

const list = createListState<PageSize>({
  spec: LEADERBOARD_FILTER_SPEC,
  defaultPageSize: DEFAULT_PAGE_SIZE,
  pageSizes: PAGE_SIZES,
});

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** This month, for an address whose period cannot be read. */
function parse(
  input: SearchParamsInput,
  today: string = isoDay(new Date())
): LeaderboardListState {
  const unitType = firstParam(input, "unitType") ?? "";
  return {
    ...list.parse(input),
    ...(readPeriod(firstParam(input, "from"), firstParam(input, "to")) ??
      monthPeriod(today.slice(0, 7))),
    unitType: UUID.test(unitType) ? unitType : "",
  };
}

/** The period and the unit type, the latter only when one is picked. */
const board = ({ from, to, unitType }: LeaderboardListState) => ({
  from,
  to,
  ...(unitType ? { unitType } : {}),
});

/** State to a query string (no leading `?`). */
function serialize(state: LeaderboardListState): string {
  const rest = list.serialize(state);
  const chosen = new URLSearchParams(board(state)).toString();
  return rest ? `${chosen}&${rest}` : chosen;
}

/* The shared transitions keep the fields this list adds, which their types
   do not say. */
const kept = (next: ListState<PageSize>) => next as LeaderboardListState;

export const leaderboardListState = {
  parse,
  serialize,
  /** A new period is a new set of tabs, so the unit type goes with the old. */
  withPeriod: (s: LeaderboardListState, p: Period): LeaderboardListState =>
    p.from === s.from && p.to === s.to
      ? s
      : { ...s, from: p.from, to: p.to, unitType: "", page: 1 },
  withUnitType: (
    s: LeaderboardListState,
    unitType: string
  ): LeaderboardListState => ({ ...s, unitType, page: 1 }),
  /* A new Departemen choice keeps the tab, over an empty leaderboard if need
     be (owner, 2026-11-01). */
  withFilter: (s: LeaderboardListState, field: string, filter: Filter) =>
    kept(list.withFilter(s, field, filter)),
  withoutFilter: (s: LeaderboardListState, field: string) =>
    kept(list.withoutFilter(s, field)),
  withoutFilters: (s: LeaderboardListState) => kept(list.withoutFilters(s)),
  /** Hapus semua on a leaderboard with nothing to show: the search and the
      filters go; the period and the tab choose the leaderboard and stay. */
  clearNarrowing: (s: LeaderboardListState): LeaderboardListState => ({
    ...s,
    q: "",
    filters: {},
    page: 1,
  }),
  withSearch: (s: LeaderboardListState, q: string) =>
    kept(list.withSearch(s, q)),
  withPageSize: (s: LeaderboardListState, pageSize: PageSize) =>
    kept(list.withPageSize(s, pageSize)),
  withPage: (s: LeaderboardListState, page: number) =>
    kept(list.withPage(s, page)),
  isPastEnd: list.isPastEnd,
  clampPage: (s: LeaderboardListState, total: number) =>
    kept(list.clampPage(s, total)),
};

/** What chooses the leaderboard, under the API's names: all that one
    operator's breakdown asks with. */
export const leaderboardChoice = (
  state: LeaderboardListState
): LeaderboardChoice => ({
  ...board(state),
  ...Object.fromEntries(
    serializeFilters(LEADERBOARD_FILTER_SPEC, state.filters)
  ),
});

/** The list query of a state. Both sides build their key from this. */
export const leaderboardQuery = (state: LeaderboardListState) => ({
  ...leaderboardChoice(state),
  ...list.toFilters(state),
});

/** The leaderboard at this address. */
export const leaderboardHref = (state: LeaderboardListState): string =>
  `/leaderboard?${serialize(state)}`;

/** Rincian Poin for one operator, carrying the leaderboard it was opened
    from: it reads the same points, and Back returns to the same page. */
export const breakdownHref = (
  employeeId: string,
  state: LeaderboardListState
): string =>
  `/leaderboard/${encodeURIComponent(employeeId)}?${serialize(state)}`;

/** Where a bare address, or one whose period cannot be read, is sent: itself
    with this month written; null where the period reads. */
export function leaderboardRedirect(
  input: SearchParamsInput,
  today: string
): string | null {
  return readPeriod(firstParam(input, "from"), firstParam(input, "to"))
    ? null
    : leaderboardHref(parse(input, today));
}
