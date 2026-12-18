/**
 * The documented answers against the real ones, on a small app: the real
 * error handler and `openapi()` on the root, as `app.ts` mounts them, and
 * throwaway routes that answer with `ResponseToolkit` and declare
 * `commonResponse` or `commonPaginatedResponse`. Touches no store.
 *
 * Elysia never checks an error body against the route's schema, so the test
 * that each refusal matches what the route documents for its status is the
 * one that catches the two drifting apart.
 */
import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { openapi } from "@elysiajs/openapi";
import { Elysia, getSchemaValidator, t, type TSchema } from "elysia";
import { logger } from "@logger";
import {
  BadRequestError,
  ForbiddenError,
  NotFoundError,
  RateLimitError,
  UnauthorizedError,
  UnprocessableEntityError,
} from "@errors";
import type { PaginationResponse } from "@types";
import {
  commonPaginatedResponse,
  commonResponse,
  fileResponse,
  ResponseToolkit,
} from "@utils";

import { errorHandler } from "../../../plugins/error-handler";

const RoleSchema = t.Object({
  id: t.String({ description: "The role's id", examples: ["a1b2c3d4"] }),
  name: t.String({ description: "Its name", examples: ["Pengawas"] }),
});
type Role = typeof RoleSchema.static;

const ROLE: Role = { id: "a1b2c3d4", name: "Pengawas Lapangan" };
const PAGE: PaginationResponse<Role> = {
  data: [ROLE],
  meta: { page: 2, limit: 1, totalCount: 2 },
};
const NAME_TAKEN = [{ field: "name", message: "Nama sudah dipakai" }];

/** Every status a route of the web's may name, each refused the way it is. */
const refusals = new Elysia({ prefix: "/refusals" })
  .get(
    "/400",
    () => {
      throw new BadRequestError("bad_sort", "Urutan tidak dikenal", [
        { field: "sort", message: "Urutan tidak dikenal" },
      ]);
    },
    { response: commonResponse(RoleSchema, { include: [200, 400] }) }
  )
  .get(
    "/401",
    () => {
      throw new UnauthorizedError("unauthenticated", "Sesi tidak valid");
    },
    { response: commonResponse(RoleSchema, { include: [200, 401] }) }
  )
  .get(
    "/403",
    () => {
      throw new ForbiddenError("forbidden", "Akses ditolak");
    },
    { response: commonResponse(RoleSchema, { include: [200, 403] }) }
  )
  .get(
    "/404",
    () => {
      throw new NotFoundError("role_not_found", "Role tidak ditemukan");
    },
    { response: commonResponse(RoleSchema, { include: [200, 404] }) }
  )
  .get(
    "/422",
    () => {
      throw new UnprocessableEntityError(
        "role_exists",
        "Role sudah ada",
        NAME_TAKEN
      );
    },
    { response: commonResponse(RoleSchema, { include: [200, 422] }) }
  )
  .get(
    "/429",
    () => {
      throw new RateLimitError("rate_limited", "Coba lagi sebentar", 30);
    },
    { response: commonResponse(RoleSchema, { include: [200, 429] }) }
  )
  .get(
    "/500",
    () => {
      throw new Error("the disk is gone");
    },
    { response: commonResponse(RoleSchema, { include: [200, 500] }) }
  )
  .get("/query", () => ResponseToolkit.success(ROLE), {
    query: t.Object({ page: t.Number() }),
    response: commonResponse(RoleSchema, { include: [200, 422] }),
  })
  .post("/body", () => ResponseToolkit.success(ROLE), {
    body: t.Object({ name: t.String() }),
    response: commonResponse(RoleSchema, { include: [200, 400, 422] }),
  });

const answers = new Elysia({ prefix: "/answers" })
  .get("/role", () => ResponseToolkit.success(ROLE, "Role retrieved"), {
    response: commonResponse(RoleSchema, {
      include: [200, 401, 403, 404, 500],
    }),
  })
  .get("/nothing", () => ResponseToolkit.success(null), {
    response: commonResponse(t.Null(), { include: [200] }),
  })
  .post(
    "/created",
    ({ set }) => {
      set.status = 201;
      return ResponseToolkit.created(ROLE, "Role created");
    },
    { response: commonResponse(RoleSchema, { include: [201, 422] }) }
  )
  .post(
    "/created-by-success",
    ({ set }) => {
      set.status = 201;
      return ResponseToolkit.success(null, "Role created", 201);
    },
    { response: commonResponse(t.Null(), { include: [201] }) }
  )
  .post(
    "/accepted",
    ({ set }) => {
      set.status = 202;
      return ResponseToolkit.success(null, "Import queued", 202);
    },
    { response: commonResponse(t.Null(), { include: [202] }) }
  )
  .get("/page", () => ResponseToolkit.success(PAGE, "Roles retrieved"), {
    response: commonPaginatedResponse(RoleSchema, { include: [200, 422] }),
  })
  .get(
    "/paginated",
    () => ResponseToolkit.paginated(PAGE.data, PAGE.meta, "Roles retrieved"),
    { response: commonPaginatedResponse(RoleSchema, { include: [200] }) }
  )
  // The casts stand for the bug: Postgres answers `count(*)` as text, and a
  // `sql<number>` says otherwise.
  .get(
    "/page-counted-as-text",
    () =>
      ResponseToolkit.success({
        data: [],
        meta: { page: "1", limit: "10", totalCount: "42" },
      } as never),
    { response: commonPaginatedResponse(RoleSchema, { include: [200, 500] }) }
  )
  .get(
    "/page-counted-in-halves",
    () =>
      ResponseToolkit.paginated([], { page: 1, limit: 10, totalCount: 1.5 }),
    { response: commonPaginatedResponse(RoleSchema, { include: [200, 500] }) }
  );

/** A file answers no envelope: its route documents the file and its refusals. */
const SHEET_TYPE = "application/vnd.ms-excel";
const files = new Elysia({ prefix: "/files" }).get(
  "/sheet",
  () => new Response(new Uint8Array([0x50, 0x4b])),
  {
    detail: {
      responses: fileResponse(SHEET_TYPE, "A sheet of roles", {
        include: [400, 401],
      }),
    },
  }
);

const app = new Elysia()
  .use(openapi())
  .use(errorHandler)
  .use(answers)
  .use(refusals)
  .use(files);

const call = async (path: string, init?: RequestInit) => {
  const response = await app.handle(
    new Request(`http://localhost${path}`, init)
  );
  return { status: response.status, body: await response.json() };
};

const POST = { method: "POST" };
const BAD_JSON = {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: '{"name": ',
};

// The 500 is logged; the log is the error handler's to test.
let quiet: ReturnType<typeof spyOn<typeof logger, "error">>;
beforeAll(() => {
  quiet = spyOn(logger, "error").mockImplementation(() => {});
});
afterAll(() => quiet.mockRestore());

describe("a success answer", () => {
  test.each([
    [
      "the data",
      "/answers/role",
      undefined,
      200,
      { message: "Role retrieved", data: ROLE },
    ],
    [
      "nothing",
      "/answers/nothing",
      undefined,
      200,
      { message: "Success", data: null },
    ],
    [
      "a creation, through created",
      "/answers/created",
      POST,
      201,
      { message: "Role created", data: ROLE },
    ],
    [
      "a creation, through success",
      "/answers/created-by-success",
      POST,
      201,
      { message: "Role created", data: null },
    ],
    [
      "work accepted",
      "/answers/accepted",
      POST,
      202,
      { message: "Import queued", data: null },
    ],
    [
      "a repository's page",
      "/answers/page",
      undefined,
      200,
      { message: "Roles retrieved", data: PAGE },
    ],
    [
      "a page built by hand",
      "/answers/paginated",
      undefined,
      200,
      { message: "Roles retrieved", data: PAGE },
    ],
  ])("carries %s", async (_, path, init, status, rest) => {
    const answer = await call(path, init);

    expect(answer.status).toBe(status);
    expect(answer.body).toEqual({ status, success: true, ...rest });
  });
});

/** The schema the route documents for this status, applied to the body. */
const documented = (schema: TSchema, body: unknown) => ({
  matches: getSchemaValidator(schema).Check(body),
  fields: Object.keys(schema.properties as object).sort(),
  sent: Object.keys(body as object).sort(),
});

describe("a page's counts", () => {
  test.each([
    "/answers/page-counted-as-text",
    "/answers/page-counted-in-halves",
  ])("%p are refused as the route's own bug, never sent", async (path) => {
    const answer = await call(path);

    expect(answer.status).toBe(500);
    expect(answer.body).toMatchObject({ code: "internal_error" });
  });
});

describe("a refusal", () => {
  test.each([400, 401, 403, 404, 422, 429, 500] as const)(
    "%p is sent as documented",
    async (status) => {
      const answer = await call(`/refusals/${status}`);

      expect(answer.status).toBe(status);
      const { matches, fields, sent } = documented(
        commonResponse(RoleSchema, { include: [status] })[status],
        answer.body
      );
      expect(matches).toBe(true);
      expect(sent).toEqual(fields);
    }
  );

  test("a query that breaks the schema is sent as the 422 documented", async () => {
    const answer = await call("/refusals/query?page=x");

    expect(answer.status).toBe(422);
    expect(answer.body).toMatchObject({ code: "validation_failed" });
    const { matches, fields, sent } = documented(
      commonResponse(RoleSchema, { include: [422] })[422],
      answer.body
    );
    expect(matches).toBe(true);
    expect(sent).toEqual(fields);
  });

  // The words are copied from the error handler, which `libs/` may not
  // import; this is what keeps the two the same. The 500's example is the
  // production message, which a test run never sends.
  test.each([
    [400, "/refusals/body", BAD_JSON],
    [422, "/refusals/query?page=x", undefined],
    [404, "/nowhere", undefined],
  ] as const)(
    "the example of a %p is what the handler sends",
    async (status, path, init) => {
      const answer = await call(path, init);
      const sent = answer.body as { code: string; message: string };
      const { code, message } = commonResponse(RoleSchema, {
        include: [status],
      })[status].properties;

      expect(answer.status).toBe(status);
      expect({ code: sent.code, message: sent.message }).toEqual({
        code: code.examples[0],
        message: message.examples[0],
      });
    }
  );

  test("a page's refusal is documented as a plain route's is", () => {
    expect(
      commonPaginatedResponse(RoleSchema, { include: [422] })[422]
    ).toEqual(commonResponse(RoleSchema, { include: [422] })[422]);
  });
});

type Json = Record<string, unknown>;

describe("the OpenAPI document", () => {
  let paths: Record<string, Record<string, { responses: Json }>>;
  beforeAll(async () => {
    const document = (await call("/openapi/json")).body as {
      paths: typeof paths;
    };
    paths = document.paths;
  });

  const responses = (path: string, method = "get") =>
    paths[path]![method]!.responses as Record<
      string,
      { content: { "application/json": { schema: Json } } }
    >;
  const schemaOf = (path: string, status: number, method = "get") =>
    responses(path, method)[status]!.content["application/json"].schema;
  const propertiesOf = (schema: Json) =>
    schema.properties as Record<string, Json>;

  test("lists exactly the statuses a route names", () => {
    expect(Object.keys(responses("/answers/role")).sort()).toEqual([
      "200",
      "401",
      "403",
      "404",
      "500",
    ]);
    expect(Object.keys(responses("/answers/created", "post")).sort()).toEqual([
      "201",
      "422",
    ]);
  });

  test("documents the envelope around the route's data", () => {
    const success = schemaOf("/answers/role", 200);
    expect(propertiesOf(success).status).toMatchObject({ const: 200 });
    expect(propertiesOf(success).success).toMatchObject({ const: true });
    expect(propertiesOf(success).data).toMatchObject({
      properties: { id: { type: "string" }, name: { type: "string" } },
    });

    expect(
      propertiesOf(schemaOf("/answers/created", 201, "post")).status
    ).toMatchObject({ const: 201 });
  });

  test("documents every error with its code, and its fields or no data", () => {
    const plain = schemaOf("/answers/role", 404);
    expect(Object.keys(propertiesOf(plain)).sort()).toEqual([
      "code",
      "data",
      "message",
      "status",
      "success",
    ]);
    expect(propertiesOf(plain).code).toMatchObject({ type: "string" });
    expect(propertiesOf(plain).code).not.toHaveProperty("enum");
    expect(propertiesOf(plain).data).toMatchObject({ type: "null" });

    const withFields = schemaOf("/answers/created", 422, "post");
    expect(Object.keys(propertiesOf(withFields)).sort()).toEqual([
      "code",
      "errors",
      "message",
      "status",
      "success",
    ]);
  });

  test("documents a file as its own type, and its refusals as any route's", () => {
    const file = paths["/files/sheet"]!.get!.responses as Record<
      string,
      { description: string; content: Record<string, { schema: Json }> }
    >;
    expect(Object.keys(file).sort()).toEqual(["200", "400", "401"]);
    expect(file["200"]!.description).toBe("A sheet of roles");
    expect(file["200"]!.content).toEqual({
      [SHEET_TYPE]: { schema: { type: "string", format: "binary" } },
    });
    // The properties, not the whole schema: Elysia marks a route's own
    // schema `additionalProperties: false` once the route has answered.
    for (const status of [400, 401])
      expect(
        propertiesOf(file[status]!.content["application/json"]!.schema)
      ).toEqual(propertiesOf(schemaOf(`/refusals/${status}`, status)));
  });

  test("documents a page as its rows and page, limit and totalCount", () => {
    const page = propertiesOf(
      propertiesOf(schemaOf("/answers/page", 200)).data!
    );
    expect(page.data).toMatchObject({
      type: "array",
      items: { properties: { id: { type: "string" } } },
    });
    expect(Object.keys(propertiesOf(page.meta!)).sort()).toEqual([
      "limit",
      "page",
      "totalCount",
    ]);
    // A whole number, never the string Elysia's `t.Integer` also takes.
    for (const count of Object.values(propertiesOf(page.meta!))) {
      expect(count).toMatchObject({ type: "number", multipleOf: 1 });
      expect(count).not.toHaveProperty("anyOf");
    }
  });

  /** The envelope's own fields, leaving out the route's data. */
  const envelopeFields = (schema: Json, at = ""): [string, Json][] =>
    Object.entries(propertiesOf(schema)).flatMap(([name, field]) => {
      const path = `${at}${name}`;
      if (path === "data" && field.type !== "null")
        return field.properties && "meta" in propertiesOf(field)
          ? [[path, field], ...envelopeFields(field, `${path}.`)]
          : [];
      if (path === "data.data") return [[path, field]];
      if (field.type === "array")
        return [
          [path, field],
          ...envelopeFields(field.items as Json, `${path}[].`),
        ];
      if (field.properties)
        return [[path, field], ...envelopeFields(field, `${path}.`)];
      return [[path, field]];
    });

  test("describes every field of the envelope, with an example", () => {
    const documentedSchemas = [
      ...Object.values(responses("/answers/role")),
      ...Object.values(responses("/answers/created", "post")),
      ...Object.values(responses("/answers/page")),
    ].map((response) => response.content["application/json"].schema);

    for (const schema of documentedSchemas)
      for (const [path, field] of envelopeFields(schema)) {
        expect({ path, description: field.description }).toEqual({
          path,
          description: expect.any(String),
        });
        if (path !== "data" || field.type === "null")
          expect({ path, examples: field.examples }).toEqual({
            path,
            examples: expect.any(Array),
          });
      }
  });
});

/* The answers as the web's typed client reads them: Eden takes each route's
   `response` from `~Routes`. Checked by `bun run typecheck`. */

type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false;
const expectType = <Assertion extends true>(): Assertion | void => undefined;

type Routes = (typeof app)["~Routes"];
type RoleAnswers = Routes["answers"]["role"]["get"]["response"];
type PageAnswers = Routes["answers"]["page"]["get"]["response"];
type RefusalAnswers<Path extends Exclude<keyof Routes["refusals"], "body">> =
  Routes["refusals"][Path]["get"]["response"];

type PlainError<S> = {
  status: S;
  success: false;
  code: string;
  message: string;
  data: null;
};

expectType<
  Equal<
    RoleAnswers[200],
    { status: 200; success: true; message: string; data: Role }
  >
>();
expectType<Equal<RoleAnswers[404], PlainError<404>>>();
expectType<Equal<RoleAnswers[401], PlainError<401>>>();
expectType<Equal<RoleAnswers[403], PlainError<403>>>();
expectType<Equal<RefusalAnswers<"429">[429], PlainError<429>>>();
expectType<
  Equal<
    RefusalAnswers<"400">[400],
    {
      status: 400;
      success: false;
      code: string;
      message: string;
      errors: { field: string; message: string }[];
    }
  >
>();
expectType<
  Equal<
    Routes["answers"]["accepted"]["post"]["response"][202],
    { status: 202; success: true; message: string; data: null }
  >
>();
expectType<Equal<RoleAnswers[500], PlainError<500>>>();
expectType<
  Equal<
    Routes["answers"]["created"]["post"]["response"][422],
    {
      status: 422;
      success: false;
      code: string;
      message: string;
      errors: { field: string; message: string }[];
    }
  >
>();
expectType<
  Equal<Routes["answers"]["created"]["post"]["response"][201]["status"], 201>
>();
expectType<Equal<PageAnswers[200]["data"], PaginationResponse<Role>>>();

/** Never called: each line is a status the API never answers with. */
export const statusesTheApiNeverSends = (): unknown[] => [
  // @ts-expect-error a business conflict is a 422; 409 is the phone's alone
  commonResponse(RoleSchema, { include: [200, 409] }),
  // @ts-expect-error nothing is a 503
  commonResponse(RoleSchema, { include: [200, 503] }),
  // @ts-expect-error nothing to return is a 200 with `data: null`
  commonResponse(t.Null(), { include: [204] }),
  // @ts-expect-error a page is read, never created
  commonPaginatedResponse(RoleSchema, { include: [201] }),
];
