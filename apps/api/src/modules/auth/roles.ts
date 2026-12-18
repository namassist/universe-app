import {
  and,
  asc,
  desc,
  eq,
  exists,
  ilike,
  inArray,
  or,
  sql,
} from "drizzle-orm";
import { Elysia, t } from "elysia";
import ExcelJS from "exceljs";
import {
  isRoleInUse,
  MENU_SLUGS,
  parseFilters,
  ROLE_FILTER_SPEC,
  SCOPES,
  type EffectivePermissions,
  type MenuSlug,
  type Scope,
} from "@universe/contracts";

import { requireAuth } from "../../plugins/auth";
import { choiceWhere, flagWhere } from "../../libs/filter-where";
import { literalPattern } from "../../libs/like";
import { XLSX_TYPE } from "../../libs/mime";
import { db, schema } from "../../db/index";
import {
  ErrorSchema,
  RoleMatrixSchema,
  RoleOptionSchema,
} from "../../libs/schemas";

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

/* ----------------------------------------------------- search and filters */

/**
 * What narrows the export: the search and the filters in the list's former
 * grammar. The list and the routes by id moved to the roles module (#287,
 * #288); the export follows them there and takes the list's query in #289.
 */
const ListQuerySchema = t.Object({
  q: t.Optional(t.String()),
  // `operator.value` filters (ADR-0013): see `ROLE_FILTER_SPEC`.
  scope: t.Optional(t.String()),
  inUse: t.Optional(t.String()),
});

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
 * The export's where clause: which roles a search and filters mean. The
 * search reaches the name and the description.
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

/** The export's order, the list's default: the latest change first, then `id`. */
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

  // Declared before any `/:id` read, so "export" is never parsed as an id.
  .get(
    "/export",
    async ({ query, set }) => {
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
  );
