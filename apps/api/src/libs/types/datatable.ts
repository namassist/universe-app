import type { AnyColumn, SQL } from "drizzle-orm";
import { t } from "elysia";
import {
  DEFAULT_PAGE_SIZE,
  EXPIRY_DATE_PRESETS,
  MAX_PAGE,
  OPERATORS_BY_TYPE,
  PAGE_SIZES,
  type FilterField as GrammarField,
} from "@universe/contracts";

/** One thing a list can be ordered by: a column or an SQL expression. */
type OrderTerm = AnyColumn | SQL;

/**
 * What a sort key orders by. A column key is named after its column
 * (`createdAt`); an expression or a compound key (several terms, all in the
 * key's direction) is named for what it orders by (`recent`, `verdict`).
 */
export type OrderKey = OrderTerm | readonly OrderTerm[];

/** A list repository's sort keys: API-facing name to what it orders by. */
export type OrderableColumns = Readonly<Record<string, OrderKey>>;

/**
 * The order a list reads in when the request names no `sort`: one of the
 * list's own sort keys and its direction (ADR-0012, amended 2026-12-18).
 */
export type DefaultSort = { sort: string; direction: SortDirection };

/**
 * One filterable key of a list repository: the field as `@universe/contracts`
 * declares it for the screen (its type, presets, default), named, plus what the
 * API checks of its values that the grammar cannot know.
 */
export type FilterField = GrammarField & {
  field: string;
  /** Every value is a uuid (a catalogue or row id): checked before any cast. */
  kind?: "id";
  /** The closed set of values a choice takes; pass the contracts constant. */
  enum?: readonly string[];
};

/** The two ways a sorted column points. */
export type SortDirection = "asc" | "desc";

/**
 * A list request as a repository reads it: the validated paging, search and
 * sort, plus the `filter[key]=value` pairs read off the raw URL
 * (`DatatableToolkit.parseFilter`). Filter values are still the raw
 * `operator.value` strings; the repository's `DatatableToolkit.readFilters`
 * parses them against its own fields.
 */
export type DatatableType = {
  page: number;
  perPage: number;
  /** Trimmed; absent when blank. */
  search?: string;
  /** A key of the repository's sortable fields; absent means its default. */
  sort?: string;
  sortDirection?: SortDirection;
  filter: Record<string, string>;
};

/** The most rows one page serves. */
const MAX_PER_PAGE = 100;

/** How a field's value is written, for `/docs`, then the list's own `note`. */
function filterDescription(field: FilterField, note?: string): string {
  const operators =
    field.type === "date"
      ? [
          "on.<date>",
          "between.<date>,<date>",
          ...(field.presets ?? EXPIRY_DATE_PRESETS),
        ]
      : OPERATORS_BY_TYPE[field.type].map((op) =>
          op === "empty" || op === "notempty" ? op : `${op}.<value>`
        );
  const parts = [`A ${field.type} filter: ${operators.join(" | ")}.`];
  if (field.enum) parts.push(`Values: ${field.enum.join(", ")}.`);
  if (field.kind === "id") parts.push("Values are ids, comma-separated.");
  if (field.default !== undefined)
    parts.push(`Absent means ${field.default}; \`all\` lifts it.`);
  if (note !== undefined) parts.push(note);
  return parts.join(" ");
}

/** What `datatableQueryParams` builds a list's schema from. */
type QueryLists<S extends string> = {
  sortFields: readonly S[];
  filterFields: readonly FilterField[];
  defaultSort: DefaultSort;
  /** A sample value per key, shown in `/docs`. */
  filterExample?: Readonly<Record<string, string>>;
  /** A sentence per key `/docs` adds, such as when the list takes it. */
  filterNote?: Readonly<Record<string, string>>;
};

function querySchema<S extends string>(lists: QueryLists<S>) {
  const sorts = lists.sortFields.map((field) => t.Literal<S>(field));
  const filters = Object.fromEntries(
    lists.filterFields.map((field) => [
      field.field,
      t.Optional(
        t.String({
          description: filterDescription(
            field,
            lists.filterNote?.[field.field]
          ),
          ...(lists.filterExample?.[field.field] !== undefined && {
            examples: [lists.filterExample[field.field]],
          }),
        })
      ),
    ])
  );
  return t.Object({
    page: t.Optional(
      t.Integer({
        minimum: 1,
        default: 1,
        description: `The page, from 1; past ${MAX_PAGE} it reads as ${MAX_PAGE}`,
      })
    ),
    // Not a union of the page sizes: Elysia coerces a query string to a number
    // only outside a union, so `perPage=25` would be refused. The screens offer
    // the shared sizes (ADR-0012); the API bounds the page as it always has.
    perPage: t.Optional(
      t.Integer({
        minimum: 1,
        maximum: MAX_PER_PAGE,
        default: DEFAULT_PAGE_SIZE,
        description: `Rows per page, at most ${MAX_PER_PAGE}; the screens offer ${PAGE_SIZES.join(", ")}`,
      })
    ),
    search: t.Optional(
      t.String({ description: "Free text matched against the list's columns" })
    ),
    sort: t.Optional(
      t.Union(sorts, {
        description: `The sort key. Absent: ${lists.defaultSort.sort} ${lists.defaultSort.direction}`,
      })
    ),
    sortDirection: t.Optional(
      t.Union([t.Literal("asc"), t.Literal("desc")], {
        description: `Absent: ${lists.defaultSort.direction}`,
      })
    ),
    filter: t.Optional(
      t.Object(filters, {
        description:
          "Sent as filter[<key>]=<operator>.<value>; an unknown key or value is a 400",
      })
    ),
  });
}

/** The schema `datatableQueryParams` builds, for a list sorting by `S`. */
export type DatatableQuerySchema<S extends string> = ReturnType<
  typeof querySchema<S>
>;

/**
 * A list route's `query` schema, from its repository's exported allow-lists
 * (`.claude/rules/validation.md`). `sort` and `sortDirection` are closed
 * unions and `perPage` is bounded, so a value outside them is a 422. `sort`
 * has no default value: absent, the repository orders by its own
 * `defaultSort`, which `/docs` names.
 *
 * The `filter` object documents `filter[<key>]=<operator>.<value>` and never
 * receives a value: Elysia strips the bracketed keys before validation, and
 * the repository reads them off the URL (`DatatableToolkit.parseFilter`).
 */
export function datatableQueryParams<S extends string>(
  lists: QueryLists<S>
): DatatableQuerySchema<S> {
  return querySchema(lists);
}
