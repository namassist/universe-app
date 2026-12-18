import { asc, desc, type AnyColumn, type SQL } from "drizzle-orm";
import {
  DEFAULT_PAGE_SIZE,
  MAX_PAGE,
  presetDays,
  readFilter,
  type DateFilter,
  type Filter,
  type Filters,
  type FilterSpec,
} from "@universe/contracts";
import { BadRequestError } from "@errors";
import type {
  DatatableType,
  DefaultSort,
  FilterField,
  OrderableColumns,
  OrderKey,
  SortDirection,
} from "@types";

import { isUuid } from "../uuid";

/** `filter[<key>]`: the key between the brackets. */
const FILTER_PARAM = /^filter\[([^\]]+)\]$/;

/** What the API checks of a field's values beyond the grammar. */
type FieldChecks = Pick<FilterField, "kind" | "enum">;

/** A 400 about one query parameter: `field` names it as the client sent it. */
const refusal = (code: string, field: string, message: string) =>
  new BadRequestError(code, `${field}: ${message}`, [{ field, message }]);

const invalidFilter = (key: string, message: string) =>
  refusal("filter_invalid", `filter[${key}]`, message);

/** An ISO date `days` after `iso` (negative: before); UTC math, no DST drift. */
function addDays(iso: string, days: number): string {
  const at = new Date(`${iso}T00:00:00Z`);
  at.setUTCDate(at.getUTCDate() + days);
  return at.toISOString().slice(0, 10);
}

/** Inclusive ISO-date bounds of a date filter; an absent end is open. */
export type DateRange = { from?: string; to?: string };

/** The ids or choices a filter names; text and dates name none. */
const valuesOf = (filter: Filter): readonly string[] =>
  filter.type === "choice" || filter.type === "set" ? filter.values : [];

/** What a list route's validated query carries, before the filters join it. */
export type DatatableQuery = {
  /** The schema defaults both; absent only where a caller skipped it. */
  page?: number;
  perPage?: number;
  search?: string;
  sort?: string;
  sortDirection?: SortDirection;
};

/**
 * Reads a list request and guards its inputs (`.claude/rules/repositories.md`).
 * Every refusal here is about the query itself, not the domain, so each is a
 * `BadRequestError` (400).
 */
export class DatatableToolkit {
  /**
   * The validated query plus the `filter[<key>]` pairs of the raw `url`.
   *
   * The URL is required: Elysia strips the bracketed keys before validation,
   * so a route that read `query` alone would silently filter nothing.
   */
  static parseFilter(query: DatatableQuery, url: string): DatatableType {
    const filter: Record<string, string> = {};
    for (const [name, value] of new URL(url).searchParams) {
      const key: string | undefined = FILTER_PARAM.exec(name)?.[1];
      if (key === undefined) continue;
      // A field is used at most once (ADR-0013); a second value would be a
      // silent choice between the two.
      if (key in filter)
        throw refusal(
          "filter_repeated",
          `filter[${key}]`,
          "given more than once"
        );
      filter[key] = value;
    }
    const search: string | undefined = query.search?.trim();
    return {
      page: query.page ?? 1,
      perPage: query.perPage ?? DEFAULT_PAGE_SIZE,
      search: search ? search : undefined,
      sort: query.sort,
      sortDirection: query.sortDirection,
      filter,
    };
  }

  /**
   * A list's filterable fields, from the screen's declaration in
   * `@universe/contracts`, so the pills, the allow-list and `/docs` read one
   * array. `checks` adds what only the API verifies (uuid ids, enum values).
   */
  static fieldsOf<S extends FilterSpec>(
    spec: S,
    checks: { [K in keyof S]?: FieldChecks } = {}
  ): FilterField[] {
    return Object.entries(spec).map(([field, declared]) => ({
      ...declared,
      ...checks[field],
      field,
    }));
  }

  /** Refuses a filter key outside `allowed` (400 `filter_unknown`). */
  static assertFilterKeys(
    filter: Record<string, string>,
    allowed: readonly string[]
  ): void {
    const unknown: string | undefined = Object.keys(filter).find(
      (key) => !allowed.includes(key)
    );
    if (unknown === undefined) return;
    throw refusal(
      "filter_unknown",
      `filter[${unknown}]`,
      "not a filter of this list"
    );
  }

  /**
   * Every filter of the request, parsed by its field's type (ADR-0013's
   * `operator.value` grammar), with each field's default applied where its key
   * is absent. Unlike the browser's reading, nothing malformed is dropped: an
   * unknown key is `filter_unknown`, and a value the field cannot read, an id
   * that is not a uuid or a choice outside the enum is `filter_invalid`.
   */
  static readFilters(
    filter: Record<string, string>,
    fields: readonly FilterField[]
  ): Filters {
    DatatableToolkit.assertFilterKeys(
      filter,
      fields.map((f) => f.field)
    );
    const out: Filters = {};
    for (const field of fields) {
      const raw = filter[field.field];
      if (raw === undefined) {
        const fallback: Filter | null =
          field.default === undefined ? null : readFilter(field, field.default);
        if (fallback) out[field.field] = fallback;
        continue;
      }
      const parsed: Filter | null = readFilter(field, raw);
      if (!parsed)
        throw invalidFilter(field.field, `"${raw}" is not a valid value`);
      const values = valuesOf(parsed);
      if (field.kind === "id" && !values.every(isUuid))
        throw invalidFilter(field.field, "every value must be an id");
      const allowed: readonly string[] | undefined = field.enum;
      if (allowed && !values.every((v) => allowed.includes(v)))
        throw invalidFilter(
          field.field,
          `values are limited to ${allowed.join(", ")}`
        );
      out[field.field] = parsed;
    }
    return out;
  }

  /**
   * Where the requested page starts. A page past `MAX_PAGE` reads as that page
   * (ADR-0012): far past any list's end, so it answers an empty page with the
   * true total instead of an OFFSET the database cannot take.
   */
  static paging(request: Pick<DatatableType, "page" | "perPage">): {
    page: number;
    limit: number;
    offset: number;
  } {
    const page = Math.min(request.page, MAX_PAGE);
    return {
      page,
      limit: request.perPage,
      offset: (page - 1) * request.perPage,
    };
  }

  /**
   * The days a date filter means, as inclusive bounds, with the presets
   * resolved against `today` (the site's date, `localDate`; ADR-0013's
   * 2026-12-14 amendment): `expired` is before today, `within.N` today and the
   * N days after, `last.N` today and the N - 1 days before. `empty` asks for
   * no date at all and has no bounds: `null`.
   */
  static filterDateRange(filter: DateFilter, today: string): DateRange | null {
    const { operator, value } = filter;
    switch (operator) {
      case "on":
        return { from: value, to: value };
      case "between": {
        const [from, to] = value.split(",");
        return { from, to };
      }
      case "expired":
        return { to: addDays(today, -1) };
      case "today":
        return { from: today, to: today };
      case "yesterday": {
        const day = addDays(today, -1);
        return { from: day, to: day };
      }
      case "empty":
        return null;
      case "within.7":
      case "within.30":
      case "within.60":
        return { from: today, to: addDays(today, presetDays(operator)) };
      case "last.7":
      case "last.30":
        return { from: addDays(today, 1 - presetDays(operator)), to: today };
    }
  }

  /**
   * The `ORDER BY` terms of a list request: the requested sort key, or the
   * list's own default when none is named, followed by `tieBreakers`, which
   * always apply so equal rows never swap places between pages (ADR-0012).
   * A key without a direction points the default's way. A key outside
   * `orderable` is `sort_unknown` (400); the route's schema refuses it first
   * with a 422, so this is the guard for a caller that skipped the schema.
   */
  static parseSort(
    orderable: OrderableColumns,
    request: { sort?: string; sortDirection?: SortDirection },
    defaultSort: DefaultSort,
    tieBreakers: readonly SQL[] = []
  ): SQL[] {
    const sort = request.sort ?? defaultSort.sort;
    const key: OrderKey | undefined = Object.hasOwn(orderable, sort)
      ? orderable[sort]
      : undefined;
    if (key === undefined)
      throw refusal(
        "sort_unknown",
        "sort",
        `"${sort}" is not a sort of this list`
      );
    const direction = request.sortDirection ?? defaultSort.direction;
    const order = direction === "asc" ? asc : desc;
    const terms: readonly (AnyColumn | SQL)[] = Array.isArray(key)
      ? key
      : [key as AnyColumn | SQL];
    return [...terms.map((term) => order(term)), ...tieBreakers];
  }
}
