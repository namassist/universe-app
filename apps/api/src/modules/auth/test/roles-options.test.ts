/**
 * The role selection list: `GET /roles/options`, every role slim, unbounded,
 * ordered by name, open to a holder of `view` on either `users` or `roles`
 * (ADR-0012). Needs the dev Postgres and Redis:
 *   bun --env-file=.env test src/modules/auth/test/roles-options.test.ts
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
const tag = `ZZ RoleOpsi ${uid()}`;

const made = { users: [] as string[], roles: [] as string[] };

let usersOnly: string;
let rolesOnly: string;
let neither: string;
let managerOnly: string;
const fixtureNames = [`${tag} b`, `${tag} A`, `${tag} c`];

async function makeRole(name: string, scope: "all" | "dept" | "self") {
  const [role] = await db
    .insert(schema.roles)
    .values({ slug: `zz-ro-${uid()}`, name, scope })
    .returning({ id: schema.roles.id });
  made.roles.push(role!.id);
  return role!.id;
}

async function makeUser(
  grants: { menu: "users" | "roles" | "mess"; mode: "view" | "manage" }[]
) {
  const roleId = await makeRole(`${tag} holder ${uid()}`, "all");
  if (grants.length)
    await db.insert(schema.rolePermissions).values(
      grants.map((g) => ({
        roleId,
        menuSlug: g.menu,
        mode: g.mode,
      }))
    );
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

const get = (cookie?: string) =>
  app.handle(
    new Request(
      "http://localhost/roles/options",
      cookie ? { headers: { cookie } } : {}
    )
  );

beforeAll(async () => {
  if (redis.status === "end") await redis.connect();
  await makeRole(fixtureNames[0]!, "dept");
  await makeRole(fixtureNames[1]!, "all");
  await makeRole(fixtureNames[2]!, "self");
  usersOnly = await makeUser([{ menu: "users", mode: "view" }]);
  rolesOnly = await makeUser([{ menu: "roles", mode: "view" }]);
  managerOnly = await makeUser([{ menu: "users", mode: "manage" }]);
  neither = await makeUser([{ menu: "mess", mode: "manage" }]);
});

afterAll(async () => {
  if (made.users.length)
    await db.delete(schema.users).where(inArray(schema.users.id, made.users));
  if (made.roles.length)
    await db.delete(schema.roles).where(inArray(schema.roles.id, made.roles));
});

describe("GET /roles/options", () => {
  test("is readable with the users grant only", async () => {
    expect((await get(usersOnly)).status).toBe(200);
  });

  test("is readable with the roles grant only", async () => {
    expect((await get(rolesOnly)).status).toBe(200);
  });

  test("is readable with users:manage and no roles grant", async () => {
    expect((await get(managerOnly)).status).toBe(200);
  });

  test("is refused (403) with neither grant, 401 without a session", async () => {
    expect((await get(neither)).status).toBe(403);
    expect((await get()).status).toBe(401);
  });

  test("answers every role slim, in name order", async () => {
    const rows = (await (await get(usersOnly)).json()) as {
      id: string;
      name: string;
      scope: string;
    }[];
    for (const r of rows)
      expect(Object.keys(r).sort()).toEqual(["id", "name", "scope"]);

    const all = await db.select({ id: schema.roles.id }).from(schema.roles);
    expect(rows.length).toBe(all.length);

    const mine = rows.filter((r) => r.name.startsWith(tag));
    expect(mine.length).toBeGreaterThanOrEqual(fixtureNames.length);
    const fixtures = mine
      .filter((r) => fixtureNames.includes(r.name))
      .map((r) => r.name);
    expect(fixtures).toEqual([`${tag} A`, `${tag} b`, `${tag} c`]);
    expect(mine.find((r) => r.name === `${tag} b`)!.scope).toBe("dept");
  });
});

describe("the roles reads that stay behind the roles grant", () => {
  test("an account holding users:view only gets 403 on the matrix and the export", async () => {
    for (const path of ["/roles/matrix", "/roles/export"]) {
      const res = await app.handle(
        new Request(`http://localhost${path}`, {
          headers: { cookie: usersOnly },
        })
      );
      expect(res.status).toBe(403);
    }
  });
});
