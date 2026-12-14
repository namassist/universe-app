import {
  FTW_CATEGORIES,
  FTW_EMPLOYEE_STATUSES,
  FTW_FILTER_SPEC,
  FTW_HALVES,
  FTW_LATE_FILTERS,
  FTW_MAX_RANGE_DAYS,
  FTW_ROSTER_FILTERS,
  ftwHalfAt,
  PAST_DATE_PRESETS,
  type FtwFilterField,
  type FtwHalf,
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

/** The upload half the browser's clock is in: what Shift's default means to a reader. */
export const halfNow = (now = new Date()): FtwHalf =>
  ftwHalfAt(
    [now.getHours(), now.getMinutes(), now.getSeconds()]
      .map((n) => String(n).padStart(2, "0"))
      .join(":")
  );

/** `all` when both halves are chosen: the explicit "every shift", never `in.1,2`. */
export const shiftRaw = (operator: string, value: string): string => {
  const halves = value.split(",").filter(Boolean);
  const both = FTW_HALVES.every((h) => halves.includes(h));
  return operator === "in" && both ? "all" : `${operator}.${value}`;
};

/** The register's catalogues the choice pills pick from (their selection lists). */
export type FtwFilterCatalogues = Partial<
  Record<"department" | "position" | "mess", readonly FilterOption[]>
>;

/**
 * Monitoring FTW's filter fields (ADR-0013), in the order the menu lists them.
 * Shift and Tanggal have a default and so are always shown. `withNow` adds the
 * option that names Shift's default as the half "now", for the pill only; the
 * editor never offers it. Departemen, Jabatan and Mess take their choices from
 * the catalogues' selection lists.
 */
export function ftwFilterFields(
  t: Dict,
  opts: {
    today?: string;
    now?: FtwHalf;
    withNow?: boolean;
    catalogues?: FtwFilterCatalogues;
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
  const key = (k: FtwFilterField) => k;
  const now = opts.now ?? halfNow();
  const choice = (
    k: FtwFilterField,
    name: string,
    options: readonly FilterOption[]
  ): FilterFieldDef => {
    const nullable = "nullable" in FTW_FILTER_SPEC[k];
    return {
      key: k,
      label: name,
      type: "choice",
      section: "column",
      operators: operatorsFor("choice", label, (op) =>
        op === "empty" || op === "notempty" ? nullable : true
      ),
      options: [...options],
    };
  };
  const cat = opts.catalogues ?? {};
  const statusLabel: Record<(typeof FTW_EMPLOYEE_STATUSES)[number], string> = {
    aktif: t.stAktif,
    standby: t.stStandby,
    induction: t.stStandbyInduction,
    nonaktif: t.stNonaktif,
  };
  const categoryLabel: Record<(typeof FTW_CATEGORIES)[number], string> = {
    tidak: t.ftwFltTidak,
    istirahat: t.ftwFltIstirahat,
    fit: t.ftwFltFit,
    belum: t.ftwStatBelum,
  };
  const rosterLabel: Record<(typeof FTW_ROSTER_FILTERS)[number], string> = {
    D: "D",
    N: "N",
    other: t.ftwFltRosterOther,
  };
  const lateLabel: Record<(typeof FTW_LATE_FILTERS)[number], string> = {
    yes: t.ftwFltLate,
    no: t.ftwFltOnTime,
  };
  return [
    choice("department", t.thDept, cat.department ?? []),
    choice("position", t.fltPosition, cat.position ?? []),
    choice("mess", t.cmMess, cat.mess ?? []),
    choice(
      "employeeStatus",
      t.thEmpStatus,
      FTW_EMPLOYEE_STATUSES.map((v) => ({ value: v, label: statusLabel[v] }))
    ),
    choice(
      "roster",
      t.thRoster,
      FTW_ROSTER_FILTERS.map((v) => ({ value: v, label: rosterLabel[v] }))
    ),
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
    choice(
      "ftw",
      t.thStatus,
      FTW_CATEGORIES.map((v) => ({ value: v, label: categoryLabel[v] }))
    ),
    choice(
      "late",
      t.ftwFltSent,
      FTW_LATE_FILTERS.map((v) => ({ value: v, label: lateLabel[v] }))
    ),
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
