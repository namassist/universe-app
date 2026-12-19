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
  type RoleOption,
  type Scope,
} from "@universe/contracts";
import type {
  DatatableType,
  DefaultSort,
  PaginationResponse,
  RoleDetail,
  RoleList,
  RoleMatrix,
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

/**
 * The accounts holding a role, by its id or by the outer query's `roles.id`:
 * those holding it as their default role, and those holding it as an extra
 * one. An account may sit in both.
 */
function holdersOf(
  roleId: string | typeof role.id,
  database: typeof db | Transaction = db
) {
  return {
    byDefault: database
      .select({ id: schema.users.id })
      .from(schema.users)
      .where(eq(schema.users.roleId, roleId)),
    byExtra: database
      .select({ id: schema.userRoles.userId })
      .from(schema.userRoles)
      .where(eq(schema.userRoles.roleId, roleId)),
  };
}

/** The holders of the role the outer query reads. */
const holdersOfRow = holdersOf(role.id);

/** Held by an account, as its default role or as an extra one. */
const heldByAnAccount = or(
  exists(holdersOfRow.byDefault),
  exists(holdersOfRow.byExtra)
)!;

/**
 * Accounts holding the role, each counted once: the API never stores a default
 * as an extra too, but a hand-written row must not count one person twice.
 */
const holderCount = sql<number>`(select count(*)::int from (${union(
  holdersOfRow.byDefault,
  holdersOfRow.byExtra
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
    roleIds: string[],
    tx?: Transaction
  ): Promise<Map<string, EffectivePermissions>> {
    const database = tx || dbInstance;
    const held = new Map<string, EffectivePermissions>(
      roleIds.map((id) => [id, {}])
    );
    if (!roleIds.length) return held;
    const rows = await database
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
    rows: (Omit<RoleList, "permissions" | "createdAt"> & { createdAt: Date })[],
    tx?: Transaction
  ): Promise<RoleList[]> {
    const permissions = await permissionsOf(
      rows.map((row) => row.id),
      tx
    );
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
    const [detail] = await withPermissions([row], tx);
    return detail ?? null;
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
    const holders = holdersOf(roleId, database);
    const [byDefault, byExtra] = await Promise.all([
      holders.byDefault,
      holders.byExtra,
    ]);
    return [...new Set([...byDefault, ...byExtra].map((h) => h.id))];
  }

  /**
   * How many of the role's holders, default or extra, have no NIK: the
   * accounts a scope needing one would leave unable to use it.
   */
  async function countHoldersWithoutNik(
    roleId: string,
    tx?: Transaction
  ): Promise<number> {
    const database = tx || dbInstance;
    const holders = holdersOf(roleId, database);
    return await database.$count(
      schema.users,
      and(
        isNull(schema.users.nik),
        inArray(schema.users.id, union(holders.byDefault, holders.byExtra))
      )
    );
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
    changes: {
      slug?: string;
      name?: string;
      description?: string;
      scope?: Scope;
    },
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
    countHoldersWithoutNik,
    holderIds,
    permissionsOf,
    replacePermissions,
    update,
  };
};
