import {
  PAST_DATE_PRESETS,
  TICKET_FILTER_SPEC,
  TICKET_MAX_RANGE_DAYS,
  TICKET_ROLES,
  TICKET_SHIFTS,
  TICKET_STATUSES,
  type TicketFilterField,
} from "@universe/contracts";

import {
  calendarLabels,
  dateOperatorsAllow,
  datePresetOptions,
  operatorsFor,
  type FilterFieldDef,
  type FilterOption,
} from "@/lib/filters";
import { fmt } from "@/lib/i18n/fmt";
import type { Dict } from "@/lib/i18n/id";

/** The choices of the pills that read a register: Departemen and Printer. */
export type TicketFilterChoices = Partial<
  Record<"department" | "printer", readonly FilterOption[]>
>;

/**
 * Tiket's filter fields (ADR-0013), in the order the menu lists them. Tanggal
 * has a default and so is always shown. Departemen is left out of the menu for
 * a department-scoped caller (`scoped`): it can only ever be their own.
 * Departemen takes its choices from the catalogue's selection list and Printer
 * from the list of every printer (a slip may sit on one switched off), not the
 * reprint dialog's active-only one.
 */
export function ticketFilterFields(
  t: Dict,
  opts: {
    today?: string;
    scoped?: boolean;
    choices?: TicketFilterChoices;
  } = {}
): FilterFieldDef[] {
  const label = (op: string) =>
    ({
      in: t.fltOpIn,
      notin: t.fltOpNotIn,
      empty: t.fltOpEmpty,
      notempty: t.fltOpNotEmpty,
      on: t.fltOpOn,
      between: t.fltOpBetween,
      today: t.fltPrToday,
      yesterday: t.fltPrYesterday,
      "last.7": t.fltPrLast7,
      "last.30": t.fltPrLast30,
    })[op] ?? op;
  const choice = (
    key: TicketFilterField,
    name: string,
    options: readonly FilterOption[]
  ): FilterFieldDef => {
    const nullable = "nullable" in TICKET_FILTER_SPEC[key];
    return {
      key,
      label: name,
      type: "choice",
      section: "column",
      operators: operatorsFor("choice", label, (op) =>
        op === "empty" || op === "notempty" ? nullable : true
      ),
      options: [...options],
    };
  };
  const roleLabel: Record<(typeof TICKET_ROLES)[number], string> = {
    standing: t.tkRoleStanding,
    spare: t.cmSpare,
  };
  const shiftLabel: Record<(typeof TICKET_SHIFTS)[number], string> = {
    day: t.shiftDay,
    night: t.shiftNight,
  };
  const statusLabel: Record<(typeof TICKET_STATUSES)[number], string> = {
    printed: t.tkStPrinted,
    failed: t.tkStFailed,
    dry: t.tkStDry,
  };
  const choices = opts.choices ?? {};
  return [
    {
      key: "date",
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
        presets: datePresetOptions(TICKET_FILTER_SPEC.date.presets, label),
        today: opts.today,
        // Only days that have happened: the list reads slips already issued.
        max: opts.today,
        maxRangeDays: TICKET_MAX_RANGE_DAYS,
        rangeTooLong: (days) => fmt(t.fltRangeTooLong, { n: days }),
        labels: calendarLabels(t),
      },
      default: { operator: "today", value: "" },
    },
    {
      ...choice("department", t.thDept, choices.department ?? []),
      ...(opts.scoped ? { hidden: true } : {}),
    },
    choice(
      "role",
      t.tkFltType,
      TICKET_ROLES.map((v) => ({ value: v, label: roleLabel[v] }))
    ),
    choice(
      "shift",
      t.thShift,
      TICKET_SHIFTS.map((v) => ({ value: v, label: shiftLabel[v] }))
    ),
    choice(
      "status",
      t.thStatus,
      TICKET_STATUSES.map((v) => ({ value: v, label: statusLabel[v] }))
    ),
    choice("printer", t.cmPrinter, choices.printer ?? []),
  ];
}
