import type { EmployeeFilterField, FilterType } from "@universe/contracts";

import { operatorsFor, type FilterFieldDef } from "@/lib/filters";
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
  { id: "simper", label: "cmSimper", filters: [] },
  { id: "status", label: "thStatus", filters: [] },
];

const OPERATOR_LABELS: Record<string, keyof Dict> = {
  contains: "fltOpContains",
  notcontains: "fltOpNotContains",
  eq: "fltOpEq",
};

/** The register's filter fields in column order, labelled in `t`'s language. */
export function registerFilterFields(t: Dict): FilterFieldDef[] {
  return REGISTER_COLUMNS.flatMap((column) =>
    column.filters.map((f): FilterFieldDef => ({
      key: f.key,
      label: t[f.label],
      type: f.type,
      section: "column",
      operators: operatorsFor(f.type, (op) => {
        const key = OPERATOR_LABELS[op];
        return key ? t[key] : op;
      }),
    }))
  );
}
