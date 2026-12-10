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

/** An applied filter. Later field types (choice, date) join this union. */
export type Filter = TextFilter | SetFilter;
export type FilterType = Filter["type"];

/** The operators a field type offers, in the order a menu lists them. */
export const OPERATORS_BY_TYPE = {
  text: TEXT_OPERATORS,
  set: SET_OPERATORS,
} as const satisfies Record<FilterType, readonly string[]>;

/** What a screen declares: its filterable fields, by parameter name. */
export type FilterSpec = Readonly<Record<string, { type: FilterType }>>;

/** Applied filters by field name; a field appears at most once. */
export type Filters = Record<string, Filter>;

type Codec<F extends Filter> = {
  /** `raw` is the parameter value; null when it is malformed. */
  parse: (raw: string) => F | null;
  format: (filter: F) => string;
};

const isTextOperator = (s: string): s is TextOperator =>
  (TEXT_OPERATORS as readonly string[]).includes(s);

const isSetOperator = (s: string): s is SetOperator =>
  (SET_OPERATORS as readonly string[]).includes(s);

/** Splits `operator.rest`; null without a dot or with an empty operator. */
function splitOperator(raw: string): [string, string] | null {
  const dot = raw.indexOf(".");
  return dot > 0 ? [raw.slice(0, dot), raw.slice(dot + 1)] : null;
}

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
      f.operator === "empty" ? "empty" : `${f.operator}.${f.values.join(",")}`,
  },
};

/** One parameter value to a filter of `type`, or null when it is malformed. */
export function parseFilter(type: FilterType, raw: string): Filter | null {
  return CODECS[type].parse(raw);
}

/** A filter back to its parameter value. */
export function formatFilter(filter: Filter): string {
  return (CODECS[filter.type] as Codec<Filter>).format(filter);
}

/**
 * Reads every field `spec` declares through `read` (a URL's or a query's
 * lookup). Fields it does not declare are never asked for.
 */
export function parseFilters(
  spec: FilterSpec,
  read: (name: string) => string | undefined
): Filters {
  const out: Filters = {};
  for (const [name, { type }] of Object.entries(spec)) {
    const raw = read(name);
    const filter = raw === undefined ? null : parseFilter(type, raw);
    if (filter) out[name] = filter;
  }
  return out;
}

/** Applied filters as `[name, value]` pairs, in the spec's order. */
export function serializeFilters(
  spec: FilterSpec,
  filters: Filters
): [string, string][] {
  return Object.keys(spec).flatMap((name) => {
    const filter = filters[name];
    return filter ? [[name, formatFilter(filter)] as [string, string]] : [];
  });
}
