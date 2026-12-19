/**
 * The equipment kind a unit type carries, through the real catalogue routes.
 *
 * It is what decides which silhouette the phone draws, and it is the admin's
 * to set (owner, 2026-11-30), so the routes must take it, keep it on an
 * unrelated edit, and refuse a value the app has no picture for. Needs the dev
 * Postgres and Redis:
 *   bun --env-file=.env test src/modules/master/test/index.unit-kind.test.ts
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Elysia } from "elysia";
import { inArray } from "drizzle-orm";

import { createSession, SESSION_COOKIE } from "../../auth/service";
import { db, schema } from "../../../db/index";
import { redis } from "../../../libs/redis";
import { errorHandler } from "../../../plugins/error-handler";
import { MasterModule } from "../index";

const app = new Elysia().use(errorHandler).use(MasterModule);
const uid = () => crypto.randomUUID().slice(0, 8);
const tag = `ZZ Uji Kind ${uid()}`;

const made = {
  users: [] as string[],
  roles: [] as string[],
  types: [] as string[],
};
let cookie = "";

const send = (method: string, path: string, body?: unknown) =>
  app.handle(
    new Request(`http://localhost${path}`, {
      method,
      headers: body
        ? { cookie, "content-type": "application/json" }
        : { cookie },
      ...(body ? { body: JSON.stringify(body) } : {}),
    })
  );

type Row = { id: string; name: string; unitKind?: string };

/** The type as its detail answers it. */
async function read(id: string): Promise<Row> {
  const res = await send("GET", `/master/jenis-unit/${id}`);
  return ((await res.json()) as { data: Row }).data;
}

/** Creates a type through the route and answers it, read back by name. */
async function create(body: Record<string, unknown>): Promise<Row> {
  const res = await send("POST", "/master/jenis-unit", body);
  expect(res.status).toBe(201);
  const list = await send(
    "GET",
    `/master/jenis-unit?search=${encodeURIComponent(body.name as string)}`
  );
  const rows = ((await list.json()) as { data: { data: Row[] } }).data.data;
  const row = rows.find((r) => r.name === body.name)!;
  made.types.push(row.id);
  return row;
}

beforeAll(async () => {
  if (redis.status === "end") await redis.connect();
  const [role] = await db
    .insert(schema.roles)
    .values({ slug: `zz-kind-${uid()}`, name: tag, scope: "all" })
    .returning({ id: schema.roles.id });
  made.roles.push(role!.id);
  await db
    .insert(schema.rolePermissions)
    .values({ roleId: role!.id, menuSlug: "jenis-unit", mode: "manage" });
  const [user] = await db
    .insert(schema.users)
    .values({
      email: `zz-${uid()}@uji.local`,
      name: tag,
      passwordHash: "x",
      roleId: role!.id,
      mustChangePassword: false,
    })
    .returning({ id: schema.users.id });
  made.users.push(user!.id);
  const session = await createSession("user", user!.id, "cookie");
  cookie = `${SESSION_COOKIE}=${session.id}`;
});

afterAll(async () => {
  if (made.types.length)
    await db
      .delete(schema.unitTypes)
      .where(inArray(schema.unitTypes.id, made.types));
  if (made.users.length)
    await db.delete(schema.users).where(inArray(schema.users.id, made.users));
  if (made.roles.length)
    await db.delete(schema.roles).where(inArray(schema.roles.id, made.roles));
});

describe("a unit type's equipment kind", () => {
  test("a new type is `other` until somebody picks one", async () => {
    const row = await create({ name: `${tag} A` });
    expect(row.unitKind).toBe("other");
  });

  test("it can be chosen on create, changed on edit, and survives an unrelated edit", async () => {
    const created = await create({ name: `${tag} B`, unitKind: "dozer" });
    expect(created.unitKind).toBe("dozer");

    await send("PATCH", `/master/jenis-unit/${created.id}`, {
      name: `${tag} B2`,
    });
    expect((await read(created.id)).unitKind).toBe("dozer");

    await send("PATCH", `/master/jenis-unit/${created.id}`, {
      unitKind: "grader",
    });
    expect((await read(created.id)).unitKind).toBe("grader");

    const listed = (
      (await (
        await send(
          "GET",
          `/master/jenis-unit?search=${encodeURIComponent(tag)}`
        )
      ).json()) as { data: { data: Row[] } }
    ).data.data;
    expect(listed.find((r) => r.id === created.id)?.unitKind).toBe("grader");
  });

  test("a kind the app has no picture for is refused", async () => {
    const res = await send("POST", "/master/jenis-unit", {
      name: `${tag} C`,
      unitKind: "crane",
    });
    expect(res.status).toBe(422);
  });
});
