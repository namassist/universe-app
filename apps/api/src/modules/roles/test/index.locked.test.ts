/**
 * The locked role (Superadmin) cannot be changed through the API: an edit or a
 * delete is refused with 422 `role_locked`, and nothing is written (#152).
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Elysia } from "elysia";
import { eq, inArray } from "drizzle-orm";

import { invalidateUser } from "@utils";
import { createSession, SESSION_COOKIE } from "../../auth/service";
import { db, schema } from "../../../db/index";
import { redis } from "../../../libs/redis";
import { errorHandler } from "../../../plugins/error-handler";
import { RolesModule } from "../index";

const app = new Elysia().use(errorHandler).use(RolesModule);

const uid = () => crypto.randomUUID().slice(0, 8);
const tag = `ZZ RoleLocked ${uid()}`;

const made = { users: [] as string[], roles: [] as string[] };

let manager: string;
let lockedId: string;
let ordinaryId: string;

async function makeRole(name: string, locked = false) {
  const [role] = await db
    .insert(schema.roles)
    .values({
      slug: `zz-rl-${uid()}`,
      name,
      description: "uji",
      scope: "all",
      locked,
    })
    .returning({ id: schema.roles.id });
  made.roles.push(role!.id);
  await db.insert(schema.rolePermissions).values([
    { roleId: role!.id, menuSlug: "roles", mode: "manage" },
    { roleId: role!.id, menuSlug: "users", mode: "manage" },
  ]);
  return role!.id;
}

async function makeManager() {
  const roleId = await makeRole(`${tag} holder`);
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

const send = (method: string, id: string, body?: unknown) =>
  app.handle(
    new Request(`http://localhost/roles/${id}`, {
      method,
      headers: {
        cookie: manager,
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
  );

const updatedAtOf = async (id: string) =>
  (
    await db
      .select({ updatedAt: schema.roles.updatedAt })
      .from(schema.roles)
      .where(eq(schema.roles.id, id))
  )[0]!.updatedAt.getTime();

beforeAll(async () => {
  if (redis.status === "end") await redis.connect();
  lockedId = await makeRole(`${tag} locked`, true);
  ordinaryId = await makeRole(`${tag} ordinary`);
  manager = await makeManager();
});

afterAll(async () => {
  await Promise.all(made.users.map(invalidateUser));
  if (made.users.length)
    await db.delete(schema.users).where(inArray(schema.users.id, made.users));
  if (made.roles.length)
    await db.delete(schema.roles).where(inArray(schema.roles.id, made.roles));
});

describe("PATCH /roles/:id on the locked role", () => {
  const edits = {
    name: { name: `${tag} renamed` },
    // The lock is answered before the name rules: role_locked, not the comma.
    "a name with a comma": { name: `${tag}, renamed` },
    description: { description: "diubah" },
    scope: { scope: "dept" },
    permissions: { permissions: { roles: "view" } },
  };

  for (const [field, edit] of Object.entries(edits))
    test(`refuses a change of ${field} with 422 role_locked, writing nothing`, async () => {
      const before = await (await send("GET", lockedId)).json();
      const stampBefore = await updatedAtOf(lockedId);

      const res = await send("PATCH", lockedId, edit);
      expect(res.status).toBe(422);
      const refusal = (await res.json()) as { code: string; message: string };
      expect(refusal.code).toBe("role_locked");
      expect(refusal.message).toBe(
        `Role "${tag} locked" terkunci dan tidak bisa diubah`
      );

      expect(await (await send("GET", lockedId)).json()).toEqual(before);
      expect(await updatedAtOf(lockedId)).toBe(stampBefore);
    });

  test("the locked role is still read by GET /roles/:id", async () => {
    const res = await send("GET", lockedId);
    expect(res.status).toBe(200);
    const { data: body } = (await res.json()) as {
      data: {
        locked: boolean;
        name: string;
        permissions: Record<string, string>;
      };
    };
    expect(body.locked).toBe(true);
    expect(body.name).toBe(`${tag} locked`);
    expect(body.permissions).toEqual({ roles: "manage", users: "manage" });
  });

  test("an ordinary role is still edited", async () => {
    const res = await send("PATCH", ordinaryId, {
      name: `${tag} ordinary renamed`,
      permissions: { roles: "view" },
    });
    expect(res.status).toBe(200);
    const { data: body } = (await (await send("GET", ordinaryId)).json()) as {
      data: { name: string; permissions: Record<string, string> };
    };
    expect(body.name).toBe(`${tag} ordinary renamed`);
    expect(body.permissions).toEqual({ roles: "view" });
  });
});

describe("DELETE /roles/:id on the locked role", () => {
  test("is refused with 422 role_locked, and the role stays", async () => {
    const res = await send("DELETE", lockedId);
    expect(res.status).toBe(422);
    const refusal = (await res.json()) as { code: string; message: string };
    expect(refusal.code).toBe("role_locked");
    expect(refusal.message).toBe(
      `Role "${tag} locked" terkunci dan tidak bisa dihapus`
    );
    expect((await send("GET", lockedId)).status).toBe(200);
  });
});
