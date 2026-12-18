import { t } from "elysia";
import { SCOPES } from "@universe/contracts";
import {
  roleDefaultSort,
  roleFilterableFields,
  roleFilterExample,
  roleSortableFields,
} from "@repositories";
import { datatableQueryParams } from "@types";

import { AccessModeSchema, PermissionsSchema } from "../../libs/schemas";

/** The role list's query: paging, search, sort and filters. */
export const RoleQuerySchema = datatableQueryParams({
  sortFields: roleSortableFields,
  filterFields: roleFilterableFields,
  defaultSort: roleDefaultSort,
  filterExample: roleFilterExample,
});

/**
 * The role export's query: the list's own, without its paging, so the file
 * holds every row the search, the filters and the sort select.
 */
export const RoleExportQuerySchema = t.Omit(RoleQuerySchema, [
  "page",
  "perPage",
]);

/** What the list and the detail both say of a role. */
const roleFields = {
  id: t.String({
    format: "uuid",
    description: "The role's id",
    examples: ["0b7e3c1a-4f2d-4c8e-9a51-2d6f0e9b7c43"],
  }),
  slug: t.String({
    description: "The role's unique key, derived from its name",
    examples: ["admin-produksi"],
  }),
  name: t.String({
    description: "The role's name",
    examples: ["Admin Produksi"],
  }),
  description: t.String({
    description: "What the role is for; empty when none was written",
    examples: ["Mengelola alokasi unit dan roster"],
  }),
  scope: t.UnionEnum(SCOPES, {
    description:
      "Which rows a holder sees: all of them, their department's, or their own",
    examples: ["dept"],
  }),
  locked: t.Boolean({
    description:
      "The bootstrap superadmin: shown read-only, never edited or deleted",
    examples: [false],
  }),
  userCount: t.Integer({
    description:
      "Accounts holding the role, as their default or an extra one, each counted once",
    examples: [3],
  }),
  permissions: t.Partial(PermissionsSchema, {
    description:
      "The mode the role grants per menu; a menu it does not name is not granted",
    examples: [{ roles: "manage", users: "view" }],
  }),
  createdAt: t.String({
    description: "When the role was created, an ISO timestamp",
    examples: ["2026-12-18T01:30:00.000Z"],
  }),
};

/** One row of the role list. */
export const RoleListSchema = t.Object(roleFields);

/** One role, as its edit page reads it; a locked role is answered too. */
export const RoleDetailSchema = t.Object(roleFields);

/**
 * A role's scope as a request names it. Spelled out rather than
 * `t.UnionEnum(SCOPES)`: an absent `t.UnionEnum` field is filled with its first
 * value, so a create that forgot the scope, or an edit of the permissions
 * alone, would hand the role `all`. The assertion below stops the build if the
 * list drifts from `SCOPES`.
 */
const ScopeUnion = t.Union(
  [t.Literal("all"), t.Literal("dept"), t.Literal("self")],
  {
    description:
      "Which rows a holder sees: all of them, their department's, or their own",
    examples: ["dept"],
  }
);

type IsExact<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
type Assert<T extends true> = T;
/* eslint-disable-next-line @typescript-eslint/no-unused-vars -- referenced by nothing on purpose: it only stops compiling on a drift */
type _ScopeInSync = Assert<
  IsExact<(typeof ScopeUnion)["static"], (typeof SCOPES)[number]>
>;

/**
 * What a role grants, as a request sends it: keyed loosely on purpose. A body
 * schema naming every menu would let Elysia strip an unknown one before the
 * service sees it, and a grant of a menu that does not exist would be answered
 * with success and an empty grant; keyed loosely, the service refuses it with
 * 422 `unknown_menu_slug` and names it.
 */
const PermissionsInputSchema = t.Record(t.String(), AccessModeSchema, {
  description:
    "The mode the role grants per menu; a menu left out is not granted",
  examples: [{ roles: "manage", users: "view" }],
});

const roleName = t.String({
  minLength: 1,
  description:
    "The role's name; unique, compared by its slug, and without a comma (the account import splits on it)",
  examples: ["Admin Produksi"],
});

const roleDescription = t.String({
  description: "What the role is for",
  examples: ["Mengelola alokasi unit dan roster"],
});

/** A new role. */
export const RoleCreateSchema = t.Object({
  name: roleName,
  description: t.Optional(roleDescription),
  scope: ScopeUnion,
  permissions: PermissionsInputSchema,
});

/** A change to a role: only what is sent changes. */
export const RoleUpdateSchema = t.Object({
  name: t.Optional(roleName),
  description: t.Optional(roleDescription),
  scope: t.Optional(ScopeUnion),
  permissions: t.Optional(PermissionsInputSchema),
});

/** One role of the selection list: enough to pick it by name. */
export const RoleOptionSchema = t.Object({
  id: roleFields.id,
  name: roleFields.name,
  scope: roleFields.scope,
});

/** One column of the RBAC matrix: a role's scope and what it grants. */
export const RoleMatrixSchema = t.Object({
  id: roleFields.id,
  name: roleFields.name,
  scope: roleFields.scope,
  permissions: roleFields.permissions,
});
