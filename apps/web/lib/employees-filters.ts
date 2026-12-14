import {
  EMPLOYEE_FILTER_SPEC,
  EXPIRY_DATE_PRESETS,
  type EmployeeFilterField,
  type FilterSpec,
  type FilterType,
} from "@universe/contracts";

import {
  dateOperatorsAllow,
  datePresetOptions,
  operatorsFor,
  type FilterFieldDef,
  type FilterOption,
} from "@/lib/filters";
import type { Dict } from "@/lib/i18n/id";

/**
 * The register's columns, in the order the table shows them. A column declares
 * the filter fields it owns, and the add-filter menu is derived from this list,
 * so a column added here with a filter appears in the menu in its place.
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
  // Identity columns own no filter: the search box already matches them (and
  // the email, company, position and department), and a text filter on them
  // offers nothing the search does not (ADR-0013, "what earns a filter").
  { id: "name", label: "thNama", filters: [] },
  { id: "nik", label: "cmNik", filters: [] },
  {
    id: "department",
    label: "thDept",
    filters: [{ key: "department", type: "choice", label: "thDept" }],
  },
  {
    id: "position",
    label: "thPos",
    filters: [{ key: "position", type: "choice", label: "fltPosition" }],
  },
  {
    id: "simper",
    label: "cmSimper",
    filters: [
      { key: "simperCategory", type: "choice", label: "fltSimperCat" },
      { key: "simperCode", type: "set", label: "fltSimperCode" },
      { key: "simperExp", type: "date", label: "fltSimperExp" },
    ],
  },
  {
    id: "status",
    label: "thStatus",
    filters: [{ key: "status", type: "choice", label: "thStatus" }],
  },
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
  in: "fltOpIn",
  notin: "fltOpNotIn",
};

/** A choice's value-less operators read as words, not as the date presets. */
const CHOICE_EMPTY_LABELS: Record<string, keyof Dict> = {
  empty: "fltOpEmpty",
  notempty: "fltOpNotEmpty",
};

/** A set's operators read differently: `empty` there is "tanpa kode". */
const SET_OPERATOR_LABELS: Record<string, keyof Dict> = {
  any: "fltOpAny",
  all: "fltOpAll",
  none: "fltOpNone",
  empty: "fltOpNoCode",
};

/** What the register offers a choice field, by field. */
export type RegisterFilterContext = {
  /** A department-scoped caller never sees the Departemen field. */
  scoped: boolean;
  /** Active departments. */
  departments: readonly FilterOption[];
  /**
   * The Jabatan options, already narrowed to the Departemen filter and the
   * caller's scope (`positionOptions`).
   */
  positions: readonly FilterOption[];
  /** The SIMPER categories' catalogue. */
  simperCategories: readonly FilterOption[];
  /** Active SIMPER codes. */
  simperCodes?: readonly FilterOption[];
  /**
   * Choice and set fields whose options could not be loaded, such as a caller
   * without master view rights (403). They are left out of the menu: an editor
   * on an empty list is a dead end with nothing to say why.
   */
  unavailable?: readonly string[];
};

/** Fields whose column is never empty offer no `empty` operators. */
const isNullable = (key: EmployeeFilterField): boolean =>
  (EMPLOYEE_FILTER_SPEC[key] as FilterSpec[string]).nullable === true;

/** The register's filter fields in column order, labelled in `t`'s language. */
export function registerFilterFields(
  t: Dict,
  /** The browser's calendar date, ISO; marks today on the calendar. */
  today?: string,
  ctx: RegisterFilterContext = {
    scoped: false,
    departments: [],
    positions: [],
    simperCategories: [],
  }
): FilterFieldDef[] {
  const label = (op: string) => {
    const key = OPERATOR_LABELS[op];
    return key ? t[key] : op;
  };
  const months = t.calMonthsShort.split(",");
  const options: Record<string, FilterOption[]> = {
    department: [...ctx.departments],
    position: [...ctx.positions],
    simperCategory: [...ctx.simperCategories],
    simperCode: [...(ctx.simperCodes ?? [])],
    status: [
      { value: "aktif", label: t.stAktif },
      { value: "standby", label: t.stStandby },
      { value: "nonaktif", label: t.stNonaktif },
    ],
  };
  return REGISTER_COLUMNS.flatMap((column) =>
    column.filters.map((f): FilterFieldDef => {
      const field: FilterFieldDef = {
        key: f.key,
        label: t[f.label],
        type: f.type,
        section: "column",
        // Only a nullable choice offers `empty` and `notempty`; a date field
        // keeps its `empty` preset.
        operators: operatorsFor(
          f.type,
          (op) => {
            if (f.type === "set") {
              const key = SET_OPERATOR_LABELS[op];
              if (key) return t[key];
            }
            if (f.type === "choice") {
              const key = CHOICE_EMPTY_LABELS[op];
              if (key) return t[key];
            }
            return label(op);
          },
          f.type === "choice"
            ? (op) => !(op in CHOICE_EMPTY_LABELS) || isNullable(f.key)
            : f.type === "date"
              ? dateOperatorsAllow(EXPIRY_DATE_PRESETS)
              : undefined
        ),
        ...(f.type === "choice" || f.type === "set"
          ? { options: options[f.key] ?? [] }
          : {}),
        ...((f.key === "department" && ctx.scoped) ||
        ctx.unavailable?.includes(f.key)
          ? { hidden: true }
          : {}),
      };
      if (f.type !== "date") return field;
      // SIMPER expiry looks ahead as well as back, so it sets no maximum.
      return {
        ...field,
        months,
        date: {
          presets: datePresetOptions(EXPIRY_DATE_PRESETS, label),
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
