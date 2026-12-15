/** The filter fields and sortable column of Status Unit's list (ADR-0012, ADR-0013). */

import type { FilterSpec } from "./filters";
import type { SortSpec } from "./sort";

/**
 * The fields of `GET /v1/unit-status/list`, by query parameter. The API, the
 * server prefetch and the screen's URL state all read the request through this
 * one declaration.
 */
export const UNIT_STATUS_FILTER_SPEC = {
  /** A `UNIT_STATUSES` value: the status the unit reads as. */
  status: { type: "choice" },
  /** Unit type ids (Jenis). */
  type: { type: "choice" },
  /** Unit class ids (Kelas). */
  class: { type: "choice" },
  /** A `UNIT_ROLES` value (Peran). */
  role: { type: "choice" },
} as const satisfies FilterSpec;

export type UnitStatusFilterField = keyof typeof UNIT_STATUS_FILTER_SPEC;

/**
 * The one sortable column: `updated`, each unit's latest status change. The
 * default order is `UNIT_STATUS_RANK`, then the code.
 */
export const UNIT_STATUS_SORT_SPEC = {
  updated: { first: "desc" },
} as const satisfies SortSpec;

export type UnitStatusSortColumn = keyof typeof UNIT_STATUS_SORT_SPEC;
