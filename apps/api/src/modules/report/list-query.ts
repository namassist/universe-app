/**
 * What the web's report list and its export ask with (ADR-0013), read into the
 * day and shift the resolver takes. The phone's route asks in its own query
 * and never comes through here.
 */

import {
  isReportShiftValue,
  parseFilters,
  reportFilterSpec,
  type ChoiceFilter,
  type Filter,
  type Filters,
  type ReportKind,
  type ShiftKind,
} from "@universe/contracts";

import { deskShift, localDate } from "../muster/service";

/** `today` and `yesterday` by the site's clock; `on.<day>` is that day. */
function reportDate(filter: Filter, now: Date): string {
  if (filter.type === "date" && filter.operator === "on") return filter.value;
  const day = new Date(now);
  if (filter.type === "date" && filter.operator === "yesterday")
    day.setDate(day.getDate() - 1);
  return localDate(day);
}

/** A shift as asked; `now`, and any word that is no shift, is the desk's. */
function reportShift(filter: Filter, now: Date): ShiftKind {
  const value = filter.type === "choice" ? filter.values[0]! : "now";
  return isReportShiftValue(value) && value !== "now"
    ? value
    : deskShift(now).shift;
}

/** The filters a query holds, of those this kind of report has. */
const listFilters = (
  kind: ReportKind,
  query: Record<string, unknown>
): Filters =>
  parseFilters(reportFilterSpec(kind), (name) => {
    const value = query[name];
    return typeof value === "string" ? value : undefined;
  });

/** Posisi as a query asks it; undefined where it narrows nothing. */
export function listPosition(
  kind: ReportKind,
  query: Record<string, unknown>
): ChoiceFilter | undefined {
  const { position } = listFilters(kind, query);
  return position?.type === "choice" ? position : undefined;
}

/**
 * The date and shift a query asks a report for, both resolved. Neither for a
 * report about the whole day, whatever the query carries.
 */
export function listDayAndShift(
  kind: ReportKind,
  query: Record<string, unknown>,
  now: Date
): { date?: string; shift?: ShiftKind } {
  const { date, shift } = listFilters(kind, query);
  return {
    ...(date ? { date: reportDate(date, now) } : {}),
    ...(shift ? { shift: reportShift(shift, now) } : {}),
  };
}
