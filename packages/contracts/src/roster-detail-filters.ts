import type { FilterSpec } from "./filters";

/**
 * The filter fields of `GET /v1/roster/:id/days` (spec #174, ADR-0013), by
 * query parameter, in the order the menu lists them. The grid's search `q`
 * matches name and NIK and is not a field.
 *
 * Tanggal takes a day or a span (`on`, `between`) and no presets: the picker
 * only offers the document's month, and the API clamps whatever else arrives.
 * It has no default, so the bare grid is the whole month.
 *
 * Jabatan (`position`, any of / none of the position ids), Kode roster (`code`,
 * rostered that code at least once in the span, the month without one) and
 * Dikoreksi (`corrected`, a live roster correction in the span; the API ignores
 * it on an archived document and the browser does not offer it there).
 *
 * The API reads the grid's filters through one function (`gridFilters` in the
 * roster module) and the browser's pills through `rosterDetailFilterFields`.
 */
export const ROSTER_DETAIL_FILTER_SPEC = {
  date: { type: "date", presets: [] },
  position: { type: "choice" },
  code: { type: "choice" },
  corrected: { type: "choice" },
} as const satisfies FilterSpec;

export type RosterDetailFilterField = keyof typeof ROSTER_DETAIL_FILTER_SPEC;

/** Dikoreksi's two values. */
export const ROSTER_DETAIL_CORRECTED = ["yes", "no"] as const;
export type RosterDetailCorrected = (typeof ROSTER_DETAIL_CORRECTED)[number];
export const isRosterDetailCorrected = (
  value: string
): value is RosterDetailCorrected =>
  (ROSTER_DETAIL_CORRECTED as readonly string[]).includes(value);
