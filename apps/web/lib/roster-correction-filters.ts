import {
  isRosterCode,
  ROSTER_CODES,
  ROSTER_CORRECTION_FILTER_SPEC,
  ROSTER_CORRECTION_STATUSES,
  type RosterCorrectionFilterField,
  type RosterCorrectionStatus,
} from "@universe/contracts";

import {
  dateOperatorsAllow,
  datePresetOptions,
  operatorsFor,
  type FilterFieldDef,
  type FilterOption,
} from "@/lib/filters";
import type { Dict } from "@/lib/i18n/id";
import { rosterCodeOption } from "@/lib/roster-data";

/** `all` when every status is chosen: the explicit Semua, never `in.active,withdrawn`. */
export const statusRaw = (operator: string, value: string): string => {
  const chosen = value.split(",").filter(Boolean);
  const every = ROSTER_CORRECTION_STATUSES.every((s) => chosen.includes(s));
  return operator === "in" && every ? "all" : `${operator}.${value}`;
};

/** The choices the pills pick from; Departemen and Dibuat oleh are read from the API. */
export type RosterCorrectionFilterChoices = Partial<
  Record<"department" | "createdBy", readonly FilterOption[]>
>;

/**
 * Koreksi Roster's filter fields (ADR-0013), in the order the menu lists them.
 * Status has a default and so is always shown, with Semua as the explicit
 * choice of both. Tanggal has none: its calendar reaches days ahead, because
 * corrections are mostly made for tomorrow and the days after. A department-
 * scoped caller's Departemen is hidden (the API scopes regardless).
 */
export function rosterCorrectionFilterFields(
  t: Dict,
  opts: {
    today?: string;
    scoped?: boolean;
    choices?: RosterCorrectionFilterChoices;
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
    })[op] ?? op;
  const spec = ROSTER_CORRECTION_FILTER_SPEC;
  const choice = (
    key: RosterCorrectionFilterField,
    name: string,
    options: readonly FilterOption[]
  ): FilterFieldDef => {
    const nullable = "nullable" in spec[key];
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
  const choices = opts.choices ?? {};
  const codes = ROSTER_CODES.filter(isRosterCode).map((code) => ({
    value: code,
    label: rosterCodeOption(t, code),
  }));
  const statusLabel: Record<RosterCorrectionStatus, string> = {
    active: t.rcFltActive,
    withdrawn: t.rcStRevoked,
  };
  return [
    {
      key: "date",
      label: t.lblDate,
      type: "date",
      section: "column",
      operators: operatorsFor(
        "date",
        label,
        dateOperatorsAllow(spec.date.presets)
      ),
      months: t.calMonthsShort.split(","),
      date: {
        presets: datePresetOptions(spec.date.presets, label),
        today: opts.today,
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
    {
      ...choice("department", t.thDept, choices.department ?? []),
      ...(opts.scoped ? { hidden: true } : {}),
    },
    {
      key: "status",
      label: t.thStatus,
      type: "choice",
      section: "column",
      operators: operatorsFor(
        "choice",
        label,
        (op) => op === "in" || op === "notin"
      ),
      options: ROSTER_CORRECTION_STATUSES.map((value) => ({
        value,
        label: statusLabel[value],
      })),
      default: { operator: "in", value: "active" },
      allLabel: t.rcFltAll,
    },
    choice("toCode", t.rcFltToCode, codes),
    choice("fromCode", t.rcFltFromCode, codes),
    choice("createdBy", t.rcFltBy, choices.createdBy ?? []),
  ];
}
