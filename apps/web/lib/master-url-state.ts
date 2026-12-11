import {
  CATALOGUE_DEFAULT_PAGE_SIZE,
  CATALOGUE_FILTER_SPECS,
  CATALOGUE_PAGE_SIZES,
  MASTER_KINDS,
  type MasterKind,
} from "@universe/contracts";

import { safeReturnPath } from "@/lib/form-rules";
import { createListState, type ListState } from "@/lib/list-state";

export type { SearchParamsInput } from "@/lib/list-state";

export type CataloguePageSize = (typeof CATALOGUE_PAGE_SIZES)[number];
export type CatalogueState = ListState<CataloguePageSize>;

/**
 * Each catalogue's URL state is the shared list state configured with its
 * filter spec (ADR-0012). The screen and the route's prefetch both read the URL
 * through it, which is what keeps their query keys equal.
 */
const states = Object.fromEntries(
  MASTER_KINDS.map((kind) => [
    kind,
    createListState<CataloguePageSize>({
      spec: CATALOGUE_FILTER_SPECS[kind],
      defaultPageSize: CATALOGUE_DEFAULT_PAGE_SIZE as CataloguePageSize,
      pageSizes: CATALOGUE_PAGE_SIZES,
    }),
  ])
) as Record<MasterKind, ReturnType<typeof createListState<CataloguePageSize>>>;

export const catalogueListState = (kind: MasterKind) => states[kind];

/**
 * Where a catalogue's import page returns to: the list as it was left (its own
 * path with the query) or the bare list, through the shared safe-return
 * function bound to this catalogue's path.
 */
export const catalogueReturnTo = (kind: MasterKind, raw: unknown) =>
  safeReturnPath(`/${kind}`, raw);
