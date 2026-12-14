import {
  FTW_FILTER_SPEC,
  FTW_HALVES,
  FTW_MAX_RANGE_DAYS,
  PAST_DATE_PRESETS,
  type FtwFilterField,
  type FtwHalf,
} from "@universe/contracts";

import {
  dateOperatorsAllow,
  datePresetOptions,
  operatorsFor,
  type FilterFieldDef,
} from "@/lib/filters";
import { fmt } from "@/lib/i18n/fmt";
import type { Dict } from "@/lib/i18n/id";

/** The upload half the browser's clock is in: what Shift's default means to a reader. */
export const halfNow = (now = new Date()): FtwHalf =>
  now.getHours() < 12 ? "1" : "2";

/** `all` when both halves are chosen: the explicit "every shift", never `in.1,2`. */
export const shiftRaw = (operator: string, value: string): string => {
  const halves = value.split(",").filter(Boolean);
  const both = FTW_HALVES.every((h) => halves.includes(h));
  return operator === "in" && both ? "all" : `${operator}.${value}`;
};

/**
 * Monitoring FTW's filter fields (ADR-0013): Shift and Tanggal, both with a
 * default and so always shown. `withNow` adds the option that names Shift's
 * default as the half "now", for the pill only; the editor never offers it.
 */
export function ftwFilterFields(
  t: Dict,
  opts: { today?: string; now?: FtwHalf; withNow?: boolean } = {}
): FilterFieldDef[] {
  const label = (op: string) =>
    ({
      in: t.fltOpIn,
      notin: t.fltOpNotIn,
      on: t.fltOpOn,
      between: t.fltOpBetween,
      today: t.fltPrToday,
      yesterday: t.fltPrYesterday,
      "last.7": t.fltPrLast7,
      "last.30": t.fltPrLast30,
    })[op] ?? op;
  const key = (k: FtwFilterField) => k;
  const now = opts.now ?? halfNow();
  return [
    {
      key: key("shift"),
      label: t.thShift,
      type: "choice",
      section: "column",
      operators: operatorsFor(
        "choice",
        label,
        (op) => op === "in" || op === "notin"
      ),
      options: [
        { value: "1", label: fmt(t.ftwShiftN, { n: 1 }) },
        { value: "2", label: fmt(t.ftwShiftN, { n: 2 }) },
        ...(opts.withNow
          ? [{ value: "now", label: fmt(t.ftwShiftNow, { n: now }) }]
          : []),
      ],
      default: { operator: "in", value: "now" },
      allLabel: t.ftwShiftAll,
    },
    {
      key: key("date"),
      label: t.lblDate,
      type: "date",
      section: "column",
      operators: operatorsFor(
        "date",
        label,
        dateOperatorsAllow(PAST_DATE_PRESETS)
      ),
      months: t.calMonthsShort.split(","),
      date: {
        presets: datePresetOptions(FTW_FILTER_SPEC.date.presets, label),
        today: opts.today,
        // Only days that have happened: the list reads uploads.
        max: opts.today,
        maxRangeDays: FTW_MAX_RANGE_DAYS,
        rangeTooLong: (days) => fmt(t.fltRangeTooLong, { n: days }),
        labels: {
          months: t.calMonths.split(","),
          days: t.calDays.split(","),
          prev: t.calPrev,
          next: t.calNext,
          hint: {
            start: t.calHintStart,
            end: t.calHintEnd,
            apply: t.calHintApply,
          },
        },
      },
      default: { operator: "today", value: "" },
    },
  ];
}
