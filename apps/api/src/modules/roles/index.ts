import { Elysia, t } from "elysia";
import {
  commonPaginatedResponse,
  commonResponse,
  DatatableToolkit,
  ResponseToolkit,
} from "@utils";

import { requireAuth } from "../../plugins/auth";
import {
  RoleCreateSchema,
  RoleDetailSchema,
  RoleListSchema,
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
