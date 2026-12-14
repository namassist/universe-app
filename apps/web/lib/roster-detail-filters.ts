import { ROSTER_DETAIL_FILTER_SPEC } from "@universe/contracts";

import {
  dateOperatorsAllow,
  datePresetOptions,
  operatorsFor,
  type FilterFieldDef,
} from "@/lib/filters";
import { fmt } from "@/lib/i18n/fmt";
import type { Dict } from "@/lib/i18n/id";

/** The first and last day of the month a roster document's `YYYY-MM-01` names. */
export function monthBounds(month: string): { min: string; max: string } {
  const start = new Date(`${month}T00:00:00Z`);
  const last = new Date(
    Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 0)
  ).getUTCDate();
  return {
    min: `${month.slice(0, 8)}01`,
    max: `${month.slice(0, 8)}${String(last).padStart(2, "0")}`,
  };
}

/**
 * Roster Detail's filter fields (ADR-0013), in the order the menu lists them.
 * Tanggal's calendar offers only the document's month: `month` is the
 * document's `YYYY-MM-01`, and without it (the document still loading) the
 * calendar is not bounded. Ticket #179 adds Jabatan, Kode roster and Dikoreksi
 * after it.
 */
export function rosterDetailFilterFields(
  t: Dict,
  opts: { month?: string; today?: string } = {}
): FilterFieldDef[] {
  const label = (op: string) =>
    ({
      on: t.fltOpOn,
      between: t.fltOpBetween,
    })[op] ?? op;
  const bounds = opts.month ? monthBounds(opts.month) : null;
  return [
    {
      key: "date",
      label: t.lblDate,
      type: "date",
      section: "column",
      operators: operatorsFor(
        "date",
        label,
        dateOperatorsAllow(ROSTER_DETAIL_FILTER_SPEC.date.presets)
      ),
      months: t.calMonthsShort.split(","),
      date: {
        presets: datePresetOptions(
          ROSTER_DETAIL_FILTER_SPEC.date.presets,
          label
        ),
        ...(bounds
          ? {
              min: bounds.min,
              max: bounds.max,
              // Where the calendar opens: today when it is in the month, else
              // the month's first day, so it never opens on a month with no
              // pickable day.
              today:
                opts.today &&
                opts.today >= bounds.min &&
                opts.today <= bounds.max
                  ? opts.today
                  : bounds.min,
            }
          : {}),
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
    },
  ];
}
