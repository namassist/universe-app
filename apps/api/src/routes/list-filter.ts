/**
 * Query schema builders for the list endpoints the Table Toolbar filters on
 * the server (`docs/table-filter-api.md` §1.1). An endpoint spreads them into
 * its query object:
 *
 *   query: t.Object({
 *     ...anyOf("departmentId", t.String({ format: "uuid" })),
 *     ...emptiness("position"),
 *     ...search(),
 *   })
 *
 * and hands the parsed values to the where builders in `../list-filter.ts`.
 *
 * Every list accepts a blank (`?departmentId=`) and leaves it for the where
 * builder to drop: "blank means absent" is then one rule, in one place, rather
 * than a 422 on some parameters and a no-op on others.
 *
 * Values are ids or enum literals, never names: Elysia splits an array
 * parameter on commas, and a name may contain one.
 */

import { t, type TSchema } from "elysia";

/** Values one multi-select filter may send; the toolbar shows far fewer. */
export const MAX_FILTER_VALUES = 50;

/** Longest search needle, as `integrations.ts` already allows. */
export const MAX_SEARCH_LENGTH = 100;

/** The item of an id filter: `anyOf("departmentId", Uuid)`. */
export const Uuid = t.String({ format: "uuid" });

const valueList = <T extends TSchema>(item: T) =>
  t.Optional(
    t.Array(t.Union([item, t.Literal("")]), { maxItems: MAX_FILTER_VALUES })
  );

type ValueList<T extends TSchema> = ReturnType<typeof valueList<T>>;

/**
 * `{key}` (any of) and `{key}Not` (none of), each an optional bounded array
 * of `item`. Build an enum `item` with `t.Union([t.Literal(…)])`, never
 * `t.UnionEnum`, which injects its first value when the field is absent.
 */
export function anyOf<K extends string, T extends TSchema>(
  key: K,
  item: T
): Record<K | `${K}Not`, ValueList<T>> {
  return {
    [key]: valueList(item),
    [`${key}Not`]: valueList(item),
  } as Record<K | `${K}Not`, ValueList<T>>;
}

const optionalBoolean = () => t.Optional(t.Union([t.Boolean(), t.Literal("")]));

/** `{key}Empty`: `true` asks for the rows with no value, `false` for the rest. */
export function emptiness<K extends string>(
  key: K
): Record<`${K}Empty`, ReturnType<typeof optionalBoolean>> {
  return { [`${key}Empty`]: optionalBoolean() } as Record<
    `${K}Empty`,
    ReturnType<typeof optionalBoolean>
  >;
}

const needle = () => t.Optional(t.String({ maxLength: MAX_SEARCH_LENGTH }));

/** `q` (contains) and `qNot` (does not contain) for the page's search box. */
export function search() {
  return { q: needle(), qNot: needle() };
}

/** Rows a paged list answers with when no size is asked for. */
export const DEFAULT_PAGE_SIZE = 25;

/** The most rows one page may hold. */
export const MAX_PAGE_SIZE = 200;

/** `page` (1-based) and `pageSize` for a list the API pages. */
export function paging() {
  return {
    page: t.Optional(t.Integer({ minimum: 1 })),
    pageSize: t.Optional(t.Integer({ minimum: 1, maximum: MAX_PAGE_SIZE })),
  };
}

/** The page asked for, with its defaults and the rows to skip. */
export function pageOf(query: { page?: number; pageSize?: number }): {
  page: number;
  pageSize: number;
  offset: number;
} {
  const page = query.page ?? 1;
  const pageSize = query.pageSize ?? DEFAULT_PAGE_SIZE;
  return { page, pageSize, offset: (page - 1) * pageSize };
}
