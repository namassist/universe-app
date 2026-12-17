/**
 * Peringkat Operator's URL state: the shared list state (ADR-0012) plus what
 * chooses the leaderboard — the period, the unit type and the department. The
 * screen, the route's prefetch and Rincian Poin all read the address through
 * this.
 *
 * Unlike other lists, the period is always written: a link must keep showing
 * the month it was sent in (ADR-0012, amendment of 2026-12-17).
 */

import {
  DEFAULT_PAGE_SIZE,
  PAGE_SIZES,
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

export type { SearchParamsInput } from "@/lib/list-state";

export type LeaderboardListState = ListState<PageSize> &
  Period & {
    /** A unit type id; empty for every type. */
    unitType: string;
    /** A department id; empty where the address names none. */
    department: string;
  };

/* The search and the paging; no filter fields. */
const list = createListState<PageSize>({
  spec: {},
  defaultPageSize: DEFAULT_PAGE_SIZE,
  pageSizes: PAGE_SIZES,
});

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** This month, for an address whose period cannot be read. */
function parse(
  input: SearchParamsInput,
  today: string = isoDay(new Date())
): LeaderboardListState {
  const id = (name: string) => {
    const value = firstParam(input, name);
    return value && UUID.test(value) ? value : "";
  };
  return {
    ...list.parse(input),
    ...(readPeriod(firstParam(input, "from"), firstParam(input, "to")) ??
      monthPeriod(today.slice(0, 7))),
    unitType: id("unitType"),
    department: id("department"),
  };
}

/** What chooses the leaderboard, and only what is not at its default. */
const chosen = ({ from, to, unitType, department }: LeaderboardListState) => ({
  from,
  to,
  ...(unitType ? { unitType } : {}),
  ...(department ? { department } : {}),
});

/** State to a query string (no leading `?`). */
function serialize(state: LeaderboardListState): string {
  const rest = list.serialize(state);
  const board = new URLSearchParams(chosen(state)).toString();
  return rest ? `${board}&${rest}` : board;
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
  /** The tab stays, over an empty leaderboard if need be (owner, 2026-11-01). */
  withDepartment: (
    s: LeaderboardListState,
    department: string
  ): LeaderboardListState => ({ ...s, department, page: 1 }),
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

/** The list query of a state. Both sides build their key from this. */
export const leaderboardQuery = (state: LeaderboardListState) => ({
  ...chosen(state),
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
