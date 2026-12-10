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

export type FilterOperatorDef = {
  value: string;
  label: string;
  /** Takes no value ("tanpa kode"): Terapkan needs nothing ticked. */
  noValue?: boolean;
};

/** A choosable value of a set field, by id, with the name the screen shows. */
export type FilterOptionDef = { value: string; label: string };

export type FilterFieldDef = {
  /** The query parameter, the same in the URL and the API. */
  key: string;
  label: string;
  type: FilterType;
  /** A table column's field, or one the table does not show (Lainnya). */
  section: FilterSection;
  operators: FilterOperatorDef[];
  /** The values a set field offers; pills read ids back through it. */
  options?: FilterOptionDef[];
  /** Kept out of the menu (a department-scoped caller's Departemen). */
  hidden?: boolean;
};

export type MenuSection = { section: FilterSection; fields: FilterFieldDef[] };

/** The operators a field type allows, labelled by the caller's dictionary. */
export const operatorsFor = (
  type: FilterType,
  label: (operator: string) => string
): FilterOperatorDef[] =>
  OPERATORS_BY_TYPE[type].map((value) => ({
    value,
    label: label(value),
    ...(value === "empty" ? { noValue: true } : {}),
  }));

/** An editor's draft as the grammar's parameter value: `any.a,b` or `empty`. */
export const draftRaw = (draft: { operator: string; value: string }): string =>
  draft.value ? `${draft.operator}.${draft.value}` : draft.operator;

/** An applied filter as an editor's draft value (a set's ids, comma-joined). */
export const draftValue = (filter: Filter): string =>
  filter.type === "set" ? filter.values.join(",") : filter.value;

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
  const name = new Map(field.options?.map((o) => [o.value, o.label]));
  // An id the catalogue no longer lists still reads as something.
  return filter.values.map((v) => name.get(v) ?? v);
}

/** An applied filter as a pill reads: "Nama berisi budi". */
export function pillText(field: FilterFieldDef, filter: Filter): string {
  const operator =
    field.operators.find((o) => o.value === filter.operator)?.label ??
    filter.operator;
  const values = joinValues(valuesOf(field, filter));
  return values
    ? `${field.label} ${operator} ${values}`
    : `${field.label} ${operator}`;
}
