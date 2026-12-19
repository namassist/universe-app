/**
 * The integration API — what another service on the site network reads.
 *
 * Today one read: the employee register with its SIMPER codes and photo, for
 * a service whose own use of it is its own business (owner, 2026-10-09). What
 * goes out is chosen field by field: see `service.ts`.
 *
 * Every route carries `integration: <scope>`, never `auth`. The two
 * boundaries stay apart on purpose: the user macro resolves a bearer as a
 * *session id* first, and a known issue already comes from a principal being
 * judged as the wrong kind; here only a token of ours is read
 * (`presentedToken` refuses a session id outright), and a token is never
 * looked for on the user routes. A service holds no role, no menu and no
 * scope over departments — it holds scopes over reads, and that is all it can
 * be granted.
 *
 * The success bodies are bare (the employee, the page `{ data, page, limit,
 * total }`) and the query is `page`, `limit`, `status` and `q`, because the
 * services that read them are not deployed with us; the refusals are thrown
 * like every other route's (`.claude/rules/errors-and-responses.md`, "The
 * integration API").
 */

import { Elysia, t } from "elysia";
import type { IntegrationScope } from "@universe/contracts";
import { commonResponse, fileResponse } from "@utils";

import { clientIp } from "../../../libs/client-ip";
import {
  IntegrationEmployeeParamsSchema,
  IntegrationEmployeePageSchema,
  IntegrationEmployeeQuerySchema,
  IntegrationEmployeeSchema,
} from "./schema";
import { IntegrationEmployeesService } from "./service";

/**
 * Guards a route behind a live integration token holding `scope`, and puts
 * the client on the context as `integration`. A refusal is thrown by the
 * service, so `errorHandler` words it like any other.
 */
const requireIntegration = new Elysia({
  name: "auth/integration",
}).macro({
  integration(scope: IntegrationScope) {
    return {
      async resolve({ headers, request, server }) {
        const integration = await IntegrationEmployeesService.authenticate(
          headers.authorization,
          scope,
          {
            method: request.method,
            path: new URL(request.url).pathname,
            ip: clientIp(request, server),
          }
        );
        return { integration };
      },
    };
  },
});

const REFUSALS = [401, 403, 422, 429, 500] as const;

export const IntegrationEmployeesModule = new Elysia({
  prefix: "/integrations",
  tags: ["integrations"],
})
  .use(requireIntegration)

  // === EMPLOYEES ===
  .get(
    "/employees",
    ({ query }) => IntegrationEmployeesService.findAll(query),
    {
      integration: "employees:read",
      query: IntegrationEmployeeQuerySchema,
      response: {
        200: IntegrationEmployeePageSchema,
        ...commonResponse(t.Null(), { include: REFUSALS }),
      },
      detail: {
        summary: "List employees, by NIK, a page at a time",
        security: [{ integrationToken: [] }],
      },
    }
  )

  .get(
    "/employees/:nik",
    ({ params }) => IntegrationEmployeesService.findOne(params.nik),
    {
      integration: "employees:read",
      params: IntegrationEmployeeParamsSchema,
      response: {
        200: IntegrationEmployeeSchema,
        ...commonResponse(t.Null(), { include: [...REFUSALS, 404] }),
      },
      detail: {
        summary: "One employee by NIK",
        security: [{ integrationToken: [] }],
      },
    }
  )

  // === PHOTO ===
  /*
   * The bytes, streamed as the register's own photo route does. Its ETag is
   * the version the record carries, and a conditional request that still
   * matches is a 304 with no body.
   */
  .get(
    "/employees/:nik/photo",
    async ({ params, headers }) => {
      const photo = await IntegrationEmployeesService.findPhoto(
        params.nik,
        headers["if-none-match"]
      );
      const cacheHeaders = {
        etag: photo.etag,
        "cache-control": "private, no-cache",
        "x-content-type-options": "nosniff",
      };
      if (photo.notModified)
        return new Response(null, { status: 304, headers: cacheHeaders });
      return new Response(photo.file, {
        headers: { ...cacheHeaders, "content-type": photo.contentType },
      });
    },
    {
      integration: "employees:read",
      params: IntegrationEmployeeParamsSchema,
      // A file route declares no `response` (handlers.md, "A file response").
      detail: {
        summary: "An employee's photo (ETag / If-None-Match)",
        responses: fileResponse("image/*", "The employee's photo.", {
          include: [...REFUSALS, 404],
        }),
        security: [{ integrationToken: [] }],
      },
    }
  );
