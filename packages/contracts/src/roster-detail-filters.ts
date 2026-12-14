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
 * Ticket #179 adds Jabatan, Kode roster and Dikoreksi here; the API reads the
 * grid's filters through one function (`gridFilters` in the roster module) and
 * the browser's pills through `rosterDetailFilterFields`, so each new field is
 * one entry in each of the three places.
 */
export const ROSTER_DETAIL_FILTER_SPEC = {
  date: { type: "date", presets: [] },
} as const satisfies FilterSpec;

export type RosterDetailFilterField = keyof typeof ROSTER_DETAIL_FILTER_SPEC;
