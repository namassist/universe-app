import { Elysia, t } from "elysia";
import {
  commonPaginatedResponse,
  commonResponse,
  DatatableToolkit,
  ResponseToolkit,
} from "@utils";

import { requireAuth } from "../../../plugins/auth";
import {
  ClientCreateSchema,
  ClientDetailSchema,
  ClientListSchema,
  ClientParamsSchema,
  ClientQuerySchema,
  ClientRotateSchema,
  ClientTokenSchema,
  ClientUpdateSchema,
} from "./schema";
import { ClientService } from "./service";

export const ClientsModule = new Elysia({
  prefix: "/integration-clients",
  tags: ["integrations"],
})
  .use(requireAuth)

  // === LIST ===
  .get(
    "/",
    async ({ query, request }) => {
      const queryParam = DatatableToolkit.parseFilter(query, request.url);
      const result = await ClientService.findAll(queryParam);

      return ResponseToolkit.success(
        result,
        "Integration client list retrieved successfully",
        200
      );
    },
    {
      auth: { menu: "integrations", mode: "view" },
      query: ClientQuerySchema,
      detail: {
        summary: "List integration clients",
        description:
          "A page of the integration clients, never their tokens. `search` matches the name; `filter[status]` is `in` or `notin` over active, ending, scheduled, expired and revoked, judged against the site date. `sort` is `recent` (the default: revoked last, then the latest change, the latest creation, name, id) or `name`. An unknown filter key or an unreadable status is a 400; a page past the end answers no rows with the true total. Requires 'view' access to the integrations menu.",
      },
      response: commonPaginatedResponse(ClientListSchema, {
        include: [200, 400, 401, 403, 422, 500],
      }),
    }
  )

  // === CREATE ===
  .post(
    "/",
    async ({ body, principal, set }) => {
      const result = await ClientService.create(body, principal.id);
      // The one answer that carries a token: no proxy or browser keeps it.
      set.headers["cache-control"] = "no-store";
      set.status = 201;
      return ResponseToolkit.success(
        result,
        "Integration client created successfully",
        201
      );
    },
    {
      auth: { menu: "integrations", mode: "manage" },
      body: ClientCreateSchema,
      detail: {
        summary: "Register an integration client",
        description:
          "Registers a service and issues its token, which is in `data.token` of this answer and nowhere else: only its hash is kept, and the answer is sent `no-store`. A name a client not revoked already holds, whatever the case, is a 422 `name_taken`; an end date already past a 422 `already_ended`. A blank name is a 400 `invalid_name`, an address that is not an IP a 400 `invalid_ip`, a date that is no real day a 400 `invalid_date` and an end before the start a 400 `invalid_range`, each on the field at fault. Requires 'manage' access to the integrations menu.",
      },
      response: commonResponse(ClientTokenSchema, {
        include: [201, 400, 401, 403, 422, 500],
      }),
    }
  )

  // === DETAIL ===
  .get(
    "/:id",
    async ({ params }) => {
      const result = await ClientService.findOne(params.id);
      return ResponseToolkit.success(
        result,
        "Integration client retrieved successfully",
        200
      );
    },
    {
      auth: { menu: "integrations", mode: "view" },
      params: ClientParamsSchema,
      detail: {
        summary: "Get integration client",
        description:
          "Serves the edit page's prefetch, never the token. A revoked client is answered too, as revoked. An id that names no client is a 404 `integration_client_not_found`. Requires 'view' access to the integrations menu.",
      },
      response: commonResponse(ClientDetailSchema, {
        include: [200, 401, 403, 404, 422, 500],
      }),
    }
  )

  // === UPDATE ===
  .patch(
    "/:id",
    async ({ params, body, principal }) => {
      await ClientService.update(params.id, body, {
        id: principal.id,
        name: principal.name,
      });
      return ResponseToolkit.success(
        null,
        "Integration client updated successfully",
        200
      );
    },
    {
      auth: { menu: "integrations", mode: "manage" },
      params: ClientParamsSchema,
      body: ClientUpdateSchema,
      detail: {
        summary: "Update integration client",
        description:
          "Only the fields sent change, and the token is kept; a change to access or addresses applies on the service's next request. An edit that changes nothing writes and stamps nothing. A revoked client is a 422 `already_revoked`; a name a client not revoked holds a 422 `name_taken`; an end date already past a 422 `already_ended`. Dates are judged only when one is sent, against the range as it will stand. A blank name is a 400 `invalid_name`, an address that is not an IP a 400 `invalid_ip`, a date that is no real day a 400 `invalid_date`, an end before the start a 400 `invalid_range`. An id that names no client is a 404 `integration_client_not_found`. Requires 'manage' access to the integrations menu.",
      },
      response: commonResponse(t.Null(), {
        include: [200, 400, 401, 403, 404, 422, 500],
      }),
    }
  )

  // === ROTATE ===
  // An action on the client: it keeps the menu and the `manage` mode.
  .post(
    "/:id/rotate",
    async ({ params, body, set }) => {
      const result = await ClientService.rotate(params.id, body);
      set.headers["cache-control"] = "no-store";
      return ResponseToolkit.success(
        result,
        "Integration client token rotated successfully",
        200
      );
    },
    {
      auth: { menu: "integrations", mode: "manage" },
      params: ClientParamsSchema,
      body: ClientRotateSchema,
      detail: {
        summary: "Rotate integration client token",
        description:
          "Replaces the client's token and dates, and clears its last use. The old token stops on the next request; name, scopes and addresses stay. The new token is in `data.token`, shown this once, and the answer is sent `no-store`. A revoked client is a 422 `already_revoked`; an end date already past a 422 `already_ended`; a date that is no real day a 400 `invalid_date`; an end before the start a 400 `invalid_range`. An id that names no client is a 404 `integration_client_not_found`. Requires 'manage' access to the integrations menu.",
      },
      response: commonResponse(ClientTokenSchema, {
        include: [200, 400, 401, 403, 404, 422, 500],
      }),
    }
  )

  // === REVOKE ===
  .post(
    "/:id/revoke",
    async ({ params, principal }) => {
      await ClientService.revoke(params.id, principal.id);
      return ResponseToolkit.success(
        null,
        "Integration client revoked successfully",
        200
      );
    },
    {
      auth: { menu: "integrations", mode: "manage" },
      params: ClientParamsSchema,
      detail: {
        summary: "Revoke integration client",
        description:
          "Stamps who revoked the client and when, and its token stops on the next request. Nothing is deleted: the list still says who had access and until when, and the name is free for a replacement. A client already revoked is a 422 `already_revoked`, even when two admins revoke at once. An id that names no client is a 404 `integration_client_not_found`. Requires 'manage' access to the integrations menu.",
      },
      response: commonResponse(t.Null(), {
        include: [200, 400, 401, 403, 404, 422, 500],
      }),
    }
  );
