/**
 * What the account list means by its search and filters (ADR-0012, ADR-0013):
 * the one place the page, its count and the export decide which accounts a
 * request names. The paging is not here: the export has none.
 */

import { and, eq, ilike, or, sql, type SQL } from "drizzle-orm";
import { t } from "elysia";
import {
  ACCOUNT_FILTER_SPEC,
  isAccountStatus,
  parseFilters,
} from "@universe/contracts";

import { schema } from "../../db/index";
import { literalPattern } from "../../libs/like";

/** What narrows the list: the search and the filters, never the paging. */
export const accountQuery = {
  q: t.Optional(t.String()),
  // `operator.value` filters (ADR-0013): see `ACCOUNT_FILTER_SPEC`.
  status: t.Optional(t.String()),
};
export const AccountQuerySchema = t.Object(accountQuery);

/**
 * The Status filter over `users.active`. Listing both values narrows nothing,
 * and `notin` of one is the other. Values that are not a status are dropped,
 * and a filter left with none is ignored, like any malformed one.
 */
function statusWhere(
  filter: ReturnType<typeof parseFilters>[string] | undefined
): SQL | undefined {
  if (filter?.type !== "choice") return undefined;
  const listed = filter.values.filter(isAccountStatus);
  if (!listed.length) return undefined;
  if (filter.operator !== "in" && filter.operator !== "notin") return undefined;
  const wanted = new Set(listed.map((v) => v === "active"));
  const keep = [true, false].filter((flag) =>
    filter.operator === "in" ? wanted.has(flag) : !wanted.has(flag)
  );
  if (keep.length === 2) return undefined;
  return keep.length ? eq(schema.users.active, keep[0]!) : sql`false`; // `notin` of both: nothing is left
}

/** Email, name and NIK, case-insensitive; `%` and `_` mean themselves. */
function searchWhere(q: string | undefined): SQL | undefined {
  const needle = q?.trim();
  if (!needle) return undefined;
  const pattern = literalPattern(needle);
  return or(
    ilike(schema.users.email, pattern),
    ilike(schema.users.name, pattern),
    ilike(schema.users.nik, pattern)
  );
}

export function accountWhere(query: typeof AccountQuerySchema.static) {
  const filters = parseFilters(
    ACCOUNT_FILTER_SPEC,
    (name) => (query as Record<string, string | undefined>)[name]
  );
  return and(searchWhere(query.q), statusWhere(filters.status));
}
