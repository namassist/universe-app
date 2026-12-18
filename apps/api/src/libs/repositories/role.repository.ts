/**
 * Roles: what each grants on the menus, and which accounts hold them. The role
 * list reads here, with its sorts and filters declared beside it.
 */

import { and, asc, eq, exists, ilike, inArray, or, sql } from "drizzle-orm";
import { union } from "drizzle-orm/pg-core";
import {
  isMenuSlug,
  isRoleInUse,
  ROLE_FILTER_SPEC,
  ROLE_IN_USE_VALUES,
  SCOPES,
  type EffectivePermissions,
} from "@universe/contracts";
import type {
  DatatableType,
  DefaultSort,
  PaginationResponse,
  RoleList,
} from "@types";
import { DatatableToolkit } from "@utils";

import { db, schema } from "../../db/index";
import { choiceWhere, flagWhere, oneOf } from "../filter-where";
import { literalPattern } from "../like";

const role = schema.roles;

/**
 * The list's sort keys. `recent` is its own order: the role an admin changed
 * last first, `created_at` for roles never edited since.
 */
const roleOrderableColumns = {
  recent: [role.updatedAt, role.createdAt],
  name: role.name,
  createdAt: role.createdAt,
};

export const roleSortableFields = Object.keys(roleOrderableColumns);

export const roleDefaultSort: DefaultSort = {
  sort: "recent",
  direction: "desc",
};

/** Equal rows never swap places between pages. */
const roleTieBreakers = [asc(role.name), asc(role.id)];

/** The list's filters, as the screen declares them: two closed choices. */
export const roleFilterableFields = DatatableToolkit.fieldsOf(
  ROLE_FILTER_SPEC,
  {
    scope: { enum: SCOPES },
    inUse: { enum: ROLE_IN_USE_VALUES },
  }
);

export const roleFilterExample: Record<keyof typeof ROLE_FILTER_SPEC, string> =
  {
    scope: "in.dept,self",
    inUse: "in.yes",
  };

/** Held by an account, as its default role or as an extra one. */
const heldByAnAccount = or(
  exists(
    db
      .select({ one: sql`1` })
      .from(schema.users)
      .where(eq(schema.users.roleId, role.id))
  ),
  exists(
    db
      .select({ one: sql`1` })
      .from(schema.userRoles)
      .where(eq(schema.userRoles.roleId, role.id))
  )
)!;

/**
 * Accounts holding the role, each counted once: the API never stores a default
 * as an extra too, but a hand-written row must not count one person twice.
 */
const holderCount = sql<number>`(select count(*)::int from (${union(
  db
    .select({ userId: schema.users.id })
    .from(schema.users)
    .where(eq(schema.users.roleId, role.id)),
  db
    .select({ userId: schema.userRoles.userId })
    .from(schema.userRoles)
    .where(eq(schema.userRoles.roleId, role.id))
)}) as holders)`;

const listColumns = {
  id: role.id,
  slug: role.slug,
  name: role.name,
  description: role.description,
  scope: role.scope,
  locked: role.locked,
  userCount: holderCount,
  createdAt: role.createdAt,
};

export const RoleRepository = () => {
  /** What each role grants, by role id; a role with no grant maps to `{}`. */
  async function permissionsOf(
    roleIds: string[]
  ): Promise<Map<string, EffectivePermissions>> {
    const held = new Map<string, EffectivePermissions>(
      roleIds.map((id) => [id, {}])
    );
    if (!roleIds.length) return held;
    const rows = await db
      .select()
      .from(schema.rolePermissions)
      .where(inArray(schema.rolePermissions.roleId, roleIds));
    for (const row of rows) {
      const grants: EffectivePermissions | undefined = held.get(row.roleId);
      // A slug the menus no longer name grants nothing.
      if (grants && isMenuSlug(row.menuSlug)) grants[row.menuSlug] = row.mode;
    }
    return held;
  }

  /**
   * A page of the role list: the search over the name and the description,
   * the `scope` and `inUse` filters, on the page and on its count alike. An
   * unknown filter key, an unreadable value or an unknown sort is a
   * `BadRequestError`.
   */
  async function findAll(
    queryParam: DatatableType
  ): Promise<PaginationResponse<RoleList>> {
    const filters = DatatableToolkit.readFilters(
      queryParam.filter,
      roleFilterableFields
    );
    const orderBy = DatatableToolkit.parseSort(
      roleOrderableColumns,
      queryParam,
      roleDefaultSort,
      roleTieBreakers
    );
    const { page, limit, offset } = DatatableToolkit.paging(queryParam);
    const pattern: string | undefined = queryParam.search
      ? literalPattern(queryParam.search)
      : undefined;
    const where = and(
      choiceWhere(role.scope, filters.scope, oneOf(SCOPES)),
      flagWhere(
        heldByAnAccount,
        filters.inUse,
        isRoleInUse,
        (v) => v === "yes"
      ),
      pattern
        ? or(ilike(role.name, pattern), ilike(role.description, pattern))
        : undefined
    );

    const [rows, totalCount] = await Promise.all([
      db
        .select(listColumns)
        .from(role)
        .where(where)
        .orderBy(...orderBy)
        .limit(limit)
        .offset(offset),
      db.$count(role, where),
    ]);
    const permissions = await permissionsOf(rows.map((row) => row.id));
    return {
      data: rows.map((row) => ({
        ...row,
        permissions: permissions.get(row.id) ?? {},
        createdAt: row.createdAt.toISOString(),
      })),
      meta: { page, limit, totalCount },
    };
  }

  return { findAll, permissionsOf };
};
