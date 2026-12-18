import { t } from "elysia";
import { SCOPES } from "@universe/contracts";
import {
  roleDefaultSort,
  roleFilterableFields,
  roleFilterExample,
  roleSortableFields,
} from "@repositories";
import { datatableQueryParams } from "@types";

import { PermissionsSchema } from "../../libs/schemas";

/** The role list's query: paging, search, sort and filters. */
export const RoleQuerySchema = datatableQueryParams({
  sortFields: roleSortableFields,
  filterFields: roleFilterableFields,
  defaultSort: roleDefaultSort,
  filterExample: roleFilterExample,
});

/** One row of the role list. */
export const RoleListSchema = t.Object({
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
});
