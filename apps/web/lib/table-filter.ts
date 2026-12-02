/**
 * The Table Toolbar's filter model: what a field is, which operators it
 * offers, what a filter holds, and how filters change and match rows.
 *
 * Three types, as in the reference the owner chose (2026-12-01):
 *
 *   text   contains · does not contain · is · is empty · is not empty
 *   date   a range, one day or one month (`DateMode`) · is empty · is not empty
 *   multi  is (any of) · is not (none of) · is empty · is not empty
 *
 * The operators read in English in both languages (owner, 2026-12-02).
 * "is empty" and "is not empty" are offered only on a field that can be empty
 * (`nullable`). A field the page cannot do without is `required`: removing
 * its chip puts its default back instead of dropping it. A `locked` field is
 * fixed by the page (a department-scoped caller's own department) and has no
 * chip control at all.
 *
 * Pure, and free of React and of the dictionary, so `table-filter.test.ts`
 * covers it and both the toolbar and the URL layer share one definition.
 */

import {
  formatRange,
  inRange,
  monthOf,
  monthRange,
  rangeIssue,
  type DateMode,
  type DateRange,
  type PresetKey,
  type RangeLabels,
  type RangeLimits,
} from "./date-range";

export type TextOp = "contains" | "ncontains" | "is" | "empty" | "filled";
export type DateOp = "range" | "empty" | "filled";
export type MultiOp = "any" | "none" | "empty" | "filled";
export type FilterOp = TextOp | DateOp | MultiOp;
export type FilterType = "text" | "date" | "multi";

export type FilterOption = {
  value: string;
  label: string;
  /** A heading the option sits under in the list (e.g. "Detail masalah"). */
  group?: string;
};

export type Filter =
  | { key: string; op: "contains" | "ncontains" | "is"; value: string }
  | { key: string; op: "any" | "none"; value: string[] }
  | { key: string; op: "range"; value: DateRange }
  | { key: string; op: "empty" | "filled"; value: null };

type FieldBase = {
  key: string;
  label: string;
  /** The column can be empty, so "kosong" and "terisi" are offered. */
  nullable?: boolean;
  /** Always present; removing the chip resets it to `default`. */
  required?: boolean;
  /** Fixed by the page: always `default`, never edited or removed. */
  locked?: boolean;
  /** Not offered in the field list (a choice with one option is furniture). */
  hidden?: boolean;
  /** Fields whose change clears this one (a department under a company). */
  dependsOn?: readonly string[];
  /** The value a required or locked field starts at and returns to. */
  default?: Filter;
};

export type TextField = FieldBase & {
  type: "text";
  placeholder?: string;
  /** Narrows the operators — a search over several columns has no "adalah". */
  ops?: readonly TextOp[];
};

export type DateField = FieldBase &
  RangeLimits & {
    type: "date";
    mode?: DateMode;
    presets?: readonly PresetKey[];
  };

export type MultiField = FieldBase & {
  type: "multi";
  options: readonly FilterOption[];
  /**
   * Exactly one option: only "adalah", and choosing one replaces the last (a
   * report is one shift). Usually `required` too, so it is never "all".
   */
  single?: boolean;
};

export type FilterField = TextField | DateField | MultiField;

/**
 * How a page reads one field off a row: the value itself, or a predicate for
 * the fields that are not a column (attendance's "no tap", a unit's vacancy).
 */
export type RowAccessor<Row> =
  | ((row: Row) => string | readonly string[] | null | undefined)
  | { match: (row: Row, filter: Filter) => boolean };

export type RowAccess<Row> = Record<string, RowAccessor<Row>>;

const OPS: { [T in FilterType]: readonly FilterOp[] } = {
  text: ["contains", "ncontains", "is"],
  date: ["range"],
  multi: ["any", "none"],
};
const EMPTINESS = ["empty", "filled"] as const;

/** Operators that carry no value of their own. */
export const needsValue = (op: FilterOp): boolean =>
  op !== "empty" && op !== "filled";

export function opsFor(field: FilterField): FilterOp[] {
  if (field.type === "multi" && field.single) return ["any"];
  const narrowed = field.type === "text" ? field.ops : undefined;
  const base = narrowed ? narrowed.filter(needsValue) : [...OPS[field.type]];
  if (!field.nullable) return base;
  const emptiness = narrowed
    ? EMPTINESS.filter((op) => narrowed.includes(op))
    : [...EMPTINESS];
  return [...base, ...emptiness];
}

/** A value of the right shape for `op` with nothing chosen yet. */
function blankValue(field: FilterField, op: FilterOp): Filter {
  const { key } = field;
  if (!needsValue(op))
    return { key, op: op as "empty" | "filled", value: null };
  if (field.type === "multi")
    return { key, op: op as "any" | "none", value: [] };
  if (field.type === "date")
    return { key, op: "range", value: { from: null, to: null } };
  return { key, op: op as "contains" | "ncontains" | "is", value: "" };
}

/** A new filter for `field`: its first operator, nothing chosen. */
export function blankFilter(field: FilterField): Filter {
  return blankValue(field, opsFor(field)[0] ?? "contains");
}

/** The same filter under another operator, keeping a value that still fits. */
export function withOp(
  field: FilterField,
  filter: Filter,
  op: FilterOp
): Filter {
  if (!needsValue(op) || filter.value === null) return blankValue(field, op);
  return { ...filter, op } as Filter;
}

function dateLimits(field: DateField): RangeLimits {
  return {
    maxSpanDays: field.maxSpanDays,
    max: field.max,
    min: field.min,
    openEnded: field.openEnded,
  };
}

/** A one-ended range on a field that is not open-ended is that one day. */
function closeRange(field: DateField, range: DateRange): DateRange {
  if (field.mode === "month" && range.from)
    return monthRange(monthOf(range.from), field.max);
  if (field.mode === "day" && range.from)
    return { from: range.from, to: range.from };
  if (field.openEnded) return range;
  if (range.from && !range.to) return { from: range.from, to: range.from };
  return range;
}

/** Whether the editor's draft can be applied. */
export function isComplete(field: FilterField, filter: Filter): boolean {
  if (!needsValue(filter.op)) return true;
  switch (filter.op) {
    case "contains":
    case "ncontains":
    case "is":
      return filter.value.trim().length > 0;
    case "any":
    case "none":
      return filter.value.length > 0;
    case "range":
      return (
        field.type === "date" &&
        rangeIssue(closeRange(field, filter.value), dateLimits(field)) === null
      );
    default:
      return false;
  }
}

/**
 * Longest text a filter holds; the editor stops typing there too. The API's
 * own cap on a search or text parameter (`MAX_SEARCH_LENGTH` in
 * `apps/api/src/routes/list-filter.ts`), so what can be typed can be sent.
 */
export const FILTER_TEXT_MAX = 100;
/**
 * Most choices one filter holds: the API's own cap on a list parameter
 * (`MAX_FILTER_VALUES` in `apps/api/src/routes/list-filter.ts`), so what
 * can be picked can be sent. The editor stops offering more there.
 */
export const FILTER_VALUES_MAX = 50;

/**
 * The draft as it is stored: trimmed, ordered, within the size limits the
 * URL enforces on read (so what is applied is what a reload shows), and with
 * a closed range.
 */
export function normalize(field: FilterField, filter: Filter): Filter {
  switch (filter.op) {
    case "contains":
    case "ncontains":
    case "is":
      return {
        ...filter,
        value: filter.value.trim().slice(0, FILTER_TEXT_MAX).trim(),
      };
    case "any":
    case "none": {
      if (field.type !== "multi") return filter;
      const chosen = new Set(filter.value);
      const known = field.options
        .map((o) => o.value)
        .filter((v) => chosen.has(v));
      const unknown = [...chosen].filter((v) => !known.includes(v));
      return {
        ...filter,
        value: [...known, ...unknown].slice(
          0,
          field.single ? 1 : FILTER_VALUES_MAX
        ),
      };
    }
    case "range":
      return field.type === "date"
        ? { ...filter, value: closeRange(field, filter.value) }
        : filter;
    default:
      return filter;
  }
}

export function sameFilter(a: Filter | undefined, b: Filter | undefined) {
  if (!a || !b) return a === b;
  if (a.key !== b.key || a.op !== b.op) return false;
  if (a.value === null || b.value === null) return a.value === b.value;
  if (typeof a.value === "string") return a.value === b.value;
  if (Array.isArray(a.value) && Array.isArray(b.value))
    return (
      a.value.length === b.value.length &&
      a.value.every((v, i) => v === (b.value as string[])[i])
    );
  const x = a.value as DateRange;
  const y = b.value as DateRange;
  return x.from === y.from && x.to === y.to;
}

export const isAtDefault = (field: FilterField, filter: Filter): boolean =>
  sameFilter(field.default, filter);

const byKey = (fields: readonly FilterField[]) =>
  new Map(fields.map((f) => [f.key, f]));

/** Whether a field always has a filter: required or locked, with a default. */
const isFixed = (field: FilterField) =>
  Boolean((field.required || field.locked) && field.default);

/**
 * Filters with every required and locked field present, those first in field
 * order, then the rest as given. A locked field always holds its default,
 * whatever was asked for. Filters for unknown fields are dropped.
 */
export function ensureRequired(
  fields: readonly FilterField[],
  filters: readonly Filter[]
): Filter[] {
  const given = new Map(filters.map((f) => [f.key, f]));
  const fixed = fields.filter(isFixed).map((field) => {
    const asked = given.get(field.key);
    return field.locked || !asked ? (field.default as Filter) : asked;
  });
  const fixedKeys = new Set(fixed.map((f) => f.key));
  const known = byKey(fields);
  const rest = filters.filter((f) => !fixedKeys.has(f.key) && known.has(f.key));
  return [...fixed, ...rest];
}

/** Clears, or resets, every field that depends on `key`, all the way down. */
function dropDependents(
  fields: readonly FilterField[],
  filters: Filter[],
  key: string
): Filter[] {
  let next = filters;
  for (const field of fields) {
    if (!field.dependsOn?.includes(key)) continue;
    const had = next.find((f) => f.key === field.key);
    if (!had) continue;
    next = isFixed(field)
      ? next.map((f) => (f.key === field.key ? (field.default as Filter) : f))
      : next.filter((f) => f.key !== field.key);
    if (
      !sameFilter(
        had,
        next.find((f) => f.key === field.key)
      )
    )
      next = dropDependents(fields, next, field.key);
  }
  return next;
}

/** Adds or replaces one filter, in place, clearing its dependents on change. */
export function applyFilter(
  fields: readonly FilterField[],
  filters: readonly Filter[],
  filter: Filter
): Filter[] {
  const field = byKey(fields).get(filter.key);
  if (!field || field.locked) return [...filters];
  const before = filters.find((f) => f.key === filter.key);
  if (sameFilter(before, filter)) return [...filters];
  const next = before
    ? filters.map((f) => (f.key === filter.key ? filter : f))
    : [...filters, filter];
  return dropDependents(fields, next, filter.key);
}

/** Removes one filter; a required one goes back to its default instead. */
export function removeFilter(
  fields: readonly FilterField[],
  filters: readonly Filter[],
  key: string
): Filter[] {
  const field = byKey(fields).get(key);
  if (!field || field.locked) return [...filters];
  const before = filters.find((f) => f.key === key);
  const next = isFixed(field)
    ? filters.map((f) => (f.key === key ? (field.default as Filter) : f))
    : filters.filter((f) => f.key !== key);
  return sameFilter(
    before,
    next.find((f) => f.key === key)
  )
    ? next
    : dropDependents(fields, next, key);
}

/** "Hapus semua": required and locked fields at their default, rest gone. */
export function clearFilters(fields: readonly FilterField[]): Filter[] {
  return ensureRequired(fields, []);
}

/** Whether "Hapus semua" would change anything. */
export function canClear(
  fields: readonly FilterField[],
  filters: readonly Filter[]
): boolean {
  const cleared = clearFilters(fields);
  return (
    cleared.length !== filters.length ||
    cleared.some((f, i) => !sameFilter(f, filters[i]))
  );
}

/** Fields the "Tambah Filter" list offers: not filtered, hidden or locked. */
export function addableFields(
  fields: readonly FilterField[],
  filters: readonly Filter[]
): FilterField[] {
  const used = new Set(filters.map((f) => f.key));
  return fields.filter((f) => !f.hidden && !f.locked && !used.has(f.key));
}

/** Two short labels fit side by side; past that the chip says how many. */
const MULTI_INLINE_MAX = 22;

/** The value part of a chip: `“agus”`, `Mining, HSE`, `25 Nov – 1 Des`. */
export function chipValue(
  field: FilterField,
  filter: Filter,
  ctx: { today: string; labels: RangeLabels }
): string {
  switch (filter.op) {
    case "contains":
    case "ncontains":
    case "is":
      return `“${filter.value}”`;
    case "any":
    case "none": {
      const labelOf = (v: string) =>
        (field.type === "multi"
          ? field.options.find((o) => o.value === v)?.label
          : undefined) ?? v;
      const labels = filter.value.map(labelOf);
      const joined = labels.join(", ");
      if (
        labels.length === 1 ||
        (labels.length === 2 && joined.length <= MULTI_INLINE_MAX)
      )
        return joined;
      return `${labels[0]} +${labels.length - 1}`;
    }
    case "range":
      return formatRange(
        filter.value,
        field.type === "date" ? (field.mode ?? "range") : "range",
        ctx.today,
        ctx.labels
      );
    default:
      return "";
  }
}

const isEmptyValue = (v: string | readonly string[] | null | undefined) =>
  v === null || v === undefined || v.length === 0;

function matchOne<Row>(row: Row, filter: Filter, access: RowAccessor<Row>) {
  if (typeof access !== "function") return access.match(row, filter);
  const raw = access(row);
  switch (filter.op) {
    case "empty":
      return isEmptyValue(raw);
    case "filled":
      return !isEmptyValue(raw);
    case "contains":
    case "ncontains":
    case "is": {
      const text = (Array.isArray(raw) ? raw.join(" ") : (raw ?? ""))
        .toString()
        .toLowerCase();
      const needle = filter.value.trim().toLowerCase();
      if (filter.op === "is") return text === needle;
      const found = text.includes(needle);
      return filter.op === "contains" ? found : !found;
    }
    case "any":
    case "none": {
      const values: readonly string[] = Array.isArray(raw)
        ? raw
        : isEmptyValue(raw)
          ? []
          : [raw as string];
      const hit = values.some((v) => filter.value.includes(v));
      return filter.op === "any" ? hit : !hit;
    }
    case "range": {
      if (isEmptyValue(raw) || Array.isArray(raw)) return false;
      return inRange((raw as string).slice(0, 10), filter.value);
    }
  }
}

/**
 * A search over several columns, matched one by one: contains when one column
 * holds the needle, does-not-contain when none does. A needle never spans two
 * columns, as it would if they were joined into one text. Empty columns
 * (`null`, `undefined`) are skipped.
 */
export function columnSearch<Row>(
  texts: (row: Row) => readonly (string | null | undefined)[]
): RowAccessor<Row> {
  return {
    match: (row, filter) => {
      if (filter.op !== "contains" && filter.op !== "ncontains") return true;
      const needle = filter.value.trim().toLowerCase();
      const found = texts(row).some(
        (text) => !!text && text.toLowerCase().includes(needle)
      );
      return filter.op === "contains" ? found : !found;
    },
  };
}

/**
 * The rows every filter holds for. A filter with no accessor is ignored rather
 * than emptying the table: a field the page offers but forgot to wire should
 * look like it did nothing, not like the data vanished.
 */
export function filterRows<Row>(
  rows: readonly Row[],
  filters: readonly Filter[],
  access: RowAccess<Row>
): Row[] {
  const active = filters.filter((f) => access[f.key]);
  if (!active.length) return [...rows];
  return rows.filter((row) =>
    active.every((f) => matchOne(row, f, access[f.key] as RowAccessor<Row>))
  );
}
