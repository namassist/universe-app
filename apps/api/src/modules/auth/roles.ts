import { and, asc, desc, eq, inArray, isNull } from "drizzle-orm";
import { Elysia, t } from "elysia";
import {
  isMenuSlug,
  type EffectivePermissions,
  type MenuSlug,
} from "@universe/contracts";

import { requireAuth } from "../../plugins/auth";
import { invalidateRoleHolders, roleHolderIds } from "./principal";
import { scopeNeedsNik } from "./user-roles";
import {
  db,
  isForeignKeyViolation,
  isUniqueViolation,
  schema,
  type RoleRow,
} from "../../db/index";
import {
  ErrorSchema,
  OptionalScopeSchema,
  PermissionsInputSchema,
  RoleMatrixSchema,
  RoleOptionSchema,
  RoleSchema,
  ScopeSchema,
} from "../../libs/schemas";

/**
 * The account import writes several roles in one cell, comma separated, so a
 * role whose name holds a comma could never be named there — nor survive the
 * Users screen's export being re-imported.
 */
const NAME_WITH_COMMA = {
  code: "role_name_comma",
  message: "Nama role tidak boleh mengandung koma",
};

function slugify(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "role"
  );
}

async function permissionsOf(roleIds: string[]) {
  if (!roleIds.length) return new Map<string, EffectivePermissions>();
  const rows = await db
    .select()
    .from(schema.rolePermissions)
    .where(inArray(schema.rolePermissions.roleId, roleIds));
  const map = new Map<string, EffectivePermissions>();
  for (const id of roleIds) map.set(id, {});
  for (const r of rows) map.get(r.roleId)![r.menuSlug as MenuSlug] = r.mode;
  return map;
}

/**
 * Accounts holding each role, as their default or as an extra one. Counted
 * per distinct account: the API never stores a default as an extra too, but a
 * hand-written row must not count one person twice.
 */
async function userCounts(roleIds: string[]) {
  if (!roleIds.length) return new Map<string, number>();
  const [byDefault, byExtra] = await Promise.all([
    db
      .select({ roleId: schema.users.roleId, userId: schema.users.id })
      .from(schema.users)
      .where(inArray(schema.users.roleId, roleIds)),
    db
      .select({
        roleId: schema.userRoles.roleId,
        userId: schema.userRoles.userId,
      })
      .from(schema.userRoles)
      .where(inArray(schema.userRoles.roleId, roleIds)),
  ]);
  const holders = new Map<string, Set<string>>(
    roleIds.map((id) => [id, new Set()])
  );
  for (const r of [...byDefault, ...byExtra])
    holders.get(r.roleId)?.add(r.userId);
  return new Map([...holders].map(([id, set]) => [id, set.size]));
}

function toRole(
  row: RoleRow,
  permissions: EffectivePermissions,
  userCount: number
) {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    description: row.description,
    scope: row.scope,
    locked: row.locked,
    userCount,
    permissions,
    createdAt: row.createdAt.toISOString(),
  };
}

/**
 * Menus are code, roles are data. A submitted slug is validated against the
 * contracts list rather than a Postgres enum, so adding a menu stays a code
 * change plus a seed — and a caller cannot introduce one through this API.
 */
function invalidSlugs(permissions: Record<string, string>): string[] {
  return Object.keys(permissions).filter((s) => !isMenuSlug(s));
}

async function writePermissions(
  roleId: string,
  permissions: EffectivePermissions
): Promise<void> {
  await db
    .delete(schema.rolePermissions)
    .where(eq(schema.rolePermissions.roleId, roleId));
  const rows = Object.entries(permissions).map(([menuSlug, mode]) => ({
    roleId,
    menuSlug,
    mode: mode!,
  }));
  if (rows.length) await db.insert(schema.rolePermissions).values(rows);
}

export const rolesRoutes = new Elysia({ prefix: "/roles", tags: ["roles"] })
  .use(requireAuth)

  .get(
    "/",
    async () => {
      const rows = await db
        .select()
        .from(schema.roles)
        .orderBy(
          desc(schema.roles.updatedAt),
          desc(schema.roles.createdAt),
          asc(schema.roles.name),
          asc(schema.roles.id)
        );
      const ids = rows.map((r) => r.id);
      const [perms, counts] = await Promise.all([
        permissionsOf(ids),
        userCounts(ids),
      ]);
      return rows.map((r) =>
        toRole(r, perms.get(r.id) ?? {}, counts.get(r.id) ?? 0)
      );
    },
    {
      auth: { menu: "roles", mode: "view" },
      response: {
        200: t.Array(RoleSchema),
        401: ErrorSchema,
        403: ErrorSchema,
      },
      detail: {
        summary: "List roles with their permission matrix, latest change first",
      },
    }
  )

  // The RBAC matrix reads this and nothing else, so it shows every role
  // whatever the list above it is searched, filtered or paged to. Its columns
  // stay in creation order, as they always were.
  .get(
    "/matrix",
    async () => {
      const rows = await db
        .select()
        .from(schema.roles)
        .orderBy(asc(schema.roles.createdAt), asc(schema.roles.id));
      const perms = await permissionsOf(rows.map((r) => r.id));
      return rows.map((r) => ({
        id: r.id,
        name: r.name,
        scope: r.scope,
        permissions: perms.get(r.id) ?? {},
      }));
    },
    {
      auth: { menu: "roles", mode: "view" },
      response: {
        200: t.Array(RoleMatrixSchema),
        401: ErrorSchema,
        403: ErrorSchema,
      },
      detail: {
        summary: "Every role with its scope and permissions, creation order",
      },
    }
  )

  /*
   * The selection list, beside the list read. Open to the Users screen too, so
   * an admin who manages accounts but holds no `roles` grant still sees role
   * names. Declared before any `/:id` read.
   */
  .get(
    "/options",
    async () =>
      db
        .select({
          id: schema.roles.id,
          name: schema.roles.name,
          scope: schema.roles.scope,
        })
        .from(schema.roles)
        .orderBy(schema.roles.name, schema.roles.id),
    {
      auth: { menu: ["users", "roles"], mode: "view" },
      response: {
        200: t.Array(RoleOptionSchema),
        401: ErrorSchema,
        403: ErrorSchema,
      },
      detail: {
        summary: "Selection list of roles",
        description:
          "Every role, slim, unbounded, ordered by name (ADR-0012). Readable with `view` on either the `users` or the `roles` menu.",
      },
    }
  )

  .post(
    "/",
    async ({ body, status }) => {
      if (body.name.includes(",")) return status(422, NAME_WITH_COMMA);
      const unknown = invalidSlugs(body.permissions);
      if (unknown.length)
        return status(422, {
          code: "unknown_menu_slug",
          message: `Menu tidak dikenal: ${unknown.join(", ")}`,
        });

      try {
        const [row] = await db
          .insert(schema.roles)
          .values({
            slug: slugify(body.name),
            name: body.name.trim(),
            description: body.description ?? "",
            scope: body.scope,
            locked: false,
          })
          .returning();
        await writePermissions(row!.id, body.permissions);
        return status(201, toRole(row!, body.permissions, 0));
      } catch (error) {
        if (isUniqueViolation(error, "roles_slug_unique"))
          return status(409, {
            code: "role_exists",
            message: `Role "${body.name}" sudah ada`,
          });
        throw error;
      }
    },
    {
      auth: { menu: "roles", mode: "manage" },
      body: t.Object({
        name: t.String({ minLength: 1 }),
        description: t.Optional(t.String()),
        scope: ScopeSchema,
        permissions: PermissionsInputSchema,
      }),
      response: {
        201: RoleSchema,
        401: ErrorSchema,
        403: ErrorSchema,
        409: ErrorSchema,
        422: ErrorSchema,
      },
      detail: { summary: "Create a role" },
    }
  )

  .patch(
    "/:id",
    async ({ params, body, status }) => {
      if (body.name?.includes(",")) return status(422, NAME_WITH_COMMA);
      const [row] = await db
        .select()
        .from(schema.roles)
        .where(eq(schema.roles.id, params.id))
        .limit(1);
      if (!row)
        return status(404, {
          code: "role_not_found",
          message: "Role tidak ditemukan",
        });

      if (body.permissions) {
        const unknown = invalidSlugs(body.permissions);
        if (unknown.length)
          return status(422, {
            code: "unknown_menu_slug",
            message: `Menu tidak dikenal: ${unknown.join(", ")}`,
          });
      }

      // Narrowing a scope can invalidate accounts that already hold the role.
      // Naming them is the difference between a blocked save and a silently
      // broken account.
      if (body.scope && body.scope !== row.scope && scopeNeedsNik(body.scope)) {
        // A NIK is the sole prerequisite for both dept and self. Every holder
        // counts — an extra role is held just as much as a default one.
        const holders = await roleHolderIds(row.id);
        const invalid = holders.length
          ? await db
              .select({ id: schema.users.id, name: schema.users.name })
              .from(schema.users)
              .where(
                and(inArray(schema.users.id, holders), isNull(schema.users.nik))
              )
          : [];
        if (invalid.length)
          return status(409, {
            code: "scope_unsatisfiable",
            message: `Lingkup "${body.scope}" memerlukan NIK; ${invalid.length} akun tidak memilikinya`,
            holders: invalid,
          });
      }

      // Any edit of the role stamps it, the permissions included, so the role
      // moves to the top of the list. A body with none of the four fields
      // changes nothing and stamps nothing.
      const touched =
        body.name !== undefined ||
        body.description !== undefined ||
        body.scope !== undefined ||
        body.permissions !== undefined;
      const [updated] = touched
        ? await db
            .update(schema.roles)
            .set({
              ...(body.name !== undefined ? { name: body.name.trim() } : {}),
              ...(body.description !== undefined
                ? { description: body.description }
                : {}),
              ...(body.scope !== undefined ? { scope: body.scope } : {}),
              updatedAt: new Date(),
            })
            .where(eq(schema.roles.id, params.id))
            .returning()
        : [row];

      if (body.permissions) await writePermissions(row.id, body.permissions);

      // Immediate effect: the next request of every holder is evaluated against
      // the new grants, with no re-login.
      await invalidateRoleHolders(row.id);

      const [perms, counts] = await Promise.all([
        permissionsOf([row.id]),
        userCounts([row.id]),
      ]);
      return toRole(updated!, perms.get(row.id) ?? {}, counts.get(row.id) ?? 0);
    },
    {
      auth: { menu: "roles", mode: "manage" },
      params: t.Object({ id: t.String({ format: "uuid" }) }),
      body: t.Object({
        name: t.Optional(t.String({ minLength: 1 })),
        description: t.Optional(t.String()),
        scope: OptionalScopeSchema,
        permissions: t.Optional(PermissionsInputSchema),
      }),
      response: {
        200: RoleSchema,
        401: ErrorSchema,
        403: ErrorSchema,
        404: ErrorSchema,
        409: t.Object({
          code: t.String(),
          message: t.String(),
          holders: t.Optional(
            t.Array(t.Object({ id: t.String(), name: t.String() }))
          ),
        }),
        422: ErrorSchema,
      },
      detail: { summary: "Edit a role's name, scope, or permissions" },
    }
  )

  .delete(
    "/:id",
    async ({ params, status }) => {
      const [row] = await db
        .select()
        .from(schema.roles)
        .where(eq(schema.roles.id, params.id))
        .limit(1);
      if (!row)
        return status(404, {
          code: "role_not_found",
          message: "Role tidak ditemukan",
        });

      // Losing the bootstrap superadmin locks everyone out.
      if (row.locked)
        return status(409, {
          code: "role_locked",
          message: `Role "${row.name}" terkunci dan tidak bisa dihapus`,
        });

      const holders = (await roleHolderIds(row.id)).length;
      if (holders > 0)
        return status(409, {
          code: "role_in_use",
          message: `Role "${row.name}" masih dipakai ${holders} user`,
          holders,
        });

      try {
        await db.delete(schema.roles).where(eq(schema.roles.id, row.id));
      } catch (error) {
        // Somebody was given the role between the count above and the delete.
        if (isForeignKeyViolation(error))
          return status(409, {
            code: "role_in_use",
            message: `Role "${row.name}" baru saja diberikan ke user`,
            holders: 1,
          });
        throw error;
      }
      await invalidateRoleHolders(row.id);
      return { ok: true };
    },
    {
      auth: { menu: "roles", mode: "manage" },
      params: t.Object({ id: t.String({ format: "uuid" }) }),
      response: {
        200: t.Object({ ok: t.Boolean() }),
        401: ErrorSchema,
        403: ErrorSchema,
        404: ErrorSchema,
        409: t.Object({
          code: t.String(),
          message: t.String(),
          holders: t.Optional(t.Integer()),
        }),
      },
      detail: { summary: "Delete a role" },
    }
  );
