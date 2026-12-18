/**
 * The list filter grammar (ADR-0013), shared by the browser's URL state, the
 * server's prefetch and the API, so none of them can disagree about what a
 * filter means.
 *
 * One filter is one query parameter, named after its field, whose value reads
 * `operator.value`: `name=contains.budi`. The value is everything after the
 * first dot, so it may hold dots itself. Query-string encoding is the
 * transport's job (`URLSearchParams`), not this module's.
 *
 * Adding a field type is one entry in `CODECS` plus one member of `Filter`:
 * every function below is generic over the codec, so the callers do not change.
 * A malformed or unknown parameter is dropped on its own (ADR-0012 reads every
 * malformed value as its default), and a filter at its default is not written.
 */

export const TEXT_OPERATORS = ["contains", "notcontains", "eq"] as const;
export type TextOperator = (typeof TEXT_OPERATORS)[number];

/** Case-insensitive; `%`, `_` and `\` mean themselves. */
export type TextFilter = {
  type: "text";
  operator: TextOperator;
  value: string;
};

/**
 * Value-less presets relative to today, so a saved link stays relative. The
 * expiry presets look ahead (`within.N`) or at the empty column; the past ones
 * (2026-12-14) look back from today, today included (`last.7` is today and the
 * six days before). A field declares which of them it offers.
 */
export const EXPIRY_DATE_PRESETS = [
  "expired",
  "within.7",
  "within.30",
  "within.60",
  "empty",
] as const;
export const PAST_DATE_PRESETS = [
  "today",
  "yesterday",
  "last.7",
  "last.30",
] as const;
export const DATE_PRESETS = [
  ...EXPIRY_DATE_PRESETS,
  ...PAST_DATE_PRESETS,
] as const;
export const DATE_OPERATORS = ["on", "between", ...DATE_PRESETS] as const;
export type DatePreset = (typeof DATE_PRESETS)[number];
export type DateOperator = (typeof DATE_OPERATORS)[number];

/**
 * `on` holds one ISO date; `between` holds `from,to` (inclusive, ordered);
 * a preset holds no value. Presets are never resolved to dates.
 */
export type DateFilter = {
  type: "date";
  operator: DateOperator;
  value: string;
};

export const CHOICE_OPERATORS = ["in", "notin", "empty", "notempty"] as const;
export type ChoiceOperator = (typeof CHOICE_OPERATORS)[number];

/**
 * One of a closed list of ids, comma-separated: `department=in.id1,id2`.
 * `empty` and `notempty` carry no value and only make sense on a nullable
 * field, so a field must declare `nullable` for them to parse.
 */
export type ChoiceFilter = {
  type: "choice";
  operator: ChoiceOperator;
  values: string[];
};

/**
 * Holds any, all or none of the listed ids, or (`empty`) holds nothing. `values`
 * is never empty for the first three and always empty for `empty`.
 */
export const SET_OPERATORS = ["any", "all", "none", "empty"] as const;
export type SetOperator = (typeof SET_OPERATORS)[number];
export type SetFilter = {
  type: "set";
  operator: SetOperator;
  values: string[];
};

/**
 * The explicit "no narrowing" of a field that has a default (`shift=all`): it
 * removes a default that would otherwise come back. Written as the bare word
 * `all`, and valid only on a field that declares a default.
 */
export type AllFilter = { type: "all" };

/** An applied filter. */
export type Filter =
  TextFilter | ChoiceFilter | DateFilter | SetFilter | AllFilter;
/** A field's type: what a screen declares; `all` is never a field's type. */
export type FilterType = Exclude<Filter["type"], "all">;

/** The operators a field type offers, in the order a menu lists them. */
export const OPERATORS_BY_TYPE = {
  text: TEXT_OPERATORS,
  date: DATE_OPERATORS,
  choice: CHOICE_OPERATORS,
  set: SET_OPERATORS,
} as const satisfies Record<FilterType, readonly string[]>;

/** One filterable field, as a screen declares it. */
export type FilterField = {
  type: FilterType;
  nullable?: boolean;
  /**
   * A date field's value-less presets. Left out, the field offers the expiry
   * presets, as every date field did before past presets existed; a preset it
   * does not declare is malformed.
   */
  presets?: readonly DatePreset[];
  /**
   * What applies when the parameter is absent, as a parameter value
   * (`today`, `in.now`). It may be relative: the grammar never resolves it,
   * the API does. A field with a default is always applied, and also accepts
   * `all` (not on a date field with a maximum range: it would be unbounded).
   */
  default?: string;
  /**
   * The field is always narrowed (2026-12-16): it has a `default` and does not
   * accept `all`, which is malformed and falls back to the default.
   */
  required?: boolean;
  /**
   * The field holds one value (2026-12-16): a choice is `in` with exactly one
   * id, a date is `on` or one of its presets. Anything else is malformed.
   */
  single?: boolean;
  /** A date field's longest `between`, in days, both ends counted. */
  maxRangeDays?: number;
};

/** What a screen declares: its filterable fields, by parameter name. */
export type FilterSpec = Readonly<Record<string, FilterField>>;

/** Applied filters by field name; a field appears at most once. */
export type Filters = Record<string, Filter>;

type Codec<F extends Filter> = {
  /** `raw` is the parameter value; null when it is malformed. */
  parse: (raw: string, field?: FilterField) => F | null;
  format: (filter: F) => string;
};

const isTextOperator = (s: string): s is TextOperator =>
  (TEXT_OPERATORS as readonly string[]).includes(s);

const isChoiceOperator = (s: string): s is ChoiceOperator =>
  (CHOICE_OPERATORS as readonly string[]).includes(s);

const isSetOperator = (s: string): s is SetOperator =>
  (SET_OPERATORS as readonly string[]).includes(s);

/** Splits `operator.rest`; null without a dot or with an empty operator. */
function splitOperator(raw: string): [string, string] | null {
  const dot = raw.indexOf(".");
  return dot > 0 ? [raw.slice(0, dot), raw.slice(dot + 1)] : null;
}

const isDatePreset = (s: string): s is DatePreset =>
  (DATE_PRESETS as readonly string[]).includes(s);

/** The presets a field offers: its declared list, else the expiry presets. */
const presetsOf = (field?: FilterField): readonly DatePreset[] =>
  field?.presets ?? EXPIRY_DATE_PRESETS;

/**
 * A real calendar date in `YYYY-MM-DD` form (no 30 Feb), from year 0001: the
 * database has no year 0, and asking it for one is an error.
 */
export function isIsoDate(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || s.startsWith("0000")) return false;
  const at = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(at.getTime()) && at.toISOString().slice(0, 10) === s;
}

/** Days from `from` to `to` (ISO dates), both ends counted. */
export function inclusiveDays(from: string, to: string): number {
  const ms = Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`);
  return Math.round(ms / 86_400_000) + 1;
}

/** The preset's day count: `within.30` is 30, `last.7` is 7. */
export const presetDays = (preset: DatePreset): number =>
  Number(preset.slice(preset.indexOf(".") + 1));

const CODECS: { [T in FilterType]: Codec<Extract<Filter, { type: T }>> } = {
  text: {
    parse: (raw) => {
      const parts = splitOperator(raw);
      if (!parts || !isTextOperator(parts[0])) return null;
      const value = parts[1].trim();
      return value ? { type: "text", operator: parts[0], value } : null;
    },
    format: (f) => `${f.operator}.${f.value}`,
  },
  date: {
    parse: (raw, field) => {
      if (isDatePreset(raw))
        return presetsOf(field).includes(raw)
          ? { type: "date", operator: raw, value: "" }
          : null;
      const parts = splitOperator(raw);
      if (!parts) return null;
      if (parts[0] === "on")
        return isIsoDate(parts[1])
          ? { type: "date", operator: "on", value: parts[1] }
          : null;
      if (parts[0] === "between" && !field?.single) {
        const [from, to, ...rest] = parts[1].split(",");
        if (rest.length || !from || !to || !isIsoDate(from) || !isIsoDate(to))
          return null;
        const [a, b] = from <= to ? [from, to] : [to, from];
        if (field?.maxRangeDays && inclusiveDays(a, b) > field.maxRangeDays)
          return null;
        return { type: "date", operator: "between", value: `${a},${b}` };
      }
      return null;
    },
    format: (f) =>
      isDatePreset(f.operator) ? f.operator : `${f.operator}.${f.value}`,
  },
  choice: {
    parse: (raw, field) => {
      if (raw === "empty" || raw === "notempty")
        return field?.single
          ? null
          : { type: "choice", operator: raw, values: [] };
      const parts = splitOperator(raw);
      if (!parts || (parts[0] !== "in" && parts[0] !== "notin")) return null;
      const values = [
        ...new Set(
          parts[1]
            .split(",")
            .map((v) => v.trim())
            .filter(Boolean)
        ),
      ];
      if (field?.single && (parts[0] !== "in" || values.length > 1))
        return null;
      return values.length
        ? { type: "choice", operator: parts[0], values }
        : null;
    },
    format: (f) =>
      f.values.length ? `${f.operator}.${f.values.join(",")}` : f.operator,
  },
  set: {
    parse: (raw) => {
      if (raw === "empty")
        return { type: "set", operator: "empty", values: [] };
      const parts = splitOperator(raw);
      if (!parts || !isSetOperator(parts[0]) || parts[0] === "empty")
        return null;
      const values = [
        ...new Set(
          parts[1]
            .split(",")
            .map((v) => v.trim())
            .filter(Boolean)
        ),
      ];
      return values.length ? { type: "set", operator: parts[0], values } : null;
    },
    format: (f) =>
      f.values.length ? `${f.operator}.${f.values.join(",")}` : f.operator,
  },
};

/** The filter's value as the editor holds it: text and dates as stored, a choice as ids. */
export const filterValueText = (filter: Filter): string =>
  filter.type === "all"
    ? ""
    : filter.type === "text" || filter.type === "date"
      ? filter.value
      : filter.values.join(",");

/** An operator and an editor's value back to a parameter value. */
export const draftRaw = (operator: string, value: string): string =>
  value ? `${operator}.${value}` : operator;

/** One parameter value to a filter of `type`, or null when it is malformed. */
export function parseFilter(
  type: FilterType,
  raw: string,
  field?: FilterField
): Filter | null {
  return CODECS[type].parse(raw, field);
}

/** A filter back to its parameter value. */
export function formatFilter(filter: Filter): string {
  if (filter.type === "all") return "all";
  return (CODECS[filter.type] as Codec<Filter>).format(filter);
}

/**
 * Whether `all` is valid on `field`: it has a default, and neither a maximum
 * range nor `required` forbids an unnarrowed list.
 */
const acceptsAll = (field: FilterField): boolean =>
  field.default !== undefined && !field.maxRangeDays && !field.required;

/**
 * One parameter value of `field`, or null when it is malformed for that field:
 * `all` where the field does not accept it, and `empty` / `notempty` on a
 * choice that is never empty, are malformed too. The field's default is not
 * applied here; `parseFilters` applies it, and the API refuses instead.
 */
export function readFilter(field: FilterField, raw: string): Filter | null {
  if (raw === "all") return acceptsAll(field) ? { type: "all" } : null;
  const filter = parseFilter(field.type, raw, field);
  // `empty` / `notempty` mean nothing on a column that is never empty.
  if (
    filter?.type === "choice" &&
    isChoiceOperator(filter.operator) &&
    !filter.values.length &&
    !field.nullable
  )
    return null;
  return filter;
}

/**
 * Reads every field `spec` declares through `read` (a URL's or a query's
 * lookup). Fields it does not declare are never asked for. A field with a
 * default is always in the result: its default when the parameter is absent or
 * malformed, `{ type: "all" }` when the reader asked for `all`.
 */
export function parseFilters(
  spec: FilterSpec,
  read: (name: string) => string | undefined
): Filters {
  const out: Filters = {};
  for (const [name, field] of Object.entries(spec)) {
    const raw = read(name);
    let filter: Filter | null =
      raw === undefined ? null : readFilter(field, raw);
    if (!filter && field.default !== undefined)
      filter = parseFilter(field.type, field.default, field);
    if (filter) out[name] = filter;
  }
  return out;
}

/** Applied filters as `[name, value]` pairs, in the spec's order, defaults left out. */
export function serializeFilters(
  spec: FilterSpec,
  filters: Filters
): [string, string][] {
  return Object.entries(spec).flatMap(([name, field]) => {
    const filter = filters[name];
    if (!filter) return [];
    const value = formatFilter(filter);
    // A filter at its default is not written: absent means the default.
    return value === field.default ? [] : [[name, value] as [string, string]];
  });
}
