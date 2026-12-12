import {
  DEFAULT_PAGE_SIZE,
  DEVICE_FILTER_SPEC,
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
 * The wall lists' URL state: the shared list state configured with the device
 * filter spec (ADR-0012). The screen and the route's prefetch both read the URL
 * through it, which is what keeps their query keys equal. One spec for both
 * screens: a kind never asks for a field it does not offer.
 */
export const wallListState = createListState<PageSize>({
  spec: DEVICE_FILTER_SPEC,
  defaultPageSize: DEFAULT_PAGE_SIZE,
  pageSizes: PAGE_SIZES,
});

/** The list query of a kind's screen. Both sides build their key from this. */
export const wallsQuery = (
  kind: DeviceKind,
  state: WallListState
): WallsQuery => ({
  kind,
  ...(wallListState.toFilters(state) as Omit<WallsQuery, "kind">),
});
