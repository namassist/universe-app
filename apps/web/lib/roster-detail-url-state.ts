import {
  DEFAULT_PAGE_SIZE,
  PAGE_SIZES,
  ROSTER_DETAIL_FILTER_SPEC,
  type PageSize,
} from "@universe/contracts";

import { safeReturnPath } from "@/lib/form-rules";
import {
  createListState,
  type ListState,
  type SearchParamsInput,
} from "@/lib/list-state";
import type { RosterGridQuery } from "@/lib/queries/roster";

export type { SearchParamsInput } from "@/lib/list-state";

/** Roster Data, where Kembali returns to; the grid is its child page. */
export const ROSTER_DATA_PATH = "/roster-data";
/** One document's grid; `p` is the document's id. */
export const ROSTER_DETAIL_PATH = "/roster-data/detail";

export type RosterDetailState = ListState<PageSize>;

/**
 * Roster Detail's URL state: the shared list state over Tanggal (ADR-0012,
 * ADR-0013). The grid's search is `q`; there is no sort. The screen and the
 * route's prefetch both read the URL through it, which is what keeps their
 * query keys equal.
 */
export const rosterDetailList = createListState<PageSize>({
  spec: ROSTER_DETAIL_FILTER_SPEC,
  defaultPageSize: DEFAULT_PAGE_SIZE,
  pageSizes: PAGE_SIZES,
});

/** The grid's query of a state. Both sides build their key from this. */
export const rosterDetailQuery = (state: RosterDetailState): RosterGridQuery =>
  rosterDetailList.toFilters(state) as RosterGridQuery;

/**
 * The state a document's grid is read with. Dikoreksi is the active
 * document's filter: on an archived one (`active` false) a hand-edited
 * `corrected` is dropped, so the query key is the bare grid's and no pill shows.
 */
export function forDocument(
  state: RosterDetailState,
  active: boolean
): RosterDetailState {
  if (active || !state.filters.corrected) return state;
  const { corrected: _dropped, ...filters } = state.filters;
  return { ...state, filters };
}

/** What identifies the screen beside the grid's own state: the document and the way back. */
export type RosterDetailPlace = {
  /** The document's id (`p`); empty when the link carries none. */
  id: string;
  /** Roster Data as it was left, or the bare list. */
  returnTo: string;
};

const first = (input: SearchParamsInput, name: string): string | undefined => {
  if (input instanceof URLSearchParams) return input.get(name) ?? undefined;
  const v = input[name];
  return Array.isArray(v) ? v[0] : v;
};

/** The whole URL: the document, the way back and the grid's state. */
export function parseRosterDetail(
  input: SearchParamsInput
): RosterDetailPlace & {
  state: RosterDetailState;
} {
  return {
    id: (first(input, "p") ?? "").trim(),
    returnTo: safeReturnPath(ROSTER_DATA_PATH, first(input, "returnTo")),
    state: rosterDetailList.parse(input),
  };
}

/**
 * The URL's query string (no leading `?`): `p` first, then the grid's state,
 * then the way back. Defaults are omitted, and so is a return to the bare list.
 */
export function serializeRosterDetail(
  place: RosterDetailPlace,
  state: RosterDetailState
): string {
  const params = new URLSearchParams();
  if (place.id) params.set("p", place.id);
  for (const [name, value] of new URLSearchParams(
    rosterDetailList.serialize(state)
  ))
    params.set(name, value);
  if (place.returnTo !== ROSTER_DATA_PATH)
    params.set("returnTo", place.returnTo);
  return params.toString();
}

/**
 * The link Roster Data opens a document with: the document and, to come back
 * to the list as it was, the list's own URL. Anything but a Roster Data
 * address is dropped by the safe return.
 */
export const rosterDetailHref = (id: string, returnTo?: string): string =>
  `${ROSTER_DETAIL_PATH}?${serializeRosterDetail(
    { id, returnTo: safeReturnPath(ROSTER_DATA_PATH, returnTo) },
    rosterDetailList.defaults
  )}`;
