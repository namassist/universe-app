import type { EmployeeFilterField, FilterType } from "@universe/contracts";

import {
  operatorsFor,
  type FilterFieldDef,
  type FilterOption,
} from "@/lib/filters";
import type { Dict } from "@/lib/i18n/id";

/**
 * The register's columns, in the order the table shows them. A column declares
 * the filter fields it owns, and the add-filter menu is derived from this list,
 * so a column added here with a filter appears in the menu in its place.
 * (Jabatan and SIMPER gain theirs in later tickets under #88.)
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
  {
    id: "department",
    label: "thDept",
    filters: [{ key: "department", type: "choice", label: "thDept" }],
  },
  { id: "position", label: "thPos", filters: [] },
  { id: "simper", label: "cmSimper", filters: [] },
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
  in: "fltOpIn",
  notin: "fltOpNotIn",
};

/** What the register offers a choice field, by field. */
export type RegisterFilterContext = {
  /** A department-scoped caller never sees the Departemen field. */
  scoped: boolean;
  /** Active departments. */
  departments: readonly FilterOption[];
};

const NO_VALUE_OPERATORS = new Set(["empty", "notempty"]);

/** The register's filter fields in column order, labelled in `t`'s language. */
export function registerFilterFields(
  t: Dict,
  ctx: RegisterFilterContext = { scoped: false, departments: [] }
): FilterFieldDef[] {
  const options: Record<string, FilterOption[]> = {
    department: [...ctx.departments],
    status: [
      { value: "aktif", label: t.stAktif },
      { value: "standby", label: t.stStandby },
      { value: "nonaktif", label: t.stNonaktif },
    ],
  };
  return REGISTER_COLUMNS.flatMap((column) =>
    column.filters.map((f): FilterFieldDef => ({
      key: f.key,
      label: t[f.label],
      type: f.type,
      section: "column",
      // Neither register choice field is nullable, so no empty operators.
      operators: operatorsFor(
        f.type,
        (op) => {
          const key = OPERATOR_LABELS[op];
          return key ? t[key] : op;
        },
        (op) => !NO_VALUE_OPERATORS.has(op)
      ),
      ...(f.type === "choice" ? { options: options[f.key] ?? [] } : {}),
      ...(f.key === "department" && ctx.scoped ? { hidden: true } : {}),
    }))
  );
}
