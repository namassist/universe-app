import {
  DATE_PRESETS,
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

/** The calendar's copy; `components/ui/calendar` takes it as its labels. */
export type CalendarLabels = {
  /** January first, twelve entries. */
  months: readonly string[];
  /** Monday first, seven short names. */
  days: readonly string[];
  prev: string;
  next: string;
  /** What the next click does, by click state. */
  hint: { start: string; end: string; apply: string };
};

export type FilterSection = "column" | "other";

export type FilterOperatorDef = {
  value: string;
  label: string;
  /** Takes no value ("tanpa kode"): Terapkan needs nothing ticked. */
  noValue?: boolean;
};

export type FilterOption = { value: string; label: string };

export type FilterFieldDef = {
  /** The query parameter, the same in the URL and the API. */
  key: string;
  label: string;
  type: FilterType;
  /** A table column's field, or one the table does not show (Lainnya). */
  section: FilterSection;
  operators: FilterOperatorDef[];
  /** A choice or set field's closed list; the pill shows their labels. */
  options?: FilterOption[];
  /** Kept out of the menu (a department-scoped caller's Departemen). */
  hidden?: boolean;
  /** A date field's calendar: the value-less presets offered, and its copy. */
  date?: {
    presets: readonly { value: string; label: string }[];
    labels: CalendarLabels;
    min?: string;
    max?: string;
    today?: string;
  };
  /** Short month names, January first, for a date pill. */
  months?: readonly string[];
};

export type MenuSection = { section: FilterSection; fields: FilterFieldDef[] };

/** Operators that carry no value, by field type. */
const NO_VALUE: Partial<Record<FilterType, readonly string[]>> = {
  set: ["empty"],
  choice: ["empty", "notempty"],
};

/** The operators a field type allows, labelled by the caller's dictionary. */
export const operatorsFor = (
  type: FilterType,
  label: (operator: string) => string,
  allow: (operator: string) => boolean = () => true
): FilterOperatorDef[] =>
  OPERATORS_BY_TYPE[type].filter(allow).map((value) => ({
    value,
    label: label(value),
    ...(NO_VALUE[type]?.includes(value) ? { noValue: true } : {}),
  }));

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

/** "15 Jan 2027"; `months` are the short names, January first. */
function dayText(iso: string, months: readonly string[], year = true): string {
  const month = months[Number(iso.slice(5, 7)) - 1] ?? iso.slice(5, 7);
  const text = `${Number(iso.slice(8, 10))} ${month}`;
  return year ? `${text} ${iso.slice(0, 4)}` : text;
}

/**
 * A date filter's value: "15 Jan 2027", or "1 Jan – 31 Mar 2027" for a range
 * (the year is written once when both ends share it).
 */
export function dateValueText(
  filter: { operator: string; value: string },
  months: readonly string[]
): string {
  const [from = "", to = ""] = filter.value.split(",");
  if (filter.operator !== "between" || !to) return dayText(from, months);
  const sameYear = from.slice(0, 4) === to.slice(0, 4);
  return `${dayText(from, months, !sameYear)} – ${dayText(to, months)}`;
}

function valuesOf(field: FilterFieldDef, filter: Filter): string[] {
  if (filter.type === "text") return [filter.value];
  if (filter.type === "date")
    return [dateValueText(filter, field.months ?? [])];
  const label = (v: string) =>
    field.options?.find((o) => o.value === v)?.label ?? v;
  return filter.values.map(label);
}

const isPreset = (operator: string) =>
  (DATE_PRESETS as readonly string[]).includes(operator);

/** Operators that read as the opposite of the plain one; a pill marks them. */
const NEGATIVE = ["notin", "notcontains", "none"] as const;

/** A pill's parts, so it can show the field, the operator and the values apart. */
export type PillParts = {
  field: string;
  /** Empty for a date preset, where the preset is the whole value. */
  operator: string;
  /** The first values; the rest are only counted in `more`. */
  values: string[];
  more: number;
  negative: boolean;
};

/**
 * What a pill is made of. `pillText` is the same filter as one sentence, kept
 * for the tooltip and for screen readers; this is what the eye scans: a bold
 * field, a dim operator, the values as chips, and an operator that excludes
 * (bukan salah satu dari, tidak berisi, tidak punya) told apart by colour.
 */
export function pillParts(
  field: FilterFieldDef,
  filter: Filter,
  max = 2
): PillParts {
  const operator =
    field.operators.find((o) => o.value === filter.operator)?.label ??
    filter.operator;
  const negative = (NEGATIVE as readonly string[]).includes(filter.operator);
  if (filter.type === "date" && isPreset(filter.operator))
    return {
      field: field.label,
      operator: "",
      values: [operator],
      more: 0,
      negative,
    };
  const all = valuesOf(field, filter).filter((v) => v !== "");
  return {
    field: field.label,
    operator,
    values: all.slice(0, max),
    more: Math.max(0, all.length - max),
    negative,
  };
}

/**
 * An applied filter as a pill reads: "Nama berisi budi", "Masa berlaku SIMPER
 * pada 15 Jan 2027", and for a value-less preset "Masa berlaku SIMPER: Sudah
 * kedaluwarsa".
 */
export function pillText(
  field: FilterFieldDef,
  filter: Filter,
  max = 3
): string {
  const operator =
    field.operators.find((o) => o.value === filter.operator)?.label ??
    filter.operator;
  if (filter.type === "date" && isPreset(filter.operator))
    return `${field.label}: ${operator}`;
  return `${field.label} ${operator} ${joinValues(valuesOf(field, filter), max)}`.trimEnd();
}
