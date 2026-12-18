/**
 * The RBAC matrix over HTTP (#289): its own list of every role, in creation
 * order, in the envelope, whatever the role list is searched, filtered or
 * paged to. The list's own order is tested in `index.order.test.ts`.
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
const tag = `ZZ Matriks Role ${uid()}`;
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

async function makeRole(name: string) {
  const res = await send("POST", "/roles", {
    name: `${tag} ${name}`,
    scope: "all",
    permissions: { dashboard: "view" },
  });
  expect(res.status).toBe(201);
  // Create answers no data: the new role is found through the list.
  const page = (await (
    await send("GET", `/roles/?search=${encodeURIComponent(`${tag} ${name}`)}`)
  ).json()) as { data: { data: { id: string; name: string }[] } };
  const row = page.data.data.find((r) => r.name === `${tag} ${name}`);
  made.roles.push(row!.id);
  return row!.id;
}

async function makeUser(roleId: string) {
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
  return row!.id;
}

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

type Column = {
  id: string;
  name: string;
  scope: string;
  permissions: Record<string, string>;
};
type Matrix = {
  status: number;
  success: boolean;
  message: string;
  data: Column[];
};

const matrixOf = async (path = "/roles/matrix"): Promise<Column[]> =>
  ((await (await send("GET", path)).json()) as Matrix).data;

describe("GET /roles/matrix", () => {
  test("answers every role with scope and permissions, in creation order, in the envelope", async () => {
    const res = await send("GET", "/roles/matrix");
    expect(res.status).toBe(200);
    const body = (await res.json()) as Matrix;
    expect(body.status).toBe(200);
    expect(body.success).toBe(true);
    expect(typeof body.message).toBe("string");
    const matrix = body.data;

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
    const before = (await matrixOf()).map((r) => r.id);
    const edit = await send("PATCH", `/roles/${made.roles.at(-1)}`, {
      description: "x",
    });
    expect(edit.status).toBe(200);
    const after = await matrixOf(
      "/roles/matrix?search=zzzz&page=9&perPage=5&filter[scope]=in.self"
    );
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
