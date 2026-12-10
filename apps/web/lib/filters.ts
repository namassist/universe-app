import {
  OPERATORS_BY_TYPE,
  type Filter,
  type Filters,
  type FilterType,
} from "@universe/contracts";

/*
 * The data-agnostic half of the list filter pattern (ADR-0013): what a screen
 * declares about a field, which fields the add-filter menu offers, and how an
 * applied filter reads as a pill. The grammar itself lives in
 * `@universe/contracts`; the components in `components/ui/filter-bar.tsx`
 * render what is declared here. A new field type adds a case to `valuesOf` and
 * a value editor, and nothing else in this file changes.
 */

export type FilterSection = "column" | "other";

export type FilterOperatorDef = { value: string; label: string };

export type FilterOption = { value: string; label: string };

export type FilterFieldDef = {
  /** The query parameter, the same in the URL and the API. */
  key: string;
  label: string;
  type: FilterType;
  /** A table column's field, or one the table does not show (Lainnya). */
  section: FilterSection;
  operators: FilterOperatorDef[];
  /** A choice field's closed list; the pill shows their labels. */
  options?: FilterOption[];
  /** Kept out of the menu (a department-scoped caller's Departemen). */
  hidden?: boolean;
};

export type MenuSection = { section: FilterSection; fields: FilterFieldDef[] };

/** The operators a field type allows, labelled by the caller's dictionary. */
export const operatorsFor = (
  type: FilterType,
  label: (operator: string) => string,
  allow: (operator: string) => boolean = () => true
): FilterOperatorDef[] =>
  OPERATORS_BY_TYPE[type]
    .filter(allow)
    .map((value) => ({ value, label: label(value) }));

/**
 * The menu's content: used and hidden fields removed, narrowed by what was
 * typed, grouped into the columns' section and then Lainnya. A section with
 * nothing in it is left out, so an empty Lainnya never shows.
 */
export function menuSections(
  fields: readonly FilterFieldDef[],
  applied: Filters,
  query = ""
): MenuSection[] {
  const needle = query.trim().toLowerCase();
  const offered = fields.filter(
    (f) =>
      !f.hidden &&
      !(f.key in applied) &&
      (!needle || f.label.toLowerCase().includes(needle))
  );
  return (["column", "other"] as const)
    .map((section) => ({
      section,
      fields: offered.filter((f) => f.section === section),
    }))
    .filter((s) => s.fields.length > 0);
}

/** The first few values, then "+N" for the rest. */
export function joinValues(values: readonly string[], max = 3): string {
  const shown = values.slice(0, max).join(", ");
  return values.length > max ? `${shown} +${values.length - max}` : shown;
}

function valuesOf(field: FilterFieldDef, filter: Filter): string[] {
  if (filter.type === "text") return [filter.value];
  const label = (v: string) =>
    field.options?.find((o) => o.value === v)?.label ?? v;
  return filter.values.map(label);
}

/** An applied filter as a pill reads: "Nama berisi budi". */
export function pillText(field: FilterFieldDef, filter: Filter): string {
  const operator =
    field.operators.find((o) => o.value === filter.operator)?.label ??
    filter.operator;
  return `${field.label} ${operator} ${joinValues(valuesOf(field, filter))}`.trimEnd();
}
