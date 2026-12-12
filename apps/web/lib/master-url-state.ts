import {
  CATALOGUE_FILTER_SPECS,
  DEFAULT_PAGE_SIZE,
  MASTER_KINDS,
  PAGE_SIZES,
  type MasterKind,
  type PageSize,
} from "@universe/contracts";

import { safeReturnPath } from "@/lib/form-rules";
import { createListState, type ListState } from "@/lib/list-state";

export type { SearchParamsInput } from "@/lib/list-state";

export type CatalogueState = ListState<PageSize>;

/**
 * Each catalogue's URL state is the shared list state configured with its
 * filter spec (ADR-0012). The screen and the route's prefetch both read the URL
 * through it, which is what keeps their query keys equal.
 */
const states = Object.fromEntries(
  MASTER_KINDS.map((kind) => [
    kind,
    createListState<PageSize>({
      spec: CATALOGUE_FILTER_SPECS[kind],
      defaultPageSize: DEFAULT_PAGE_SIZE,
      pageSizes: PAGE_SIZES,
    }),
  ])
) as Record<MasterKind, ReturnType<typeof createListState<PageSize>>>;

export const catalogueListState = (kind: MasterKind) => states[kind];

/**
 * Where a catalogue's import page returns to: the list as it was left (its own
 * path with the query) or the bare list, through the shared safe-return
 * function bound to this catalogue's path.
 */
export const catalogueReturnTo = (kind: MasterKind, raw: unknown) =>
  safeReturnPath(`/${kind}`, raw);
