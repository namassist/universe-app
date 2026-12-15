/** The filter fields of Status Unit's list (ADR-0013). */

import type { FilterSpec } from "./filters";

/**
 * The fields of `GET /v1/unit-status/list`, by query parameter. The API, the
 * server prefetch and the screen's URL state all read the request through this
 * one declaration.
 */
export const UNIT_STATUS_FILTER_SPEC = {
  /** A `UNIT_STATUSES` value: the status the unit reads as. */
  status: { type: "choice" },
} as const satisfies FilterSpec;

export type UnitStatusFilterField = keyof typeof UNIT_STATUS_FILTER_SPEC;
