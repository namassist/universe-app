/**
 * Column sort of a list (ADR-0012 amendment, spec #166): one URL and API
 * parameter, `sort=<column>.<asc|desc>`, applied by the server. A list declares
 * its sortable columns and the direction of each one's first click; anything
 * else, and the default order, is no sort and is never written to the URL.
 */

export type SortDirection = "asc" | "desc";

/** The sortable columns of a list, each with its first-click direction. */
export type SortSpec = Record<string, { first: SortDirection }>;

export type Sort<C extends string = string> = {
  column: C;
  direction: SortDirection;
};

/** `column.direction` as read from the URL; anything malformed is `null`. */
export function parseSort<S extends SortSpec>(
  spec: S,
  raw: string | null | undefined
): Sort<Extract<keyof S, string>> | null {
  const parts = raw?.split(".");
  if (!parts || parts.length !== 2) return null;
  const [column, direction] = parts as [string, string];
  if (!Object.hasOwn(spec, column)) return null;
  if (direction !== "asc" && direction !== "desc") return null;
  return { column: column as Extract<keyof S, string>, direction };
}

export const serializeSort = (sort: Sort | null): string | null =>
  sort ? `${sort.column}.${sort.direction}` : null;

/**
 * What a click on `column` leads to: its first direction, then the reverse,
 * then no sort (the default order).
 */
export function nextSort<S extends SortSpec>(
  spec: S,
  current: Sort<Extract<keyof S, string>> | null,
  column: Extract<keyof S, string>
): Sort<Extract<keyof S, string>> | null {
  const first = spec[column]!.first;
  if (current?.column !== column) return { column, direction: first };
  return current.direction === first
    ? { column, direction: first === "asc" ? "desc" : "asc" }
    : null;
}
