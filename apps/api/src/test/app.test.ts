/**
 * The error handler's 500 path (`plugins/error-handler.ts`), driven through the whole
 * composed API. `GET /v1/monitoring-tap/export?date=...` hands its `date`
 * straight to Postgres, so a date no calendar has is an unexpected failure a
 * client can cause without any test-only route. What is pinned is what the
 * client sees (the error envelope) and the one line an operator reads.
 *
 * Needs the test Postgres and Redis:
 *   bun test src/test/app.test.ts
 */

import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  spyOn,
  test,
} from "bun:test";
import { eq } from "drizzle-orm";
import { logger } from "@logger";

import { app } from "../app";
import { db, schema } from "../db/index";
import { redis } from "../libs/redis";
import { createSession, SESSION_COOKIE } from "../modules/auth/service";

const uid = () => crypto.randomUUID().slice(0, 8);
const tag = `ZZ Uji App ${uid()}`;

const made = { roleId: "", userId: "" };
let cookie = "";

/** A date Postgres cannot read, so the export fails after validation passed. */
const BAD_DATE = "not-a-date";

beforeAll(async () => {
  if (redis.status === "end") await redis.connect();
  const [role] = await db
    .insert(schema.roles)
    .values({ slug: `zz-app-${uid()}`, name: `${tag} role`, scope: "dept" })
    .returning({ id: schema.roles.id });
  made.roleId = role!.id;
  await db
    .insert(schema.rolePermissions)
    .values({ roleId: made.roleId, menuSlug: "monitoring-tap", mode: "view" });
  const [user] = await db
    .insert(schema.users)
    .values({
      email: `zz-${uid()}@uji.local`,
      name: tag,
      passwordHash: "x",
      roleId: made.roleId,
      mustChangePassword: false,
    })
    .returning({ id: schema.users.id });
  made.userId = user!.id;
  const session = await createSession("user", made.userId, "cookie");
  cookie = `${SESSION_COOKIE}=${session.id}`;
});

afterAll(async () => {
  if (made.userId)
    await db.delete(schema.users).where(eq(schema.users.id, made.userId));
  if (made.roleId)
    await db.delete(schema.roles).where(eq(schema.roles.id, made.roleId));
});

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

const exportOn = (query: string, withCookie = true) =>
  app.handle(
    new Request(`http://localhost/v1/monitoring-tap/export?${query}`, {
      headers: withCookie ? { cookie } : {},
    })
  );

/** The lines the logger wrote, each parsed as the one JSON object it is. */
const lines = () =>
  written
    .join("")
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line) => JSON.parse(line) as Record<string, unknown>);

describe("an unexpected failure", () => {
  test("answers the 500 envelope without the stack", async () => {
    const response = await exportOn(`date=${BAD_DATE}`);

    expect(response.status).toBe(500);
    const body = (await response.json()) as Record<string, unknown>;
    expect(body).toEqual({
      status: 500,
      success: false,
      code: "internal_error",
      message: expect.any(String),
      data: null,
    });
    expect(String(body.message)).not.toContain("\n    at ");
  });

  test("writes one line with the method, path, status, code and user", async () => {
    await exportOn(`date=${BAD_DATE}`);

    const [line, ...rest] = lines();
    expect(rest).toEqual([]);
    expect(line).toMatchObject({
      level: 50,
      method: "GET",
      path: "/v1/monitoring-tap/export",
      status: 500,
      code: "internal_error",
      userId: made.userId,
    });
    expect(line!.err).toMatchObject({
      type: expect.any(String),
      message: expect.any(String),
      stack: expect.any(String),
    });
  });

  test("writes the failed query with no bound value but the one Postgres quotes", async () => {
    await exportOn(`date=${BAD_DATE}`);

    const { err } = lines()[0] as { err: Record<string, unknown> };
    expect(err.message).toContain("Failed query: select");
    expect(err.postgres).toMatchObject({ code: "22007" });
    expect(err).not.toHaveProperty("params");
    // Postgres quotes the one value it refused; the range's other end was
    // bound too and is nowhere in the line.
    expect(err.message).toContain(`"${BAD_DATE} 00:00:00"`);
    expect(written.join("")).not.toContain(`${BAD_DATE} 23:59:59`);
  });

  test("never writes the query string, not even a token in it", async () => {
    await exportOn(`date=${BAD_DATE}&token=uvk_do-not-log-me`);

    const output = written.join("");
    expect(lines()).toHaveLength(1);
    expect(output).not.toContain("uvk_do-not-log-me");
    expect(lines()[0]!.path).toBe("/v1/monitoring-tap/export");
  });
});
