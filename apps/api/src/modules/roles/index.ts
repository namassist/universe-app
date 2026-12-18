import { Elysia, t } from "elysia";
import {
  commonPaginatedResponse,
  commonResponse,
  DatatableToolkit,
  fileResponse,
  ResponseToolkit,
} from "@utils";

import { XLSX_TYPE } from "../../libs/mime";
import { requireAuth } from "../../plugins/auth";
import {
  RoleCreateSchema,
  RoleDetailSchema,
  RoleExportQuerySchema,
  RoleListSchema,
  RoleMatrixSchema,
  RoleOptionSchema,
  RoleQuerySchema,
  RoleUpdateSchema,
} from "./schema";
import { RoleService } from "./service";

export const RolesModule = new Elysia({ prefix: "/roles", tags: ["roles"] })
  .use(requireAuth)

  // === LIST ===
  .get(
    "/",
    async ({ query, request }) => {
      const queryParam = DatatableToolkit.parseFilter(query, request.url);
      const result = await RoleService.findAll(queryParam);

      return ResponseToolkit.success(
        result,
        "Role list retrieved successfully",
        200
      );
    },
    {
      auth: { menu: "roles", mode: "view" },
      query: RoleQuerySchema,
      detail: {
        summary: "List roles, the latest change first",
        description:
          "A page of the role list. `search` matches the name and the description; `filter[scope]` and `filter[inUse]` narrow it. Each row carries what the role grants and how many accounts hold it. A page past the end answers no rows with the true total. Requires 'view' access to the roles menu.",
      },
      response: commonPaginatedResponse(RoleListSchema, {
        include: [200, 400, 401, 403, 422, 500],
      }),
    }
  )

  // === EXPORT ===
  // The fixed paths are declared before `/:id`, so a word is never read as an
  // id. The one answer not in the envelope: the body is the file.
  .get(
    "/export",
    async ({ query, request, set }) => {
      const queryParam = DatatableToolkit.parseFilter(query, request.url);
      const file = await RoleService.export(queryParam);

      set.headers["content-type"] = XLSX_TYPE;
      set.headers["content-disposition"] = 'attachment; filename="roles.xlsx"';
      return new Response(new Uint8Array(file));
    },
    {
      auth: { menu: "roles", mode: "view" },
      query: RoleExportQuerySchema,
      detail: {
        summary: "Export the roles the list selects, as a spreadsheet",
        description:
          "Every role the list's `search`, `filter[scope]`, `filter[inUse]` and sort select, unpaged, as an .xlsx file. Requires 'view' access to the roles menu.",
        responses: fileResponse(
          XLSX_TYPE,
          "An .xlsx with the columns role, deskripsi, lingkup, then one column per menu holding none, view or manage",
          { include: [400, 401, 403, 422, 500] }
        ),
      },
    }
  )

  // === MATRIX ===
  // The RBAC matrix reads this and nothing else: every role, whatever the list
  // above it is searched, filtered or paged to.
  .get(
    "/matrix",
    async () => {
      const result = await RoleService.matrix();
      return ResponseToolkit.success(
        result,
        "Role matrix retrieved successfully",
        200
      );
    },
    {
      auth: { menu: "roles", mode: "view" },
      detail: {
        summary: "Every role with its scope and permissions, creation order",
        description:
          "Every role, unbounded, in the order it was created, with its scope and what it grants per menu. Requires 'view' access to the roles menu.",
      },
      response: commonResponse(t.Array(RoleMatrixSchema), {
        include: [200, 401, 403, 500],
      }),
    }
  )

  // === OPTIONS ===
  .get(
    "/options",
    async () => {
      const result = await RoleService.options();
      return ResponseToolkit.success(
        result,
        "Role options retrieved successfully",
        200
      );
    },
    {
      // Open to the Users screen too: the account form picks a role from it,
      // and an admin who manages accounts may hold no `roles` grant.
      auth: { menu: ["users", "roles"], mode: "view" },
      detail: {
        summary: "Selection list of roles",
        description:
          "Every role, slim and unbounded, ordered by name (ADR-0012). Requires 'view' access to the users menu or the roles menu.",
      },
      response: commonResponse(t.Array(RoleOptionSchema), {
        include: [200, 401, 403, 500],
      }),
    }
  )

  // === CREATE ===
  .post(
    "/",
    async ({ body, set }) => {
      await RoleService.create(body);
      set.status = 201;
      return ResponseToolkit.success(null, "Role created successfully", 201);
    },
    {
      auth: { menu: "roles", mode: "manage" },
      body: RoleCreateSchema,
      detail: {
        summary: "Create a role",
        description:
          "A new role with its scope and what it grants per menu. A name another role already holds is a 422 `role_exists`, a name with a comma a 422 `role_name_comma`, and a menu that does not exist a 422 `unknown_menu_slug`. Requires 'manage' access to the roles menu.",
      },
      response: commonResponse(t.Null(), {
        include: [201, 400, 401, 403, 422, 500],
      }),
    }
  )

  // === DETAIL ===
  .get(
    "/:id",
    async ({ params }) => {
      const result = await RoleService.findOne(params.id);
      return ResponseToolkit.success(
        result,
        "Role detail retrieved successfully",
        200
      );
    },
    {
      auth: { menu: "roles", mode: "view" },
      params: t.Object({ id: t.String({ format: "uuid" }) }),
      detail: {
        summary: "One role with its permissions",
        description:
          "Serves the edit page's prefetch. A locked role is answered too: the page shows it read-only. An id that names no role is a 404 `role_not_found`. Requires 'view' access to the roles menu.",
      },
      response: commonResponse(RoleDetailSchema, {
        include: [200, 400, 401, 403, 404, 422, 500],
      }),
    }
  )

  // === UPDATE ===
  .patch(
    "/:id",
    async ({ params, body }) => {
      await RoleService.update(params.id, body);
      return ResponseToolkit.success(null, "Role updated successfully", 200);
    },
    {
      auth: { menu: "roles", mode: "manage" },
      params: t.Object({ id: t.String({ format: "uuid" }) }),
      body: RoleUpdateSchema,
      detail: {
        summary: "Edit a role's name, description, scope or permissions",
        description:
          "Only the fields sent change, and a save that changes nothing does not move the role to the top of the list. A holder's next request is answered with the new grants. A locked role (the bootstrap superadmin) is a 422 `role_locked`; a name another role holds a 422 `role_exists`; a scope that needs a NIK some holder lacks a 422 `scope_unsatisfiable`. Requires 'manage' access to the roles menu.",
      },
      response: commonResponse(t.Null(), {
        include: [200, 400, 401, 403, 404, 422, 500],
      }),
    }
  )

  // === DELETE ===
  .delete(
    "/:id",
    async ({ params }) => {
      await RoleService.delete(params.id);
      return ResponseToolkit.success(null, "Role deleted successfully", 200);
    },
    {
      auth: { menu: "roles", mode: "manage" },
      params: t.Object({ id: t.String({ format: "uuid" }) }),
      detail: {
        summary: "Delete a role",
        description:
          "Deletes the role and what it grants. A role an account still holds, as its default or an extra one, is a 422 `role_in_use`; the locked role (the bootstrap superadmin) a 422 `role_locked`. Requires 'manage' access to the roles menu.",
      },
      response: commonResponse(t.Null(), {
        include: [200, 400, 401, 403, 404, 422, 500],
      }),
    }
  );
