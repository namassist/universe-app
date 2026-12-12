import {
  DEFAULT_PAGE_SIZE,
  deviceFilterSpecOf,
  PAGE_SIZES,
  type DeviceKind,
  type PageSize,
} from "@universe/contracts";

import { createListState, type ListState } from "@/lib/list-state";
import type { WallsQuery } from "@/lib/queries/devices";

export type { SearchParamsInput } from "@/lib/list-state";

/**
 * The list of each wall screen: where its add and edit forms return to. The two
 * menus share one component and one module set, parameterised by kind.
 */
export const WALL_LIST_PATH = {
  att: "/display-attendance",
  fleet: "/display-fleet",
} as const satisfies Partial<Record<DeviceKind, string>>;

export type WallScreenKind = keyof typeof WALL_LIST_PATH;

export type WallListState = ListState<PageSize>;

/**
 * The wall lists' URL state: the shared list state configured with the filter
 * spec of the screen's kind (ADR-0012). The screen and the route's prefetch
 * both read the URL through it, which is what keeps their query keys equal.
 * Display Attendance reads Status, Koneksi and Suara; Display Fleet adds
 * Subjek, Layout and Tampilan kartu, which Attendance's state drops.
 */
const makeState = (kind: DeviceKind) =>
  createListState<PageSize>({
    spec: deviceFilterSpecOf(kind),
    defaultPageSize: DEFAULT_PAGE_SIZE,
    pageSizes: PAGE_SIZES,
  });
const fleetState = makeState("fleet");
const attState = makeState("att");

/** Every kind but fleet reads the fields that apply to any wall. */
export const wallListStateOf = (kind: DeviceKind) =>
  kind === "fleet" ? fleetState : attState;

/**
 * The list query of a kind's screen. Both sides build their key from this; a
 * filter the kind does not offer is not sent.
 */
export const wallsQuery = (
  kind: DeviceKind,
  state: WallListState
): WallsQuery => ({
  kind,
  ...(wallListStateOf(kind).toFilters(state) as Omit<WallsQuery, "kind">),
});
