/**
 * The error handler, driven through HTTP on a small app: the real handler on
 * the root, as `app.ts` mounts it, and throwaway routes that fail in each way a
 * route can. Touches no store.
 */
import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { Elysia, t } from "elysia";
import { logger } from "@logger";
import {
  BadRequestError,
  ForbiddenError,
  NotFoundError,
  RateLimitError,
  UnauthorizedError,
  UnprocessableEntityError,
} from "@errors";

import { errorHandler } from "../error-handler";

const NAME_TAKEN = [{ field: "name", message: "Nama sudah dipakai" }];

/** A value a response schema stopped; it must not surface anywhere. */
const SECRET = "nik-510242676";

const refusingMacro = new Elysia({ name: "test/refusing" }).macro({
  refuse: {
    resolve() {
      throw new ForbiddenError("forbidden", "Akses ditolak");
    },
  },
});

/** The same failing routes, mounted under a module's prefix or the phone's. */
const failingRoutes = (prefix: string) =>
  new Elysia({ prefix })
    .use(refusingMacro)
    .get("/400", () => {
      throw new BadRequestError("bad_sort", "Urutan tidak dikenal", [
        { field: "sort", message: "Urutan tidak dikenal" },
      ]);
    })
    .get("/401", () => {
      throw new UnauthorizedError("invalid_credentials", "Password salah");
    })
    .get("/403", () => "never", { refuse: true })
    .get("/404", () => {
      throw new NotFoundError("role_not_found", "Role tidak ditemukan");
    })
    .get("/422", () => {
      throw new UnprocessableEntityError(
        "role_exists",
        "Role sudah ada",
        NAME_TAKEN
      );
    })
    .get("/429", () => {
      throw new RateLimitError("rate_limited", "Coba lagi sebentar");
    })
    .get("/429-wait", () => {
      throw new RateLimitError("rate_limited", "Coba lagi sebentar", 30);
    })
    .get("/query", () => "ok", {
      query: t.Object({ page: t.Number(), name: t.String() }),
    })
    .post("/body", () => "ok", { body: t.Object({ name: t.String() }) })
    .get(
      "/broken-response",
      // The cast stands for the bug: a handler that answers what it should not.
      () => ({ nik: SECRET, people: [{ age: SECRET }] }) as never,
      {
        response: t.Object({
          nik: t.Number(),
          people: t.Array(t.Object({ age: t.Number() })),
        }),
      }
    )
    .get("/broken-root", () => SECRET as never, {
      response: t.Union([t.Literal(1), t.Literal(2)]),
    })
    .get("/500", () => {
      throw new Error("the disk is gone");
    });

const app = new Elysia()
  .onError(errorHandler)
  .use(failingRoutes("/v1/roles"))
  .use(failingRoutes("/v1/mobile"));

const call = async (path: string, init?: RequestInit) => {
  const response = await app.handle(
    new Request(`http://localhost${path}`, init)
  );
  return { response, status: response.status, body: await response.json() };
};

const BAD_JSON = {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: '{"name": ',
};

/** What the process wrote to standard output while the logger was listening. */
let written: string[] = [];
const quietLevel = logger.level;
let stdout: ReturnType<typeof spyOn<typeof process.stdout, "write">>;

beforeEach(() => {
  written = [];
  logger.level = "error";
  stdout = spyOn(process.stdout, "write").mockImplementation(((
    chunk: string | Uint8Array
  ) => {
    written.push(String(chunk));
    return true;
  }) as typeof process.stdout.write);
});

afterEach(() => {
  stdout.mockRestore();
  logger.level = quietLevel;
});

/** The lines the logger wrote, each parsed as the one JSON object it is. */
const lines = () =>
  written
    .join("")
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line) => JSON.parse(line) as Record<string, unknown>);

describe("a thrown refusal", () => {
  test.each([
    [401, "invalid_credentials", "Password salah"],
    [403, "forbidden", "Akses ditolak"],
    [404, "role_not_found", "Role tidak ditemukan"],
    [429, "rate_limited", "Coba lagi sebentar"],
  ])("%p answers the envelope without data", async (status, code, message) => {
    const answer = await call(`/v1/roles/${status}`);

    expect(answer.status).toBe(status);
    expect(answer.body).toEqual({
      status,
      success: false,
      code,
      message,
      data: null,
    });
  });

  test.each([
    [400, "bad_sort", "Urutan tidak dikenal", "sort"],
    [422, "role_exists", "Role sudah ada", "name"],
  ])("%p names the fields at fault", async (status, code, message, field) => {
    const answer = await call(`/v1/roles/${status}`);

    expect(answer.status).toBe(status);
    expect(answer.body).toEqual({
      status,
      success: false,
      code,
      message,
      errors: [{ field, message: expect.any(String) }],
    });
  });

  test("a 429 sends Retry-After only when the wait is known", async () => {
    const known = await call("/v1/roles/429-wait");
    expect(known.status).toBe(429);
    expect(known.response.headers.get("retry-after")).toBe("30");

    const unknown = await call("/v1/roles/429");
    expect(unknown.response.headers.has("retry-after")).toBe(false);
  });

  test("is not logged", async () => {
    for (const path of ["400", "401", "403", "404", "422", "429"])
      await call(`/v1/roles/${path}`);
    expect(lines()).toEqual([]);
  });
});

describe("a failure of the framework", () => {
  test("a request that breaks the schema is a 422 naming each field", async () => {
    const { status, body } = await call("/v1/roles/query?page=x");

    expect(status).toBe(422);
    expect(body).toEqual({
      status: 422,
      success: false,
      code: "validation_failed",
      message: "Request failed validation",
      errors: expect.arrayContaining([
        { field: "page", message: expect.any(String) },
        { field: "name", message: expect.any(String) },
      ]),
    });
    expect(lines()).toEqual([]);
  });

  test("a body that is not JSON is a 400 on the body", async () => {
    const { status, body } = await call("/v1/roles/body", BAD_JSON);

    expect(status).toBe(400);
    expect(body).toEqual({
      status: 400,
      success: false,
      code: "invalid_body",
      message: "Request body could not be read",
      errors: [{ field: "body", message: "Request body could not be read" }],
    });
    expect(lines()).toEqual([]);
  });

  test("an address with no route is a 404", async () => {
    const { status, body } = await call("/v1/nothing-here");

    expect(status).toBe(404);
    expect(body).toEqual({
      status: 404,
      success: false,
      code: "not_found",
      message: "Route not found",
      data: null,
    });
    expect(lines()).toEqual([]);
  });

  test("anything else is a logged 500", async () => {
    const { status, body } = await call("/v1/roles/500");

    expect(status).toBe(500);
    expect(body).toEqual({
      status: 500,
      success: false,
      code: "internal_error",
      message: "Error: the disk is gone",
      data: null,
    });
    expect(lines()).toMatchObject([
      {
        method: "GET",
        path: "/v1/roles/500",
        status: 500,
        code: "internal_error",
        err: { message: "the disk is gone" },
      },
    ]);
  });
});

describe("a response that breaks its own schema", () => {
  test("is a logged 500, not the caller's 422", async () => {
    const { status, body } = await call("/v1/roles/broken-response");

    expect(status).toBe(500);
    expect(body).toMatchObject({ status: 500, code: "internal_error" });
    expect(lines()).toMatchObject([
      { path: "/v1/roles/broken-response", status: 500 },
    ]);
  });

  test("names the fields at fault and never their values", async () => {
    const { body } = await call("/v1/roles/broken-response");

    for (const said of [JSON.stringify(body), written.join("")]) {
      expect(said).toContain("nik, people/0/age");
      expect(said).not.toContain(SECRET);
    }
  });

  test("a body that is wrong as a whole still says so", async () => {
    const { body } = await call("/v1/roles/broken-root");
    expect(body).toMatchObject({
      message: expect.stringContaining("(the whole body)"),
    });
    expect(JSON.stringify(body)).not.toContain(SECRET);
  });
});

describe("under /v1/mobile", () => {
  test.each([
    [400, "bad_sort", "Urutan tidak dikenal"],
    [401, "invalid_credentials", "Password salah"],
    [403, "forbidden", "Akses ditolak"],
    [404, "role_not_found", "Role tidak ditemukan"],
    [422, "role_exists", "Role sudah ada"],
    [429, "rate_limited", "Coba lagi sebentar"],
  ])("a thrown %p keeps { code, message }", async (status, code, message) => {
    const answer = await call(`/v1/mobile/${status}`);

    expect(answer.status).toBe(status);
    expect(answer.body).toEqual({ code, message });
  });

  test("a request that breaks the schema keeps its issues", async () => {
    const { status, body } = await call("/v1/mobile/query?page=1");

    expect(status).toBe(422);
    expect(body).toEqual({
      code: "validation_failed",
      message: "Request failed validation",
      issues: [{ field: "name", message: expect.any(String) }],
    });
  });

  test("a response that breaks its schema stays a 422", async () => {
    const { status, body } = await call("/v1/mobile/broken-response");

    expect(status).toBe(422);
    expect(body).toEqual({
      code: "validation_failed",
      message: "Request failed validation",
      issues: expect.any(Array),
    });
  });

  test("a body that is not JSON stays a logged 500", async () => {
    const { status, body } = await call("/v1/mobile/body", BAD_JSON);

    expect(status).toBe(500);
    expect(body).toEqual({
      code: "internal_error",
      message: expect.any(String),
    });
    expect(lines()).toHaveLength(1);
  });

  test("an address with no route stays { code, message }", async () => {
    const { status, body } = await call("/v1/mobile/nothing-here");

    expect(status).toBe(404);
    expect(body).toEqual({ code: "not_found", message: "Route not found" });
  });

  test("a path that only begins alike is not the phone's", async () => {
    const { body } = await call("/v1/mobiles");
    expect(body).toMatchObject({ status: 404, success: false });
  });
});
