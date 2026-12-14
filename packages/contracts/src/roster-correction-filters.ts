import type { FilterSpec } from "./filters";
import type { SortSpec } from "./sort";

/**
 * Koreksi Roster's Status values (spec #174, ticket #177): a correction that
 * stands, or one withdrawn. The URL and the API both speak these words.
 */
export const ROSTER_CORRECTION_STATUSES = ["active", "withdrawn"] as const;
export type RosterCorrectionStatus =
  (typeof ROSTER_CORRECTION_STATUSES)[number];
export const isRosterCorrectionStatus = (
  value: string
): value is RosterCorrectionStatus =>
  (ROSTER_CORRECTION_STATUSES as readonly string[]).includes(value);

/**
 * The filter fields of `GET /v1/roster-corrections`, by query parameter, in
 * the order the menu lists them (ADR-0013). Tanggal is the corrected day and
 * has no default: the list opens on every day, corrections made for days ahead
 * included. Its one preset, `today`, is resolved by the API against the site's
 * clock. Status always applies: Aktif unless the reader chose Dibatalkan or
 * `all`. Kode lama can be empty (a day the source never carried). Departemen
 * is the person's department and Dibuat oleh an account id.
 *
 * A later field is one more entry here; the API's query builder, the URL
 * state and the filter menu each read it from this table.
 */
export const ROSTER_CORRECTION_FILTER_SPEC = {
  date: { type: "date", presets: ["today"] },
  department: { type: "choice" },
  status: { type: "choice", default: "in.active" },
  toCode: { type: "choice" },
  fromCode: { type: "choice", nullable: true },
  createdBy: { type: "choice" },
} as const satisfies FilterSpec;

export type RosterCorrectionFilterField =
  keyof typeof ROSTER_CORRECTION_FILTER_SPEC;

/**
 * The sortable columns of the correction list (ADR-0012, column sort), each
 * with its first-click direction: the latest day and the latest made first.
 * The default order (corrected day, then made-at, both newest first) is never
 * written.
 */
export const ROSTER_CORRECTION_SORT_SPEC = {
  date: { first: "desc" },
  createdAt: { first: "desc" },
} as const satisfies SortSpec;

export type RosterCorrectionSortColumn =
  keyof typeof ROSTER_CORRECTION_SORT_SPEC;
