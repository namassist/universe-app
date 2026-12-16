import type { Filter, FilterSpec } from "./filters";
import {
  REPORT_LISTS_PEOPLE,
  REPORT_TODAY_ONLY,
  type ReportKind,
} from "./report";

/** What Shift may hold: a shift, or `now`, the desk shift the API resolves. */
export const REPORT_SHIFT_VALUES = ["day", "night", "now"] as const;
export type ReportShiftValue = (typeof REPORT_SHIFT_VALUES)[number];

const isReportShiftValue = (value: string): value is ReportShiftValue =>
  (REPORT_SHIFT_VALUES as readonly string[]).includes(value);

/**
 * What Shift asks for. The grammar takes any one id, so a word that is no
 * shift reads as the default, `now`, for the screen and the API alike.
 */
export function reportShiftValue(filter: Filter): ReportShiftValue {
  const value = filter.type === "choice" ? filter.values[0]! : "";
  return isReportShiftValue(value) ? value : "now";
}

/**
 * Tanggal and Shift are always applied and hold one value each (spec #214):
 * a report is about one day and one board. Neither default is resolved here:
 * the API reads `today` by the site's clock and `now` as the desk shift.
 */
export const REPORT_DATE_FIELD = {
  type: "date",
  presets: ["today", "yesterday"],
  default: "today",
  required: true,
  single: true,
} as const;

export const REPORT_SHIFT_FIELD = {
  type: "choice",
  default: "in.now",
  required: true,
  single: true,
} as const;

/** Posisi: any of or none of the register's position ids (#219). */
export const REPORT_POSITION_FIELD = { type: "choice" } as const;

/**
 * Departemen, any of or none of (#218). Every report has it: the reports about
 * people narrow by the operator's department, Equipment No Operator by the
 * unit's. Whose departments a caller may ask for is the API's scope rule.
 */
export const REPORT_DEPARTMENT_FIELD = { type: "choice" } as const;

/**
 * The filter fields of `GET /v1/reports/:kind/list` and its export, by query
 * parameter, for one kind of report. A report about the whole day
 * (`REPORT_TODAY_ONLY`) has no Tanggal and no Shift to ask for: a parameter
 * a report does not have is ignored and dropped from the URL.
 */
export function reportFilterSpec(kind: ReportKind): FilterSpec {
  return {
    ...(REPORT_TODAY_ONLY[kind]
      ? {}
      : { date: REPORT_DATE_FIELD, shift: REPORT_SHIFT_FIELD }),
    department: REPORT_DEPARTMENT_FIELD,
    /* A unit has no position. */
    ...(REPORT_LISTS_PEOPLE[kind] ? { position: REPORT_POSITION_FIELD } : {}),
  };
}
