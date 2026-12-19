/**
 * The `auth` macro's `menu` as a function of the route's params: what it
 * resolves to is all that opens the route, and resolving to nothing opens
 * nothing.
 * Needs the test Postgres and Redis:
 *   bun test src/plugins/test/auth.menu.test.ts
 */

import { afterAll, beforeAll, expect, test } from "bun:test";
import { Elysia, t } from "elysia";
import { inArray } from "drizzle-orm";
import { MENU_SLUGS, type MenuSlug } from "@universe/contracts";

import { createSession, SESSION_COOKIE } from "../../modules/auth/service";
import { db, schema } from "../../db/index";
import { redis } from "../../libs/redis";
import { requireAuth } from "../auth";

const params = t.Object({ key: t.String() });

const app = new Elysia()
  .use(requireAuth)
  .get("/one/:key", () => "open", {
    auth: {
      menu: ({ key }) => (key === "roles" ? "roles" : []),
      mode: "manage",
    },
    params,
  })
  .get("/several/:key", () => "open", {
    auth: {
      menu: ({ key }) => (key === "roles" ? ["users", "roles"] : []),
      mode: "manage",
    },
    params,
  })
  // What a lookup with no entry gives at run time, whatever its type says.
  .get("/missing/:key", () => "open", {
    auth: { menu: () => undefined as unknown as MenuSlug, mode: "view" },
    params,
  })
  // A name every object answers to is not a grant.
  .get("/inherited/:key", () => "open", {
    auth: { menu: ({ key }) => key as MenuSlug, mode: "view" },
    params,
  });

const tag = `ZZ Uji Gerbang ${crypto.randomUUID().slice(0, 8)}`;
const made = { users: [] as string[], roles: [] as string[] };
let everything = "";
let rolesView = "";

async function signIn(
  grants: { menuSlug: MenuSlug; mode: "view" | "manage" }[]
): Promise<string> {
  const uid = crypto.randomUUID().slice(0, 8);
  const [role] = await db
    .insert(schema.roles)
    .values({ slug: `zz-gerbang-${uid}`, name: tag, scope: "all" })
    .returning({ id: schema.roles.id });
  made.roles.push(role!.id);
  await db
    .insert(schema.rolePermissions)
    .values(grants.map((grant) => ({ roleId: role!.id, ...grant })));
  const [user] = await db
    .insert(schema.users)
    .values({
      email: `zz-${uid}@uji.local`,
      name: tag,
      passwordHash: "x",
      roleId: role!.id,
      mustChangePassword: false,
    })
    .returning({ id: schema.users.id });
  made.users.push(user!.id);
  const session = await createSession("user", user!.id, "cookie");
  return `${SESSION_COOKIE}=${session.id}`;
}

const status = async (path: string, cookie?: string): Promise<number> =>
  (
    await app.handle(
      new Request(
        `http://localhost${path}`,
        cookie ? { headers: { cookie } } : {}
      )
    )
  ).status;

beforeAll(async () => {
  if (redis.status === "end") await redis.connect();
  everything = await signIn(
    MENU_SLUGS.map((menuSlug) => ({ menuSlug, mode: "manage" as const }))
  );
  rolesView = await signIn([{ menuSlug: "roles", mode: "view" }]);
});

afterAll(async () => {
  if (made.users.length)
    await db.delete(schema.users).where(inArray(schema.users.id, made.users));
  if (made.roles.length)
    await db.delete(schema.roles).where(inArray(schema.roles.id, made.roles));
});

test("the menu the params resolve to opens the route, one or several", async () => {
  expect(await status("/one/roles", everything)).toBe(200);
  expect(await status("/several/roles", everything)).toBe(200);
});

test("the route's mode still binds a resolved menu", async () => {
  expect(await status("/one/roles", rolesView)).toBe(403);
  expect(await status("/several/roles", rolesView)).toBe(403);
});

test("resolving to no menu refuses even a role that holds every menu", async () => {
  expect(await status("/one/other", everything)).toBe(403);
  expect(await status("/several/other", everything)).toBe(403);
  expect(await status("/missing/x", everything)).toBe(403);
});

test("a menu that is only an inherited property name is not a grant", async () => {
  expect(await status("/inherited/constructor", everything)).toBe(403);
  expect(await status("/inherited/toString", everything)).toBe(403);
});

test("no session is a 401, whatever the menu resolves to", async () => {
  expect(await status("/one/roles")).toBe(401);
  expect(await status("/one/other")).toBe(401);
});
