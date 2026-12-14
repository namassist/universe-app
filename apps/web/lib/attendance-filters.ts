import {
  ATTENDANCE_FILTER_SPEC,
  ATTENDANCE_MAX_RANGE_DAYS,
  ATTENDANCE_SHIFT_CODES,
  ATTENDANCE_STATUSES,
  PAST_DATE_PRESETS,
  resolveRosterNarrowing,
  rosterShiftsShown,
  type AttendanceFilterField,
  type AttendanceShiftCode,
  type AttendanceStatus,
  type Filter,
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

/**
 * The shifts a Roster filter leaves in the list, as the empty state names them
 * ("D", "N", "D, N"). `desk` is the shift the API reported for "now": the
 * site's clock, never the browser's. `notin.D` leaves N, so the title names the
 * shift that is shown, not the one that was excluded. Read through the
 * contracts' rule, which the API narrows the list by.
 */
export const rosterShownCode = (
  filter: Filter | undefined,
  desk: AttendanceShiftCode
): string =>
  rosterShiftsShown(
    resolveRosterNarrowing(filter, desk) ?? {
      codes: [...ATTENDANCE_SHIFT_CODES],
      negate: false,
    }
  ).join(", ") || "—";

/**
 * `all` when both shifts are chosen: the explicit "Semua", never `in.D,N`. The
 * editor opens on the default's own value, `now`, which is not one of its
 * options; choosing a shift beside it drops it, so `in.now,N` is never written.
 */
export const rosterRaw = (operator: string, value: string): string => {
  const codes = value.split(",").filter((c) => c && c !== "now");
  if (!codes.length) return `${operator}.now`;
  const both = ATTENDANCE_SHIFT_CODES.every((c) => codes.includes(c));
  return operator === "in" && both ? "all" : `${operator}.${codes.join(",")}`;
};

/** The words a status is read in, in the reader's language. */
export const attendanceStatusLabels = (
  t: Dict
): Record<AttendanceStatus, string> => ({
  "no-show": t.attNoTap,
  late: t.attLate,
  "off-roster": t.attOffRoster,
  unknown: t.attUnknown,
  "on-time": t.attOnTime,
});

/** The registers the choice pills pick from (the catalogues' and the machines' selection lists). */
export type AttendanceFilterChoices = Partial<
  Record<
    "department" | "position" | "company" | "machine",
    readonly FilterOption[]
  >
>;

/**
 * Attendance's filter fields (ADR-0013), in the order the menu lists them.
 * Tanggal and Roster have a default and so are always shown. `withNow` adds
 * the option that names Roster's default as the shift "now", for the pill
 * only; the editor never offers it. `now` is the desk shift the API reported
 * (its site clock): until the first answer it is unknown and the option reads
 * "Sekarang" alone. A department-scoped caller's Departemen is
 * hidden (the API scopes regardless).
 */
export function attendanceFilterFields(
  t: Dict,
  opts: {
    today?: string;
    now?: AttendanceShiftCode;
    withNow?: boolean;
    scoped?: boolean;
    choices?: AttendanceFilterChoices;
  } = {}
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
  const now = opts.now;
  const choices = opts.choices ?? {};
  const choice = (
    key: AttendanceFilterField,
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
  const shiftLabel: Record<AttendanceShiftCode, string> = {
    D: `D — ${t.rcD}`,
    N: `N — ${t.rcN}`,
  };
  const statusLabel = attendanceStatusLabels(t);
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
        presets: datePresetOptions(ATTENDANCE_FILTER_SPEC.date.presets, label),
        today: opts.today,
        // Only days that have happened: the list reads taps.
        max: opts.today,
        maxRangeDays: ATTENDANCE_MAX_RANGE_DAYS,
        rangeTooLong: (days) => fmt(t.fltRangeTooLong, { n: days }),
        labels: calendarLabels(t),
      },
      default: { operator: "today", value: "" },
    },
    {
      ...choice(
        "roster",
        t.thRoster,
        ATTENDANCE_SHIFT_CODES.map((v) => ({ value: v, label: shiftLabel[v] }))
      ),
      options: [
        ...ATTENDANCE_SHIFT_CODES.map((v) => ({
          value: v,
          label: shiftLabel[v],
        })),
        ...(opts.withNow
          ? [
              {
                value: "now",
                label: now
                  ? fmt(t.attRosterNow, { code: now })
                  : t.attRosterNowBare,
              },
            ]
          : []),
      ],
      default: { operator: "in", value: "now" },
      allLabel: t.attRosterAll,
    },
    choice(
      "status",
      t.thStatus,
      ATTENDANCE_STATUSES.map((v) => ({ value: v, label: statusLabel[v] }))
    ),
    {
      ...choice("department", t.thDept, choices.department ?? []),
      ...(opts.scoped ? { hidden: true } : {}),
    },
    choice("position", t.fltPosition, choices.position ?? []),
    choice("company", t.thCompany, choices.company ?? []),
    choice("machine", t.attFltMachine, choices.machine ?? []),
  ];
}
