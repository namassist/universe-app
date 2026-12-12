/**
 * The role list shows the role changed most recently first, and the RBAC
 * matrix reads its own list of every role in creation order. Needs the dev
 * Postgres and Redis:
 *   bun --env-file=.env test src/modules/auth/test/roles-order.test.ts
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Elysia } from "elysia";
import { eq, inArray } from "drizzle-orm";

import { invalidateUser } from "../principal";
import { createSession, SESSION_COOKIE } from "../session";
import { db, schema } from "../../../db/index";
import { redis } from "../../../libs/redis";
import { rolesRoutes } from "../roles";
import { usersRoutes } from "../users";

const app = new Elysia().use(usersRoutes).use(rolesRoutes);

const uid = () => crypto.randomUUID().slice(0, 8);
const tag = `ZZ Urut Role ${uid()}`;
const made = { roles: [] as string[], users: [] as string[] };
let adminRole = "";
let cookie = "";
let viewerCookie = "";

const send = (method: string, path: string, body?: unknown, as = cookie) =>
  app.handle(
    new Request(`http://localhost${path}`, {
      method,
      headers: {
        cookie: as,
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
  );

const pause = () => new Promise((r) => setTimeout(r, 15));

async function makeRole(name: string) {
  const res = await send("POST", "/roles", {
    name: `${tag} ${name}`,
    scope: "all",
    permissions: { dashboard: "view" },
  });
  expect(res.status).toBe(201);
  const row = (await res.json()) as { id: string };
  made.roles.push(row.id);
  return row.id;
}

async function makeUser(roleId: string, extra: string[] = []) {
  const [row] = await db
    .insert(schema.users)
    .values({
      email: `zz-urut-${uid()}@uji.local`,
      name: `${tag} akun`,
      passwordHash: "untouched",
      mustChangePassword: false,
      roleId,
    })
    .returning({ id: schema.users.id });
  made.users.push(row!.id);
  if (extra.length)
    await db
      .insert(schema.userRoles)
      .values(extra.map((r) => ({ userId: row!.id, roleId: r })));
  return row!.id;
}

/** This test's own roles, in the order the list returns them. */
async function order() {
  const page = (await (
    await send("GET", `/roles?q=${encodeURIComponent(tag)}&pageSize=100`)
  ).json()) as { rows: { id: string }[] };
  return page.rows.map((r) => r.id).filter((id) => made.roles.includes(id));
}

const stampOf = async (id: string) =>
  (
    await db
      .select({ at: schema.roles.updatedAt })
      .from(schema.roles)
      .where(eq(schema.roles.id, id))
  )[0]!.at.getTime();

beforeAll(async () => {
  if (redis.status === "end") await redis.connect();
  const [admin] = await db
    .insert(schema.roles)
    .values({ slug: `zz-urut-${uid()}`, name: `${tag} admin`, scope: "all" })
    .returning({ id: schema.roles.id });
  adminRole = admin!.id;
  made.roles.push(adminRole);
  await db.insert(schema.rolePermissions).values([
    { roleId: adminRole, menuSlug: "roles", mode: "manage" },
    { roleId: adminRole, menuSlug: "users", mode: "manage" },
  ]);
  const adminId = await makeUser(adminRole);
  cookie = `${SESSION_COOKIE}=${(await createSession("user", adminId, "cookie")).id}`;

  const [viewer] = await db
    .insert(schema.roles)
    .values({ slug: `zz-urut-${uid()}`, name: `${tag} viewer`, scope: "all" })
    .returning({ id: schema.roles.id });
  made.roles.push(viewer!.id);
  await db
    .insert(schema.rolePermissions)
    .values({ roleId: viewer!.id, menuSlug: "roles", mode: "view" });
  const viewerId = await makeUser(viewer!.id);
  viewerCookie = `${SESSION_COOKIE}=${(await createSession("user", viewerId, "cookie")).id}`;
});

afterAll(async () => {
  await Promise.all(made.users.map(invalidateUser));
  if (made.users.length)
    await db.delete(schema.users).where(inArray(schema.users.id, made.users));
  if (made.roles.length)
    await db.delete(schema.roles).where(inArray(schema.roles.id, made.roles));
});

describe("role order", () => {
  test("a new role is on top, an edit moves a role back to the top", async () => {
    const a = await makeRole("a");
    await pause();
    const b = await makeRole("b");
    expect((await order()).slice(0, 2)).toEqual([b, a]);
    await pause();
    const res = await send("PATCH", `/roles/${a}`, { name: `${tag} a2` });
    expect(res.status).toBe(200);
    expect((await order()).slice(0, 2)).toEqual([a, b]);
  });

  test("each kind of edit stamps the role", async () => {
    const id = await makeRole("edits");
    const edits: Record<string, unknown>[] = [
      { name: `${tag} edits renamed` },
      { description: "described" },
      { scope: "dept" },
      { permissions: { dashboard: "manage" } },
    ];
    for (const edit of edits) {
      const before = await stampOf(id);
      await pause();
      const res = await send("PATCH", `/roles/${id}`, edit);
      expect(res.status).toBe(200);
      expect(await stampOf(id)).toBeGreaterThan(before);
    }
  });

  test("a save that changes nothing does not stamp the role", async () => {
    const id = await makeRole("same");
    const [row] = await db
      .select()
      .from(schema.roles)
      .where(eq(schema.roles.id, id));
    const before = await stampOf(id);
    await pause();

    // What the role form always sends: all four fields, as they are stored.
    const res = await send("PATCH", `/roles/${id}`, {
      name: ` ${row!.name} `,
      description: row!.description,
      scope: row!.scope,
      permissions: { dashboard: "view" },
    });
    expect(res.status).toBe(200);
    expect(await stampOf(id)).toBe(before);

    // One real change among four otherwise unchanged fields still stamps.
    const same = {
      name: row!.name,
      description: row!.description,
      scope: row!.scope,
      permissions: { dashboard: "view" },
    };
    for (const edit of [
      { name: `${row!.name} again` },
      { description: "now described" },
      { scope: "self" },
      { permissions: { dashboard: "view", users: "view" } },
      { permissions: { dashboard: "manage" } },
      { permissions: {} },
    ]) {
      const was = await stampOf(id);
      await pause();
      expect(
        (await send("PATCH", `/roles/${id}`, { ...same, ...edit })).status
      ).toBe(200);
      expect(await stampOf(id)).toBeGreaterThan(was);
      await send("PATCH", `/roles/${id}`, same);
    }
  });

  test("accounts gaining or losing the role do not stamp it", async () => {
    const held = await makeRole("held");
    const other = await makeRole("other");
    const before = await stampOf(held);
    const otherBefore = await stampOf(other);
    await pause();

    // Gains it as the default, as an extra, then loses it again.
    const user = await makeUser(held);
    const res = await send("PATCH", `/users/${user}`, {
      roleId: other,
      roleIds: [other, held],
    });
    expect(res.status).toBe(200);
    const back = await send("PATCH", `/users/${user}`, { roleIds: [other] });
    expect(back.status).toBe(200);

    expect(await stampOf(held)).toBe(before);
    expect(await stampOf(other)).toBe(otherBefore);
  });

  test("ties on the change time fall back to creation, name, then id", async () => {
    const x = await makeRole("tie x");
    const y = await makeRole("tie y");
    const at = new Date();
    await db
      .update(schema.roles)
      .set({ updatedAt: at, createdAt: at })
      .where(inArray(schema.roles.id, [x, y]));
    // Same updated and created: name decides, x before y.
    const ids = await order();
    expect(ids.indexOf(x)).toBeLessThan(ids.indexOf(y));
  });
});

describe("GET /roles/matrix", () => {
  test("answers every role with scope and permissions, in creation order", async () => {
    const res = await send("GET", "/roles/matrix");
    expect(res.status).toBe(200);
    const matrix = (await res.json()) as {
      id: string;
      name: string;
      scope: string;
      permissions: Record<string, string>;
    }[];

    const all = await db
      .select({ id: schema.roles.id, at: schema.roles.createdAt })
      .from(schema.roles);
    expect(matrix.length).toBe(all.length);
    expect(new Set(matrix.map((r) => r.id))).toEqual(
      new Set(all.map((r) => r.id))
    );

    const created = new Map(all.map((r) => [r.id, r.at.getTime()]));
    const times = matrix.map((r) => created.get(r.id)!);
    expect(times).toEqual([...times].sort((a, b) => a - b));

    const admin = matrix.find((r) => r.id === adminRole)!;
    expect(admin.scope).toBe("all");
    expect(admin.permissions).toEqual({ roles: "manage", users: "manage" });
  });

  test("an edit does not move a role in the matrix, and a query changes nothing", async () => {
    const before = (
      (await (await send("GET", "/roles/matrix")).json()) as { id: string }[]
    ).map((r) => r.id);
    await send("PATCH", `/roles/${made.roles.at(-1)}`, { description: "x" });
    const after = (await (
      await send("GET", `/roles/matrix?q=zzzz&page=9&pageSize=1&scope=self`)
    ).json()) as { id: string }[];
    expect(after.map((r) => r.id)).toEqual(before);
  });

  test("needs the roles view grant", async () => {
    const nothing = await makeRole("nothing");
    await db
      .delete(schema.rolePermissions)
      .where(eq(schema.rolePermissions.roleId, nothing));
    const user = await makeUser(nothing);
    const bare = `${SESSION_COOKIE}=${(await createSession("user", user, "cookie")).id}`;

    expect((await send("GET", "/roles/matrix", undefined, bare)).status).toBe(
      403
    );
    expect(
      (await send("GET", "/roles/matrix", undefined, viewerCookie)).status
    ).toBe(200);
    expect(
      (await app.handle(new Request("http://localhost/roles/matrix"))).status
    ).toBe(401);
  });
});
