import type { FilterSpec } from "./filters";

/**
 * The filter fields of `GET /v1/roster`, Roster Data's list (spec #174, ADR-0013),
 * by query parameter, in the order the menu lists them. There is no search: every
 * file is named `unggul_att YYYY-MM`, so a search would only repeat Departemen.
 *
 * - `department`: department ids (hidden for a department-scoped caller).
 * - `period`: `YYYY-MM`, over the months that have a document in the caller's
 *   scope (`GET /v1/roster/periods`), archived months included.
 * - `status`: `aktif` or `arsip`. Always applied: absent means `in.aktif`, and
 *   `all` is the explicit "Semua".
 *
 * The order is fixed and is not a parameter: month newest first, then
 * department A to Z, then id.
 */
export const ROSTER_FILTER_SPEC = {
  department: { type: "choice" },
  period: { type: "choice" },
  status: { type: "choice", default: "in.aktif" },
} as const satisfies FilterSpec;

export type RosterFilterField = keyof typeof ROSTER_FILTER_SPEC;
