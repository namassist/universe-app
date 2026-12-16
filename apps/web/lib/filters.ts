import {
  DATE_PRESETS,
  draftRaw,
  filterValueText,
  inclusiveDays,
  OPERATORS_BY_TYPE,
  parseFilter,
  type Filter,
  type Filters,
  type FilterType,
} from "@universe/contracts";

import { fmt } from "@/lib/i18n/fmt";
import type { Dict } from "@/lib/i18n/id";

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
  /** The month title button's name, from the title it shows ("Mei 2026"). */
  pickMonth: (month: string) => string;
  prevYear: string;
  nextYear: string;
  /** What the next click does, by click state; `day` for a one-day calendar. */
  hint: { start: string; end: string; apply: string; day?: string };
};

/** The calendar's copy from the dictionary, one place for every date filter. */
export const calendarLabels = (t: Dict): CalendarLabels => ({
  months: t.calMonths.split(","),
  days: t.calDays.split(","),
  prev: t.calPrev,
  next: t.calNext,
  pickMonth: (month) => fmt(t.calPickMonth, { month }),
  prevYear: t.calPrevYear,
  nextYear: t.calNextYear,
  hint: {
    start: t.calHintStart,
    end: t.calHintEnd,
    apply: t.calHintApply,
    day: t.calHintDay,
  },
});

export type FilterSection = "column" | "other";

export type FilterOperatorDef = {
  value: string;
  label: string;
  /** Takes no value ("tanpa kode"): Terapkan needs nothing ticked. */
  noValue?: boolean;
};

export type FilterOption = { value: string; label: string };

/** What an editor hands back: an operator and its value. */
export type FilterDraft = { operator: string; value: string };

/** A date field's calendar presets: exactly those the field declares. */
export const datePresetOptions = (
  declared: readonly string[],
  label: (preset: string) => string
): { value: string; label: string }[] =>
  declared.map((value) => ({ value, label: label(value) }));

/** `operatorsFor`'s filter for a date field: a day, a range and its declared presets. */
export const dateOperatorsAllow =
  (declared: readonly string[]) =>
  (operator: string): boolean =>
    operator === "on" || operator === "between" || declared.includes(operator);

/** Why the editor refuses a date draft, or null when it may apply. */
export function dateRangeError(
  field: FilterFieldDef,
  draft: FilterDraft
): string | null {
  const max = field.date?.maxRangeDays;
  if (!max || draft.operator !== "between") return null;
  const [from, to] = draft.value.split(",");
  if (!from || !to || inclusiveDays(from, to) <= max) return null;
  return field.date?.rangeTooLong?.(max) ?? `${max}`;
}

/** An applied filter with the field it belongs to. */
export type AppliedFilter = {
  field: FilterFieldDef;
  filter: Filter;
  /** Sits at the field's default: not something the reader narrowed. */
  isDefault: boolean;
};

/** Whether `filter` is exactly what `field` is when its parameter is absent. */
export function isDefaultFilter(
  field: FilterFieldDef,
  filter: Filter
): boolean {
  if (!field.default || filter.type === "all") return false;
  const { operator, value } = field.default;
  if (filter.operator !== operator) return false;
  return (
    (filter.type === "choice" || filter.type === "set"
      ? filter.values.join(",")
      : filter.value) === value
  );
}

/**
 * The pills to draw, in field order: every applied filter, and every field
 * with a default even when the reader chose `all` (it is then `{ type: "all" }`).
 */
export function appliedFilters(
  fields: readonly FilterFieldDef[],
  filters: Filters
): AppliedFilter[] {
  return fields.flatMap((field) => {
    const filter = filters[field.key] ?? whenAbsent(field);
    return filter
      ? [{ field, filter, isDefault: isDefaultFilter(field, filter) }]
      : [];
  });
}

const ALL: Filter = { type: "all" };

/**
 * What a field with no applied filter reads as: nothing without a default,
 * `all` with one, and the default itself when the field is `required`.
 */
function whenAbsent(field: FilterFieldDef): Filter | undefined {
  if (!field.default) return undefined;
  if (!field.required) return ALL;
  const { operator, value } = field.default;
  /* The field's own default, so any preset it names is one it takes. */
  const any = { type: field.type, presets: DATE_PRESETS };
  return parseFilter(field.type, draftRaw(operator, value), any) ?? undefined;
}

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
  /**
   * What chosen values with no option read as, counted ("2 dipilih"): for a
   * field whose names arrive with the list, and so has none until they do.
   * Without it a value nobody named reads as itself.
   */
  unnamed?: (count: number) => string;
  /**
   * Values that may differ only at their end ("… (MINING OPERATION (UDU))"):
   * the pill gives each the room to say it, where the screen has it.
   */
  longValues?: boolean;
  /** Kept out of the menu (a department-scoped caller's Departemen). */
  hidden?: boolean;
  /** A date field's calendar: the value-less presets offered, and its copy. */
  date?: {
    presets: readonly { value: string; label: string }[];
    labels: CalendarLabels;
    min?: string;
    max?: string;
    today?: string;
    /** The longest range the editor accepts, in days, both ends counted. */
    maxRangeDays?: number;
    /** Why a longer range is refused ("Maksimal 62 hari"). */
    rangeTooLong?: (days: number) => string;
  };
  /**
   * What the field is when its parameter is absent. A field with a default is
   * always shown as a pill, never offered by the menu, and its × resets it to
   * this instead of removing it.
   */
  default?: FilterDraft;
  /**
   * A field with a default that cannot be `all`: absent, it reads as the
   * default. Mirrors the spec's `required`.
   */
  required?: boolean;
  /**
   * One value only, mirroring the spec's `single`: a choice edits as radios
   * (and its pill names no operator), a date as a one-day calendar.
   */
  single?: boolean;
  /**
   * Shown at its default with nothing to edit or reset (2026-12-16): a report
   * that can only be about today.
   */
  locked?: boolean;
  /** How the pill reads when the reader chose `all` ("Semua"). */
  allLabel?: string;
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
      !f.default &&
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
  if (filter.type === "all") return [field.allLabel ?? "all"];
  if (filter.type === "text") return [filter.value];
  if (filter.type === "date")
    return [dateValueText(filter, field.months ?? [])];
  const label = (v: string) => field.options?.find((o) => o.value === v)?.label;
  if (!field.unnamed) return filter.values.map((v) => label(v) ?? v);
  const named = filter.values.flatMap((v) => label(v) ?? []);
  const rest = filter.values.length - named.length;
  return rest ? [...named, field.unnamed(rest)] : named;
}

const isPreset = (operator: string) =>
  (DATE_PRESETS as readonly string[]).includes(operator);

/** A filter's operator, which `all` does not have. */
const operatorOf = (filter: Filter): string =>
  filter.type === "all" ? "" : filter.operator;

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

/** Whether the pill says the value alone, with no operator before it. */
const isValueAlone = (field: FilterFieldDef, filter: Filter): boolean =>
  filter.type === "choice" && !!field.single;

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
  const op = operatorOf(filter);
  const operator = field.operators.find((o) => o.value === op)?.label ?? op;
  const negative = (NEGATIVE as readonly string[]).includes(op);
  if (filter.type === "all")
    return {
      field: field.label,
      operator: "",
      values: valuesOf(field, filter),
      more: 0,
      negative,
    };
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
    operator: isValueAlone(field, filter) ? "" : operator,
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
  if (filter.type === "all")
    return `${field.label}: ${valuesOf(field, filter)[0]}`;
  const operator =
    field.operators.find((o) => o.value === filter.operator)?.label ??
    filter.operator;
  if (filter.type === "date" && isPreset(filter.operator))
    return `${field.label}: ${operator}`;
  if (isValueAlone(field, filter))
    return `${field.label}: ${joinValues(valuesOf(field, filter), max)}`;
  return `${field.label} ${operator} ${joinValues(valuesOf(field, filter), max)}`.trimEnd();
}

/** One pill, ready for the filter bar. */
export type PillItem = FilterDraft & {
  key: string;
  /** The whole sentence (tooltip, screen readers); the pill itself shows two values. */
  text: string;
  parts: PillParts;
  /** A field with a default: its × resets it instead of removing it. */
  resettable: boolean;
  /** A locked field: the pill is read only, with no editor and no ×. */
  locked?: boolean;
};

/**
 * Every pill a screen draws, in field order. This is the one place a filter
 * becomes a pill, so a field with a default is shown always, reads `all` when
 * the reader chose it, and is marked resettable.
 */
export function pillItems(
  fields: readonly FilterFieldDef[],
  filters: Filters
): PillItem[] {
  return appliedFilters(fields, filters).map(({ field, filter }) => ({
    key: field.key,
    operator: operatorOf(filter) || "all",
    value: filterValueText(filter),
    text: pillText(field, filter, Infinity),
    parts: pillParts(field, filter),
    resettable: field.default !== undefined && !field.locked,
    ...(field.locked ? { locked: true } : {}),
  }));
}
