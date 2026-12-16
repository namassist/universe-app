import {
  and,
  asc,
  count,
  desc,
  eq,
  exists,
  ilike,
  inArray,
  isNull,
  or,
  sql,
} from "drizzle-orm";
import { Elysia, t } from "elysia";
import ExcelJS from "exceljs";
import {
  isMenuSlug,
  isRoleInUse,
  MENU_SLUGS,
  parseFilters,
  DEFAULT_PAGE_SIZE,
  ROLE_FILTER_SPEC,
  SCOPES,
  type EffectivePermissions,
  type MenuSlug,
  type Scope,
} from "@universe/contracts";

import { requireAuth } from "../../plugins/auth";
import { invalidateRoleHolders, roleHolderIds } from "./principal";
import { scopeNeedsNik } from "./user-roles";
import { choiceWhere, flagWhere } from "../../libs/filter-where";
import { literalPattern } from "../../libs/like";
import { XLSX_TYPE } from "../../libs/mime";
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
  RolePageSchema,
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

/** Two permission maps hold the same menu/level pairs, whatever their order. */
function samePermissions(
  a: Record<string, string | undefined>,
  b: Record<string, string | undefined>
): boolean {
  const pairs = (m: Record<string, string | undefined>) =>
    Object.entries(m)
      .filter(([, mode]) => mode !== undefined)
      .map(([slug, mode]) => `${slug}:${mode}`)
      .sort();
  const x = pairs(a);
  const y = pairs(b);
  return x.length === y.length && x.every((v, i) => v === y[i]);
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

/* ----------------------------------------------------- search and filters */

/** What narrows the list: the search and the filters, never the paging. */
const listQuery = {
  q: t.Optional(t.String()),
  // `operator.value` filters (ADR-0013): see `ROLE_FILTER_SPEC`.
  scope: t.Optional(t.String()),
  inUse: t.Optional(t.String()),
};
const ListQuerySchema = t.Object(listQuery);

const isScope = (value: string): value is Scope =>
  (SCOPES as readonly string[]).includes(value);

/** Held by an account, as its default role or as an extra one. */
const heldByAnAccount = or(
  exists(
    db
      .select({ one: sql`1` })
      .from(schema.users)
      .where(eq(schema.users.roleId, schema.roles.id))
  ),
  exists(
    db
      .select({ one: sql`1` })
      .from(schema.userRoles)
      .where(eq(schema.userRoles.roleId, schema.roles.id))
  )
)!;

/**
 * The list's where clause: the one place the list, its count and the export
 * decide which roles a search and filters mean. The search reaches the name
 * and the description.
 */
function listWhere(query: typeof ListQuerySchema.static) {
  const needle = query.q?.trim();
  const pattern = needle ? literalPattern(needle) : "";
  const filters = parseFilters(
    ROLE_FILTER_SPEC,
    (name) => (query as Record<string, string | undefined>)[name]
  );
  const r = schema.roles;
  return and(
    choiceWhere(r.scope, filters.scope, isScope),
    flagWhere(heldByAnAccount, filters.inUse, isRoleInUse, (v) => v === "yes"),
    needle
      ? or(ilike(r.name, pattern), ilike(r.description, pattern))
      : undefined
  );
}

/** The list's order: the latest change first; `id` keeps pages from overlapping. */
const listOrder = [
  desc(schema.roles.updatedAt),
  desc(schema.roles.createdAt),
  asc(schema.roles.name),
  asc(schema.roles.id),
];

/**
 * The export sheet: a role per row, its scope, then one column per menu with
 * what the role holds there (`none`, `view` or `manage`).
 */
async function roleWorkbook(
  rows: { name: string; description: string; scope: string; id: string }[],
  permissions: Map<string, EffectivePermissions>
): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("roles");
  ws.addRow(["role", "deskripsi", "lingkup", ...MENU_SLUGS]);
  for (const r of rows) {
    const held = permissions.get(r.id) ?? {};
    ws.addRow([
      r.name,
      r.description,
      r.scope,
      ...MENU_SLUGS.map((slug) => held[slug] ?? "none"),
    ]);
  }
  return Buffer.from(await wb.xlsx.writeBuffer());
}

export const rolesRoutes = new Elysia({ prefix: "/roles", tags: ["roles"] })
  .use(requireAuth)

  .get(
    "/",
    async ({ query }) => {
      const page = query.page ?? 1;
      const pageSize = query.pageSize ?? DEFAULT_PAGE_SIZE;
      const where = listWhere(query);

      const [rows, [totals]] = await Promise.all([
        db
          .select()
          .from(schema.roles)
          .where(where)
          .orderBy(...listOrder)
          .limit(pageSize)
          .offset((page - 1) * pageSize),
        db.select({ total: count() }).from(schema.roles).where(where),
      ]);
      const ids = rows.map((r) => r.id);
      const [perms, counts] = await Promise.all([
        permissionsOf(ids),
        userCounts(ids),
      ]);
      return {
        rows: rows.map((r) =>
          toRole(r, perms.get(r.id) ?? {}, counts.get(r.id) ?? 0)
        ),
        total: totals?.total ?? 0,
        page,
        pageSize,
      };
    },
    {
      auth: { menu: "roles", mode: "view" },
      query: t.Object({
        ...listQuery,
        page: t.Optional(t.Integer({ minimum: 1 })),
        pageSize: t.Optional(t.Integer({ minimum: 1, maximum: 100 })),
      }),
      response: {
        200: RolePageSchema,
        401: ErrorSchema,
        403: ErrorSchema,
      },
      detail: {
        summary: "A page of the role list, latest change first",
        description:
          "Search (`q`) matches the name and the description. Filters: `scope` (any of / none of `all`, `dept`, `self`) and `inUse` (`yes` held by an account as its default or an extra role, `no` held by none). Paged by `page` and `pageSize` (default 10, no unbounded mode); a page past the end answers no rows with the true total (ADR-0012, ADR-0013).",
      },
    }
  )

  // Declared before any `/:id` read, so "export" is never parsed as an id.
  .get(
    "/export",
    async ({ query, set }) => {
      // The list's where clause, so the sheet is the list without its paging.
      const rows = await db
        .select()
        .from(schema.roles)
        .where(listWhere(query))
        .orderBy(...listOrder);
      const perms = await permissionsOf(rows.map((r) => r.id));
      set.headers["content-type"] = XLSX_TYPE;
      set.headers["content-disposition"] = 'attachment; filename="roles.xlsx"';
      return new Response(new Uint8Array(await roleWorkbook(rows, perms)));
    },
    {
      auth: { menu: "roles", mode: "view" },
      query: ListQuerySchema,
      // Described by hand: the body is a binary workbook, and a TypeBox
      // `response` schema would try to validate it as an object.
      detail: {
        summary:
          "Export the roles the list shows for this search and these filters, as a spreadsheet",
        responses: {
          200: {
            description:
              "An .xlsx with the columns role, deskripsi, lingkup, then one column per menu holding none, view or manage",
            content: {
              [XLSX_TYPE]: { schema: { type: "string", format: "binary" } },
            },
          },
          401: { description: "No session" },
          403: { description: "Lacks view on roles" },
        },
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

  // One role, for the edit page's prefetch. After the fixed reads above, so
  // "matrix" and "options" are never taken for an id.
  .get(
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
      const [perms, counts] = await Promise.all([
        permissionsOf([row.id]),
        userCounts([row.id]),
      ]);
      return toRole(row, perms.get(row.id) ?? {}, counts.get(row.id) ?? 0);
    },
    {
      auth: { menu: "roles", mode: "view" },
      params: t.Object({ id: t.String({ format: "uuid" }) }),
      response: {
        200: RoleSchema,
        401: ErrorSchema,
        403: ErrorSchema,
        404: ErrorSchema,
      },
      detail: {
        summary: "One role with its permissions",
        description:
          "Serves the edit page's prefetch. A locked role is returned too: the page shows it read-only.",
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

      // The bootstrap superadmin is reconciled by the seed, never edited here:
      // an edit could take `roles:manage` away and leave nobody to manage roles.
      if (row.locked)
        return status(409, {
          code: "role_locked",
          message: `Role "${row.name}" terkunci dan tidak bisa diubah`,
        });

      if (body.name?.includes(",")) return status(422, NAME_WITH_COMMA);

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

      // Only a real change of the name, description, scope or permissions
      // stamps the role, so it moves to the top of the list. A save that sends
      // the stored values back (the role form always sends all four) changes
      // nothing and stamps nothing.
      const name = body.name?.trim();
      const stored = (await permissionsOf([row.id])).get(row.id) ?? {};
      const changed = {
        ...(name !== undefined && name !== row.name ? { name } : {}),
        ...(body.description !== undefined &&
        body.description !== row.description
          ? { description: body.description }
          : {}),
        ...(body.scope !== undefined && body.scope !== row.scope
          ? { scope: body.scope }
          : {}),
      };
      const permissionsChanged =
        body.permissions !== undefined &&
        !samePermissions(body.permissions, stored);
      const [updated] =
        Object.keys(changed).length || permissionsChanged
          ? await db
              .update(schema.roles)
              .set({ ...changed, updatedAt: new Date() })
              .where(eq(schema.roles.id, params.id))
              .returning()
          : [row];

      if (permissionsChanged) await writePermissions(row.id, body.permissions!);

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
      detail: {
        summary: "Edit a role's name, scope, or permissions",
        description:
          "A locked role (the bootstrap superadmin) is refused with 409 `role_locked` and nothing is written.",
      },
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
