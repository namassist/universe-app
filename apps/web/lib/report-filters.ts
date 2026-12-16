import {
  REPORT_DATE_FIELD,
  REPORT_TODAY_ONLY,
  reportFilterSpec,
  type ReportKind,
  type ShiftKind,
} from "@universe/contracts";

import {
  calendarLabels,
  datePresetOptions,
  operatorsFor,
  type FilterFieldDef,
} from "@/lib/filters";
import { fmt } from "@/lib/i18n/fmt";
import type { Dict } from "@/lib/i18n/id";

/** A position as the report list names it. */
type Position = { id: string; name: string };

/**
 * One report's filter fields (ADR-0013), for the pill builder. Tanggal and
 * Shift are required: always shown, never in the menu, their × back to the
 * default. A report about the whole day shows Tanggal locked to today and has
 * no Shift.
 *
 * `withNow` adds the option that names Shift's default, for the pill only; the
 * editor never offers it. `now` is the desk shift the API reported (its site
 * clock): until the first answer it is unknown and the option reads "Sekarang"
 * alone. `today` only marks the calendar.
 *
 * Posisi offers `positions`, those the sheet holds. `chosen` are those the URL
 * names: one the sheet does not hold is offered too, so its pill reads as a
 * name and it can be unticked.
 */
export function reportFilterFields(
  t: Dict,
  kind: ReportKind,
  opts: {
    today?: string;
    now?: ShiftKind;
    withNow?: boolean;
    positions?: readonly Position[];
    chosen?: readonly Position[];
  } = {}
): FilterFieldDef[] {
  const label = (op: string) =>
    ({
      in: t.fltOpIn,
      notin: t.fltOpNotIn,
      on: t.fltOpOn,
      today: t.fltPrToday,
      yesterday: t.fltPrYesterday,
    })[op] ?? op;
  const presets: readonly string[] = REPORT_DATE_FIELD.presets;
  const todayOnly = REPORT_TODAY_ONLY[kind];
  const date: FilterFieldDef = {
    key: "date",
    label: t.lblDate,
    type: "date",
    section: "column",
    operators: operatorsFor(
      "date",
      label,
      (op) => op === "on" || presets.includes(op)
    ),
    months: t.calMonthsShort.split(","),
    date: {
      presets: datePresetOptions(presets, label),
      today: opts.today,
      labels: calendarLabels(t),
    },
    default: { operator: "today", value: "" },
    required: true,
    single: true,
    ...(todayOnly ? { locked: true } : {}),
  };
  const held = opts.positions ?? [];
  const position: FilterFieldDef[] =
    "position" in reportFilterSpec(kind)
      ? [
          {
            key: "position",
            label: t.rptPosition,
            type: "choice",
            section: "column",
            operators: operatorsFor(
              "choice",
              label,
              (op) => op === "in" || op === "notin"
            ),
            options: [
              ...held,
              ...(opts.chosen ?? []).filter(
                (c) => !held.some((p) => p.id === c.id)
              ),
            ].map((p) => ({ value: p.id, label: p.name })),
          },
        ]
      : [];
  if (todayOnly) return [date, ...position];

  const shifts: Record<ShiftKind, string> = {
    day: t.shiftDay,
    night: t.shiftNight,
  };
  const shift: FilterFieldDef = {
    key: "shift",
    label: t.rptShift,
    type: "choice",
    section: "column",
    operators: operatorsFor("choice", label, (op) => op === "in"),
    options: [
      { value: "day", label: shifts.day },
      { value: "night", label: shifts.night },
      ...(opts.withNow
        ? [
            {
              value: "now",
              label: opts.now
                ? fmt(t.rptShiftNow, { shift: shifts[opts.now] })
                : t.attRosterNowBare,
            },
          ]
        : []),
    ],
    default: { operator: "in", value: "now" },
    required: true,
    single: true,
  };
  return [date, shift, ...position];
}
