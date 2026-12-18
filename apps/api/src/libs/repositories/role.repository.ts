/**
 * Roles: what each grants on the menus, and which accounts hold them. The role
 * list reads here, with its sorts and filters declared beside it.
 */

import {
  and,
  asc,
  eq,
  exists,
  ilike,
  inArray,
  isNull,
  ne,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import { union } from "drizzle-orm/pg-core";
import {
  isMenuSlug,
  isRoleInUse,
  ROLE_FILTER_SPEC,
  ROLE_IN_USE_VALUES,
  SCOPES,
  type EffectivePermissions,
  type Scope,
} from "@universe/contracts";
import type {
  DatatableType,
  DefaultSort,
  PaginationResponse,
  RoleDetail,
  RoleList,
  RoleMatrix,
  RoleOption,
} from "@types";
import { DatatableToolkit } from "@utils";

import { db, schema, type RoleRow, type Transaction } from "../../db/index";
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
  const dbInstance = db;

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
   * Which roles and in what order a list request means: the search over the
   * name and the description, the `scope` and `inUse` filters, and the sort.
   * An unknown filter key, an unreadable value or an unknown sort is a
   * `BadRequestError`.
   */
  function listQuery(queryParam: DatatableType): {
    where: SQL | undefined;
    orderBy: SQL[];
  } {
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
    return { where, orderBy };
  }

  /** List rows with what each role grants, and the timestamp as ISO. */
  async function withPermissions(
    rows: (Omit<RoleList, "permissions" | "createdAt"> & { createdAt: Date })[]
  ): Promise<RoleList[]> {
    const permissions = await permissionsOf(rows.map((row) => row.id));
    return rows.map((row) => ({
      ...row,
      permissions: permissions.get(row.id) ?? {},
      createdAt: row.createdAt.toISOString(),
    }));
  }

  /**
   * A page of the role list, the search, filters and sort of `listQuery` on
   * the page and on its count alike.
   */
  async function findAll(
    queryParam: DatatableType
  ): Promise<PaginationResponse<RoleList>> {
    const { where, orderBy } = listQuery(queryParam);
    const { page, limit, offset } = DatatableToolkit.paging(queryParam);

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
    return {
      data: await withPermissions(rows),
      meta: { page, limit, totalCount },
    };
  }

  /**
   * Every row the list request selects, in its order, with no paging: what
   * the role export writes.
   */
  async function findAllUnpaged(
    queryParam: DatatableType
  ): Promise<RoleList[]> {
    const { where, orderBy } = listQuery(queryParam);
    const rows = await db
      .select(listColumns)
      .from(role)
      .where(where)
      .orderBy(...orderBy);
    return await withPermissions(rows);
  }

  /** Every role, slim and unbounded, by name: the selection list. */
  async function findOptions(): Promise<RoleOption[]> {
    return await db
      .select({ id: role.id, name: role.name, scope: role.scope })
      .from(role)
      .orderBy(asc(role.name), asc(role.id));
  }

  /**
   * Every role with its scope and what it grants, in creation order: the RBAC
   * matrix, whatever the list is searched, filtered or paged to.
   */
  async function findMatrix(): Promise<RoleMatrix[]> {
    const rows = await db
      .select({ id: role.id, name: role.name, scope: role.scope })
      .from(role)
      .orderBy(asc(role.createdAt), asc(role.id));
    const permissions = await permissionsOf(rows.map((row) => row.id));
    return rows.map((row) => ({
      ...row,
      permissions: permissions.get(row.id) ?? {},
    }));
  }

  /** The role as stored; `null` when there is none. */
  async function findById(
    id: string,
    tx?: Transaction
  ): Promise<RoleRow | null> {
    const database = tx || dbInstance;
    const [row] = await database
      .select()
      .from(role)
      .where(eq(role.id, id))
      .limit(1);
    return row ?? null;
  }

  /** One role as the edit page reads it; `null` when there is none. */
  async function getDetail(
    id: string,
    tx?: Transaction
  ): Promise<RoleDetail | null> {
    const database = tx || dbInstance;
    const [row] = await database
      .select(listColumns)
      .from(role)
      .where(eq(role.id, id))
      .limit(1);
    if (!row) return null;
    const permissions = await permissionsOf([row.id]);
    return {
      ...row,
      permissions: permissions.get(row.id) ?? {},
      createdAt: row.createdAt.toISOString(),
    };
  }

  /**
   * The role holding a slug, leaving out `excludeId` (the role being saved);
   * `null` when none does.
   */
  async function findBySlug(
    slug: string,
    excludeId?: string,
    tx?: Transaction
  ): Promise<RoleRow | null> {
    const database = tx || dbInstance;
    const [row] = await database
      .select()
      .from(role)
      .where(
        and(eq(role.slug, slug), excludeId ? ne(role.id, excludeId) : undefined)
      )
      .limit(1);
    return row ?? null;
  }

  /** Every account holding the role, as its default or an extra one, once. */
  async function holderIds(
    roleId: string,
    tx?: Transaction
  ): Promise<string[]> {
    const database = tx || dbInstance;
    const [byDefault, byExtra] = await Promise.all([
      database
        .select({ id: schema.users.id })
        .from(schema.users)
        .where(eq(schema.users.roleId, roleId)),
      database
        .select({ id: schema.userRoles.userId })
        .from(schema.userRoles)
        .where(eq(schema.userRoles.roleId, roleId)),
    ]);
    return [...new Set([...byDefault, ...byExtra].map((h) => h.id))];
  }

  /**
   * The role's holders, default or extra, that have no NIK: the accounts a
   * scope needing one would leave unable to use it.
   */
  async function holdersWithoutNik(
    roleId: string,
    tx?: Transaction
  ): Promise<{ id: string; name: string }[]> {
    const database = tx || dbInstance;
    const users = schema.users;
    return await database
      .select({ id: users.id, name: users.name })
      .from(users)
      .where(
        and(
          isNull(users.nik),
          or(
            eq(users.roleId, roleId),
            exists(
              database
                .select({ one: sql`1` })
                .from(schema.userRoles)
                .where(
                  and(
                    eq(schema.userRoles.userId, users.id),
                    eq(schema.userRoles.roleId, roleId)
                  )
                )
            )
          )
        )
      )
      .orderBy(asc(users.name), asc(users.id));
  }

  /** Writes a new role, never locked: only the seed makes a locked one. */
  async function create(
    data: { slug: string; name: string; description: string; scope: Scope },
    tx?: Transaction
  ): Promise<RoleRow> {
    const database = tx || dbInstance;
    const [row] = await database
      .insert(role)
      .values({ ...data, locked: false })
      .returning();
    if (!row) throw new Error("role insert returned no row");
    return row;
  }

  /**
   * Writes a change to the role itself and stamps it, so it moves to the top
   * of the list (`roles.updated_at`).
   */
  async function update(
    id: string,
    changes: { name?: string; description?: string; scope?: Scope },
    tx?: Transaction
  ): Promise<void> {
    const database = tx || dbInstance;
    await database
      .update(role)
      .set({ ...changes, updatedAt: new Date() })
      .where(eq(role.id, id));
  }

  /** Replaces what the role grants with `permissions`, whole. */
  async function replacePermissions(
    roleId: string,
    permissions: EffectivePermissions,
    tx?: Transaction
  ): Promise<void> {
    const database = tx || dbInstance;
    await database
      .delete(schema.rolePermissions)
      .where(eq(schema.rolePermissions.roleId, roleId));
    const rows = Object.entries(permissions).flatMap(([menuSlug, mode]) =>
      mode ? [{ roleId, menuSlug, mode }] : []
    );
    if (rows.length) await database.insert(schema.rolePermissions).values(rows);
  }

  /**
   * Deletes the role, its grants with it. A role an account still holds is
   * refused by the foreign key, and the violation propagates.
   */
  async function remove(id: string, tx?: Transaction): Promise<void> {
    const database = tx || dbInstance;
    await database.delete(role).where(eq(role.id, id));
  }

  return {
    create,
    delete: remove,
    findAll,
    findAllUnpaged,
    findById,
    findBySlug,
    findMatrix,
    findOptions,
    getDetail,
    holderIds,
    holdersWithoutNik,
    permissionsOf,
    replacePermissions,
    update,
  };
};
