import {
  ROSTER_CODES,
  ROSTER_DETAIL_CORRECTED,
  ROSTER_DETAIL_FILTER_SPEC,
  type RosterDetailFilterField,
} from "@universe/contracts";

import {
  dateOperatorsAllow,
  datePresetOptions,
  operatorsFor,
  type FilterFieldDef,
  type FilterOption,
} from "@/lib/filters";
import { fmt } from "@/lib/i18n/fmt";
import type { Dict } from "@/lib/i18n/id";
import { rosterCodeOption } from "@/lib/roster-data";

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
 * calendar is not bounded. Jabatan chooses among `positions` (the document's
 * department's, which the screen picks out of the catalogue); Kode roster among
 * the roster codes; Dikoreksi is offered only when `active` (the document in
 * force: that is where corrections are written).
 */
export function rosterDetailFilterFields(
  t: Dict,
  opts: {
    month?: string;
    today?: string;
    positions?: readonly FilterOption[];
    active?: boolean;
  } = {}
): FilterFieldDef[] {
  const label = (op: string) =>
    ({
      on: t.fltOpOn,
      between: t.fltOpBetween,
      in: t.fltOpIn,
      notin: t.fltOpNotIn,
    })[op] ?? op;
  const choice = (
    key: RosterDetailFilterField,
    name: string,
    options: readonly FilterOption[]
  ): FilterFieldDef => ({
    key,
    label: name,
    type: "choice",
    section: "column",
    operators: operatorsFor(
      "choice",
      label,
      (op) => op === "in" || op === "notin"
    ),
    options: [...options],
  });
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
    choice("position", t.fltPosition, opts.positions ?? []),
    choice(
      "code",
      t.rdFltCode,
      ROSTER_CODES.map((c) => ({ value: c, label: rosterCodeOption(t, c) }))
    ),
    ...(opts.active
      ? [
          choice(
            "corrected",
            t.rdFltCorrected,
            ROSTER_DETAIL_CORRECTED.map((v) => ({
              value: v,
              label: v === "yes" ? t.rdFltYes : t.rdFltNo,
            }))
          ),
        ]
      : []),
  ];
}
