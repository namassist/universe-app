import {
  DATE_PRESETS,
  type EmployeeFilterField,
  type FilterType,
} from "@universe/contracts";

import {
  operatorsFor,
  type FilterFieldDef,
  type FilterOptionDef,
} from "@/lib/filters";
import type { Dict } from "@/lib/i18n/id";

/**
 * The register's columns, in the order the table shows them. A column declares
 * the filter fields it owns, and the add-filter menu is derived from this list,
 * so a column added here with a filter appears in the menu in its place.
 * (Departemen, Jabatan, SIMPER and Status gain theirs in later tickets under
 * #88; until then Departemen and Status keep their selects.)
 */
export const REGISTER_COLUMNS: readonly {
  id: string;
  label: keyof Dict;
  filters: readonly {
    key: EmployeeFilterField;
    type: FilterType;
    label: keyof Dict;
  }[];
}[] = [
  {
    id: "name",
    label: "thNama",
    filters: [{ key: "name", type: "text", label: "thNama" }],
  },
  {
    id: "nik",
    label: "cmNik",
    filters: [{ key: "nik", type: "text", label: "cmNik" }],
  },
  { id: "department", label: "thDept", filters: [] },
  { id: "position", label: "thPos", filters: [] },
  {
    id: "simper",
    label: "cmSimper",
    // Kategori SIMPER joins ahead of these in its own ticket.
    filters: [
      { key: "simperCode", type: "set", label: "fltSimperCode" },
      { key: "simperExp", type: "date", label: "fltSimperExp" },
    ],
  },
  { id: "status", label: "thStatus", filters: [] },
];

const OPERATOR_LABELS: Record<string, keyof Dict> = {
  contains: "fltOpContains",
  notcontains: "fltOpNotContains",
  eq: "fltOpEq",
  on: "fltOpOn",
  between: "fltOpBetween",
  expired: "fltPrExpired",
  "within.7": "fltPrWithin7",
  "within.30": "fltPrWithin30",
  "within.60": "fltPrWithin60",
  empty: "fltPrEmpty",
};

/** A set's operators read differently: `empty` there is "tanpa kode". */
const SET_OPERATOR_LABELS: Record<string, keyof Dict> = {
  any: "fltOpAny",
  all: "fltOpAll",
  none: "fltOpNone",
  empty: "fltOpNoCode",
};

/** The catalogues a set field's values are picked from, by field. */
export type RegisterOptions = Partial<
  Record<EmployeeFilterField, FilterOptionDef[]>
>;

/** The register's filter fields in column order, labelled in `t`'s language. */
export function registerFilterFields(
  t: Dict,
  /** The browser's calendar date, ISO; marks today on the calendar. */
  today?: string,
  options: RegisterOptions = {}
): FilterFieldDef[] {
  const label = (op: string) => {
    const key = OPERATOR_LABELS[op];
    return key ? t[key] : op;
  };
  const months = t.calMonthsShort.split(",");
  return REGISTER_COLUMNS.flatMap((column) =>
    column.filters.map((f): FilterFieldDef => {
      const field: FilterFieldDef = {
        key: f.key,
        label: t[f.label],
        type: f.type,
        section: "column",
        operators: operatorsFor(f.type, (op) => {
          const key = f.type === "set" ? SET_OPERATOR_LABELS[op] : undefined;
          return key ? t[key] : label(op);
        }),
        ...(options[f.key] ? { options: options[f.key] } : {}),
      };
      if (f.type !== "date") return field;
      // SIMPER expiry looks ahead as well as back, so it sets no maximum.
      return {
        ...field,
        months,
        date: {
          presets: DATE_PRESETS.map((value) => ({
            value,
            label: label(value),
          })),
          today,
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
      };
    })
  );
}

/** The browser's calendar date as ISO, the day the calendar marks as today. */
export function localToday(now = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}
