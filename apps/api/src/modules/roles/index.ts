import { Elysia } from "elysia";
import {
  commonPaginatedResponse,
  DatatableToolkit,
  ResponseToolkit,
} from "@utils";

import { requireAuth } from "../../plugins/auth";
import { RoleListSchema, RoleQuerySchema } from "./schema";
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
  );
