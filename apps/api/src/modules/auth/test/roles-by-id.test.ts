/**
 * `GET /roles/:id`, the edit page's prefetch: one role with its permissions and
 * holder count, under `view` on `roles`. Needs the dev Postgres and Redis:
 *   bun --env-file=.env test src/modules/auth/test/roles-by-id.test.ts
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Elysia } from "elysia";
import { inArray } from "drizzle-orm";

import { createSession, SESSION_COOKIE } from "../service";
import { db, schema } from "../../../db/index";
import { redis } from "../../../libs/redis";
import { rolesRoutes } from "../roles";

const app = new Elysia().use(rolesRoutes);

const uid = () => crypto.randomUUID().slice(0, 8);
const tag = `ZZ RoleById ${uid()}`;

const made = { users: [] as string[], roles: [] as string[] };

let viewer: string;
let neither: string;
let target: string;
let lockedId: string;

async function makeRole(name: string, locked = false) {
  const [role] = await db
    .insert(schema.roles)
    .values({ slug: `zz-rb-${uid()}`, name, scope: "dept", locked })
    .returning({ id: schema.roles.id });
  made.roles.push(role!.id);
  return role!.id;
}

async function makeUser(
  grants: { menu: "users" | "roles" | "mess"; mode: "view" | "manage" }[]
) {
  const roleId = await makeRole(`${tag} holder ${uid()}`);
  if (grants.length)
    await db
      .insert(schema.rolePermissions)
      .values(grants.map((g) => ({ roleId, menuSlug: g.menu, mode: g.mode })));
  const [user] = await db
    .insert(schema.users)
    .values({
      email: `zz-${uid()}@uji.local`,
      name: tag,
      passwordHash: "x",
      roleId,
      mustChangePassword: false,
    })
    .returning({ id: schema.users.id });
  made.users.push(user!.id);
  const session = await createSession("user", user!.id, "cookie");
  return `${SESSION_COOKIE}=${session.id}`;
}

const get = (id: string, cookie?: string) =>
  app.handle(
    new Request(
      `http://localhost/roles/${id}`,
      cookie ? { headers: { cookie } } : {}
    )
  );

beforeAll(async () => {
  if (redis.status === "end") await redis.connect();
  target = await makeRole(`${tag} target`);
  lockedId = await makeRole(`${tag} locked`, true);
  await db.insert(schema.rolePermissions).values([
    { roleId: target, menuSlug: "employees", mode: "manage" },
    { roleId: target, menuSlug: "report", mode: "view" },
  ]);
  viewer = await makeUser([{ menu: "roles", mode: "view" }]);
  neither = await makeUser([{ menu: "users", mode: "manage" }]);
});

afterAll(async () => {
  if (made.users.length)
    await db.delete(schema.users).where(inArray(schema.users.id, made.users));
  if (made.roles.length)
    await db.delete(schema.roles).where(inArray(schema.roles.id, made.roles));
});

describe("GET /roles/:id", () => {
  test("answers the role with its scope, permissions and lock", async () => {
    const res = await get(target, viewer);
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.id).toBe(target);
    expect(body.name).toBe(`${tag} target`);
    expect(body.scope).toBe("dept");
    expect(body.locked).toBe(false);
    expect(body.userCount).toBe(0);
    expect(body.permissions).toEqual({ employees: "manage", report: "view" });
  });

  test("a locked role says so", async () => {
    const body = (await (await get(lockedId, viewer)).json()) as {
      locked: boolean;
    };
    expect(body.locked).toBe(true);
  });

  test("an unknown id is 404 role_not_found", async () => {
    const res = await get(crypto.randomUUID(), viewer);
    expect(res.status).toBe(404);
    expect(((await res.json()) as { code: string }).code).toBe(
      "role_not_found"
    );
  });

  test("an id that is not a uuid is refused, not read", async () => {
    expect((await get("nope", viewer)).status).toBe(422);
  });

  test("is refused (403) without view on roles, 401 without a session", async () => {
    expect((await get(target, neither)).status).toBe(403);
    expect((await get(target)).status).toBe(401);
  });

  test("the fixed read routes are not taken for an id", async () => {
    for (const path of ["matrix", "options"])
      expect(
        (
          await app.handle(
            new Request(`http://localhost/roles/${path}`, {
              headers: { cookie: viewer },
            })
          )
        ).status
      ).toBe(200);
  });
});
