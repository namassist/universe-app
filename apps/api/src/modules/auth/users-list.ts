/**
 * What the account list means by its search and filters (ADR-0012, ADR-0013):
 * the one place the page, its count and the export decide which accounts a
 * request names. The paging is not here: the export has none.
 */

import {
  and,
  eq,
  exists,
  ilike,
  inArray,
  not,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import { t } from "elysia";
import {
  ACCOUNT_FILTER_SPEC,
  isAccountPasswordState,
  isAccountStatus,
  parseFilters,
} from "@universe/contracts";

import { db, schema } from "../../db/index";
import { choiceWhere, flagWhere } from "../../libs/filter-where";
import { literalPattern } from "../../libs/like";

/** What narrows the list: the search and the filters, never the paging. */
export const accountQuery = {
  q: t.Optional(t.String()),
  // `operator.value` filters (ADR-0013): see `ACCOUNT_FILTER_SPEC`.
  role: t.Optional(t.String()),
  status: t.Optional(t.String()),
  password: t.Optional(t.String()),
  defaultRole: t.Optional(t.String()),
};
export const AccountQuerySchema = t.Object(accountQuery);

type Parsed = ReturnType<typeof parseFilters>[string] | undefined;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The Status filter over `users.active`. Listing both values narrows nothing,
 * and `notin` of one is the other.
 */
const statusWhere = (filter: Parsed) =>
  flagWhere(
    schema.users.active,
    filter,
    isAccountStatus,
    (v) => v === "active"
  );

/** The Password filter over `users.must_change_password`. */
const passwordWhere = (filter: Parsed) =>
  flagWhere(
    schema.users.mustChangePassword,
    filter,
    isAccountPasswordState,
    (v) => v === "mustChange"
  );

/**
 * The Role default filter: any of / none of the default role. Only the
 * default counts, never an extra, and the column is never null.
 */
const defaultRoleWhere = (filter: Parsed) =>
  choiceWhere(schema.users.roleId, filter, (v) => UUID.test(v));

/**
 * The Role filter over every role an account holds: its default
 * (`users.role_id`) and its extras (`user_roles`). Existence checks, so a
 * row is never multiplied and the count stays the count of accounts. `all`
 * counts the distinct listed roles held (the parser lists each id once; the
 * default is added only when no extra row repeats it). An
 * id that is not a uuid makes the whole filter malformed: dropping only that
 * id would change what `all` means. `empty` is not offered: every account
 * holds its default role.
 */
function roleWhere(filter: Parsed): SQL | undefined {
  if (filter?.type !== "set" || filter.operator === "empty") return undefined;
  if (!filter.values.every((v) => UUID.test(v))) return undefined;
  const extra = schema.userRoles;
  const holdsExtra = () =>
    db
      .select({ one: sql`1` })
      .from(extra)
      .where(
        and(
          eq(extra.userId, schema.users.id),
          inArray(extra.roleId, filter.values)
        )
      );
  const holdsDefault = inArray(schema.users.roleId, filter.values);
  switch (filter.operator) {
    case "any":
      return or(holdsDefault, exists(holdsExtra()));
    case "none":
      return not(or(holdsDefault, exists(holdsExtra()))!);
    case "all": {
      const held = sql`(select count(*) from ${extra} where ${extra.userId} = ${schema.users.id} and ${inArray(extra.roleId, filter.values)})`;
      return sql`(${held} + (case when ${holdsDefault} and not exists (select 1 from ${extra} where ${extra.userId} = ${schema.users.id} and ${extra.roleId} = ${schema.users.roleId}) then 1 else 0 end)) = ${filter.values.length}`;
    }
  }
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
  return and(
    searchWhere(query.q),
    roleWhere(filters.role),
    statusWhere(filters.status),
    passwordWhere(filters.password),
    defaultRoleWhere(filters.defaultRole)
  );
}
