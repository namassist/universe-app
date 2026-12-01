/**
 * Table Toolbar filters in the URL, so a filtered list can be shared as a
 * link (owner, 2026-12-01; synced on the client, not rendered on the server).
 *
 * One parameter per filter, named after the field. The field's first operator
 * needs no suffix; any other names itself after a dot:
 *
 *   ?date=2026-11-25..2026-12-01      a date range (`..2026-12-01`, `2026-11-24..` when open)
 *   &dept=mining&dept=hse             any of (the key repeats; no comma splitting)
 *   &status.not=fit                   none of / does not contain
 *   &unit.is=DT4014                   is
 *   &unit.empty=  &unit.filled=       empty / not empty
 *   &month=2026-12  &day=2026-12-01   the other date modes
 *
 * Everything read here is untrusted: a link can be edited by hand or pasted
 * from anywhere. Unknown fields and operators are dropped, choices outside the
 * field's options are dropped, dates must be real and inside the field's
 * limits, and sizes are capped. Parameters that are not filters belong to the
 * page and pass through untouched.
 *
 * A required field at its default, and a locked field, are never written: a
 * link with no date means "today" to whoever opens it, and a locked value is
 * the page's to decide, not the link's.
 */

import {
  isIsoDate,
  isIsoMonth,
  monthOf,
  monthRange,
  rangeIssue,
  type DateRange,
} from "./date-range";
import {
  FILTER_TEXT_MAX,
  FILTER_VALUES_MAX,
  isAtDefault,
  normalize,
  opsFor,
  type DateField,
  type Filter,
  type FilterField,
  type FilterOp,
} from "./table-filter";

/** Longest text a URL may set; longer is cut, not refused. */
export const URL_TEXT_MAX = FILTER_TEXT_MAX;
/** Most choices a URL may set for one field. */
export const URL_VALUES_MAX = FILTER_VALUES_MAX;

const RANGE_SEP = "..";

type Suffix = "" | "not" | "is" | "empty" | "filled";
const SUFFIXES: readonly Suffix[] = ["", "not", "is", "empty", "filled"];

function opOf(field: FilterField, suffix: Suffix): FilterOp | null {
  switch (suffix) {
    case "":
      return field.type === "text"
        ? "contains"
        : field.type === "multi"
          ? "any"
          : "range";
    case "not":
      return field.type === "text"
        ? "ncontains"
        : field.type === "multi"
          ? "none"
          : null;
    case "is":
      return field.type === "text" ? "is" : null;
    case "empty":
    case "filled":
      return suffix;
  }
}

function suffixOf(op: FilterOp): Suffix {
  switch (op) {
    case "contains":
    case "any":
    case "range":
      return "";
    case "ncontains":
    case "none":
      return "not";
    case "is":
      return "is";
    case "empty":
    case "filled":
      return op;
  }
}

const paramName = (key: string, suffix: Suffix) =>
  suffix ? `${key}.${suffix}` : key;

function writeDate(field: DateField, range: DateRange): string {
  if (field.mode === "month" && range.from) return monthOf(range.from);
  if (range.from && range.from === range.to) return range.from;
  return `${range.from ?? ""}${RANGE_SEP}${range.to ?? ""}`;
}

function readDate(field: DateField, raw: string): DateRange | null {
  let range: DateRange;
  if (field.mode === "month") {
    if (!isIsoMonth(raw)) return null;
    range = monthRange(raw, field.max);
  } else if (raw.includes(RANGE_SEP)) {
    const [from = "", to = ""] = raw.split(RANGE_SEP);
    if ((from && !isIsoDate(from)) || (to && !isIsoDate(to))) return null;
    range = { from: from || null, to: to || null };
  } else {
    if (!isIsoDate(raw)) return null;
    range = { from: raw, to: raw };
  }
  if (field.mode === "day" && range.from !== range.to) return null;
  const issue = rangeIssue(range, {
    maxSpanDays: field.maxSpanDays,
    max: field.max,
    min: field.min,
    openEnded: field.openEnded,
  });
  return issue ? null : range;
}

/** The filter one parameter describes, or `null` when it does not read. */
function readParam(
  field: FilterField,
  op: FilterOp,
  values: readonly string[]
): Filter | null {
  const { key } = field;
  switch (op) {
    case "empty":
    case "filled":
      return { key, op, value: null };
    case "contains":
    case "ncontains":
    case "is": {
      const text = (values[0] ?? "").trim().slice(0, URL_TEXT_MAX).trim();
      return text ? { key, op, value: text } : null;
    }
    case "any":
    case "none": {
      if (field.type !== "multi") return null;
      // Options still loading cannot vouch for a value, so it is kept until
      // they arrive — and dropped then, on the next read, if it is not one.
      const known = field.options.length
        ? new Set(field.options.map((o) => o.value))
        : null;
      const kept = [...new Set(values)]
        .filter((v) => v !== "" && (!known || known.has(v)))
        .slice(0, URL_VALUES_MAX);
      return kept.length
        ? (normalize(field, { key, op, value: kept }) as Filter)
        : null;
    }
    case "range": {
      if (field.type !== "date") return null;
      const range = readDate(field, values[0] ?? "");
      return range ? { key, op, value: range } : null;
    }
  }
}

/**
 * The filters a URL asks for, in the order it names them. Required fields it
 * does not name are left for `ensureRequired` to fill with their default.
 */
export function parseFilters(
  fields: readonly FilterField[],
  params: URLSearchParams
): Filter[] {
  const read = new Map<string, Filter>();
  const seen = new Set<string>();

  for (const name of params.keys()) {
    const dot = name.indexOf(".");
    const key = dot === -1 ? name : name.slice(0, dot);
    if (seen.has(key)) continue;
    const field = fields.find((f) => f.key === key);
    if (!field || field.locked) continue;
    seen.add(key);

    const offered = opsFor(field);
    for (const suffix of SUFFIXES) {
      const param = paramName(key, suffix);
      if (!params.has(param)) continue;
      const op = opOf(field, suffix);
      if (!op || !offered.includes(op)) continue;
      const filter = readParam(field, op, params.getAll(param));
      if (filter) {
        read.set(key, filter);
        break;
      }
    }
  }
  return [...read.values()];
}

/** The parameters that describe `filters`, as `parseFilters` reads them. */
export function filtersToParams(
  fields: readonly FilterField[],
  filters: readonly Filter[]
): URLSearchParams {
  const params = new URLSearchParams();
  for (const filter of filters) {
    const field = fields.find((f) => f.key === filter.key);
    if (!field || field.locked) continue;
    if (field.required && isAtDefault(field, filter)) continue;
    const name = paramName(filter.key, suffixOf(filter.op));
    if (filter.value === null) params.append(name, "");
    else if (typeof filter.value === "string")
      params.append(name, filter.value);
    else if (Array.isArray(filter.value))
      for (const v of filter.value) params.append(name, v);
    else if (field.type === "date")
      params.append(name, writeDate(field, filter.value));
  }
  return params;
}

/** Whether a parameter is one of `fields`' (`dept`, `dept.not`, …). */
const isFilterParam = (fields: readonly FilterField[], name: string) =>
  fields.some((f) => name === f.key || name.startsWith(`${f.key}.`));

/** Whether the URL names any filter at all, the page's own parameters aside. */
export function carriesFilters(
  params: URLSearchParams,
  fields: readonly FilterField[]
): boolean {
  return [...params.keys()].some((name) => isFilterParam(fields, name));
}

/**
 * The page's current parameters with the filter ones replaced. Parameters
 * that are not filters (`mode`, `nik`, `page`, …) keep their place, and so
 * do a locked field's: it neither reads nor writes the URL, and the value
 * there belongs to a view where the field is free. The input is not
 * modified.
 */
export function mergeFilterParams(
  current: URLSearchParams,
  fields: readonly FilterField[],
  filters: readonly Filter[]
): URLSearchParams {
  const free = fields.filter((f) => !f.locked);
  const next = new URLSearchParams();
  for (const [name, value] of current)
    if (!isFilterParam(free, name)) next.append(name, value);
  for (const [name, value] of filtersToParams(fields, filters))
    next.append(name, value);
  return next;
}
