/**
 * The roles by id over HTTP (#288): the detail and its 404, create's 201, and
 * the refusals of create, update and delete, each a 422 with its word `code`.
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Elysia } from "elysia";
import { inArray, like, sql } from "drizzle-orm";

import { invalidateUser } from "@utils";
import { createSession, SESSION_COOKIE } from "../../auth/service";
import { db, schema } from "../../../db/index";
import { redis } from "../../../libs/redis";
import { errorHandler } from "../../../plugins/error-handler";
import { RolesModule } from "../index";

const app = new Elysia().use(errorHandler).use(RolesModule);

const uid = () => crypto.randomUUID().slice(0, 8);
const tag = `ZZ RoleById ${uid()}`;

const made = { users: [] as string[], roles: [] as string[] };

let viewer = "";
let manager = "";
let neither = "";
let target = "";
let lockedId = "";

type Grant = { menu: string; mode: "view" | "manage" };

async function makeRole(
  name: string,
  {
    locked = false,
    grants = [] as Grant[],
    scope = "dept" as "all" | "dept" | "self",
  } = {}
): Promise<string> {
  const [role] = await db
    .insert(schema.roles)
    .values({ slug: `zz-rb-${uid()}`, name, scope, locked })
    .returning({ id: schema.roles.id });
  made.roles.push(role!.id);
  if (grants.length)
    await db.insert(schema.rolePermissions).values(
      grants.map((g) => ({
        roleId: role!.id,
        menuSlug: g.menu,
        mode: g.mode,
      }))
    );
  return role!.id;
}

async function makeUser(roleId: string, extra: string[] = []): Promise<string> {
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
  if (extra.length)
    await db
      .insert(schema.userRoles)
      .values(extra.map((r) => ({ userId: user!.id, roleId: r })));
  return user!.id;
}

async function cookieOf(userId: string, actingAs?: string): Promise<string> {
  const session = await createSession("user", userId, "cookie", actingAs);
  return `${SESSION_COOKIE}=${session.id}`;
}

async function sessionWith(grants: Grant[]): Promise<string> {
  const roleId = await makeRole(`${tag} holder ${uid()}`, { grants });
  return cookieOf(await makeUser(roleId));
}

const send = (
  method: string,
  path: string,
  cookie?: string,
  body?: unknown
): Promise<Response> =>
  app.handle(
    new Request(`http://localhost/roles${path}`, {
      method,
      headers: {
        ...(cookie ? { cookie } : {}),
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
  );

/** A JSON request whose body does not parse. */
const sendUnreadable = (
  method: string,
  path: string,
  cookie: string
): Promise<Response> =>
  app.handle(
    new Request(`http://localhost/roles${path}`, {
      method,
      headers: { cookie, "content-type": "application/json" },
      body: "{not json",
    })
  );

const codeOf = async (res: Response): Promise<string> =>
  ((await res.json()) as { code: string }).code;

/** The id of this run's role with that name, found through the list. */
async function idOf(name: string): Promise<string> {
  const page = (await (
    await send("GET", `/?search=${encodeURIComponent(name)}`, viewer)
  ).json()) as { data: { data: { id: string; name: string }[] } };
  const row = page.data.data.find((r) => r.name === name);
  if (!row) throw new Error(`no role named ${name}`);
  return row.id;
}

/**
 * Resolves once another connection is waiting on a lock: the request under
 * test has passed its lookups and is blocked on the row this test holds.
 */
async function blockedOnLock(): Promise<void> {
  for (let i = 0; i < 200; i++) {
    const rows = (await db.execute(
      sql`select count(*)::int as waiting from pg_stat_activity
          where wait_event_type = 'Lock' and datname = current_database()`
    )) as unknown as { waiting: number }[];
    if ((rows[0]?.waiting ?? 0) > 0) return;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error("the request never waited on the held lock");
}

beforeAll(async () => {
  if (redis.status === "end") await redis.connect();
  target = await makeRole(`${tag} target`, {
    grants: [
      { menu: "employees", mode: "manage" },
      { menu: "report", mode: "view" },
    ],
  });
  lockedId = await makeRole(`${tag} locked`, { locked: true });
  viewer = await sessionWith([{ menu: "roles", mode: "view" }]);
  manager = await sessionWith([{ menu: "roles", mode: "manage" }]);
  neither = await sessionWith([{ menu: "users", mode: "manage" }]);
});

afterAll(async () => {
  await Promise.all(made.users.map(invalidateUser));
  if (made.users.length)
    await db.delete(schema.users).where(inArray(schema.users.id, made.users));
  if (made.roles.length)
    await db.delete(schema.roles).where(inArray(schema.roles.id, made.roles));
  // The roles this run created through the API.
  await db.delete(schema.roles).where(like(schema.roles.name, `${tag}%`));
  await db.delete(schema.roles).where(like(schema.roles.slug, `zz-race-%`));
});

describe("GET /roles/:id", () => {
  test("answers the role in the envelope, with its permissions and lock", async () => {
    const res = await send("GET", `/${target}`, viewer);
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      status: number;
      success: boolean;
      data: Record<string, unknown>;
    };
    expect(body.status).toBe(200);
    expect(body.success).toBe(true);
    expect(body.data).toEqual({
      id: target,
      slug: expect.any(String),
      name: `${tag} target`,
      description: "",
      scope: "dept",
      locked: false,
      userCount: 0,
      permissions: { employees: "manage", report: "view" },
      createdAt: expect.any(String),
    });
  });

  test("a locked role is read too, and says so", async () => {
    const body = (await (await send("GET", `/${lockedId}`, viewer)).json()) as {
      data: { locked: boolean };
    };
    expect(body.data.locked).toBe(true);
  });

  test("an unknown id is 404 role_not_found", async () => {
    const res = await send("GET", `/${crypto.randomUUID()}`, viewer);
    expect(res.status).toBe(404);
    expect(await codeOf(res)).toBe("role_not_found");
  });

  test("an id that is not a uuid is refused, not read", async () => {
    expect((await send("GET", "/nope", viewer)).status).toBe(422);
  });

  test("is refused (403) without view on roles, 401 without a session", async () => {
    expect((await send("GET", `/${target}`, neither)).status).toBe(403);
    expect((await send("GET", `/${target}`)).status).toBe(401);
  });

  test("never reads a body, so an unreadable one is still 200", async () => {
    const res = await sendUnreadable("GET", `/${target}`, viewer);
    expect(res.status).toBe(200);
  });
});

describe("POST /roles/", () => {
  test("creates the role: 201 in the envelope, readable after", async () => {
    const name = `${tag} Created`;
    const res = await send("POST", "/", manager, {
      name,
      description: "dibuat",
      scope: "self",
      permissions: { dashboard: "view", roles: "manage" },
    });
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({
      status: 201,
      success: true,
      message: "Role created successfully",
      data: null,
    });

    const read = (await (
      await send("GET", `/${await idOf(name)}`, viewer)
    ).json()) as { data: Record<string, unknown> };
    expect(read.data).toMatchObject({
      name,
      description: "dibuat",
      scope: "self",
      locked: false,
      userCount: 0,
      permissions: { dashboard: "view", roles: "manage" },
    });
  });

  test("a name taken by another role is 422 role_exists", async () => {
    const name = `${tag} Twice`;
    const body = { name, scope: "all", permissions: {} };
    expect((await send("POST", "/", manager, body)).status).toBe(201);

    const again = await send("POST", "/", manager, body);
    expect(again.status).toBe(422);
    const refusal = (await again.json()) as {
      code: string;
      message: string;
      errors: { field: string }[];
    };
    expect(refusal.code).toBe("role_exists");
    expect(refusal.message).toBe(`Role "${name}" sudah ada`);
    expect(refusal.errors.map((e) => e.field)).toEqual(["name"]);
  });

  test("a duplicate the lookup cannot see is refused by the index, the same way", async () => {
    const name = `zz-race-${uid()}`;
    let pending: Promise<Response> | undefined;
    await db.transaction(async (tx) => {
      // Not yet committed, so the request's lookup misses it and its insert
      // waits on the unique index until this commits.
      await tx.insert(schema.roles).values({ slug: name, name, scope: "all" });
      pending = send("POST", "/", manager, {
        name,
        scope: "all",
        permissions: {},
      });
      await blockedOnLock();
    });
    const res = await pending!;
    expect(res.status).toBe(422);
    const refusal = (await res.json()) as { code: string; message: string };
    expect(refusal.code).toBe("role_exists");
    expect(refusal.message).toBe(`Role "${name}" sudah ada`);
  });

  test("a name with a comma is 422 role_name_comma", async () => {
    const res = await send("POST", "/", manager, {
      name: `${tag} Ops, Malam`,
      scope: "all",
      permissions: {},
    });
    expect(res.status).toBe(422);
    expect(await codeOf(res)).toBe("role_name_comma");
  });

  test("a menu that does not exist is 422 unknown_menu_slug, naming it", async () => {
    const res = await send("POST", "/", manager, {
      name: `${tag} Unknown menu`,
      scope: "all",
      permissions: { dashboard: "view", "no-such-menu": "view" },
    });
    expect(res.status).toBe(422);
    const refusal = (await res.json()) as { code: string; message: string };
    expect(refusal.code).toBe("unknown_menu_slug");
    expect(refusal.message).toBe("Menu tidak dikenal: no-such-menu");
  });

  test("a scope left out is refused, never filled in", async () => {
    const res = await send("POST", "/", manager, {
      name: `${tag} No scope`,
      permissions: {},
    });
    expect(res.status).toBe(422);
    expect(await codeOf(res)).toBe("validation_failed");
  });

  test("needs manage on roles: view is 403", async () => {
    const res = await send("POST", "/", viewer, {
      name: `${tag} Viewer`,
      scope: "all",
      permissions: {},
    });
    expect(res.status).toBe(403);
  });
});

describe("PATCH /roles/:id", () => {
  /** A role made through the API, so its slug is its name's. */
  async function created(name: string): Promise<string> {
    const res = await send("POST", "/", manager, {
      name,
      scope: "all",
      permissions: { dashboard: "view" },
    });
    expect(res.status).toBe(201);
    return idOf(name);
  }

  const read = async (id: string): Promise<Record<string, unknown>> =>
    (
      (await (await send("GET", `/${id}`, viewer)).json()) as {
        data: Record<string, unknown>;
      }
    ).data;

  test("changes only what is sent: 200 in the envelope with no data", async () => {
    const id = await created(`${tag} Partial`);
    const res = await send("PATCH", `/${id}`, manager, {
      description: "diubah",
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      status: 200,
      success: true,
      message: "Role updated successfully",
      data: null,
    });
    expect(await read(id)).toMatchObject({
      name: `${tag} Partial`,
      description: "diubah",
      scope: "all",
      permissions: { dashboard: "view" },
    });
  });

  test("a name another role holds is 422 role_exists; its own name is not", async () => {
    await created(`${tag} Taken`);
    const id = await created(`${tag} Mine`);

    for (const name of [`${tag} Taken`, `${tag} TAKEN`]) {
      const res = await send("PATCH", `/${id}`, manager, { name });
      expect(res.status).toBe(422);
      expect(await codeOf(res)).toBe("role_exists");
    }
    expect((await read(id)).name).toBe(`${tag} Mine`);

    // Saving the role under its own name, or a spelling of it, is no clash.
    for (const name of [`${tag} Mine`, `${tag} MINE`]) {
      const res = await send("PATCH", `/${id}`, manager, { name });
      expect(res.status).toBe(200);
    }
  });

  test("a rename frees the old name and takes the new one", async () => {
    const id = await created(`${tag} Before`);
    const other = await created(`${tag} Other`);
    const renamed = await send("PATCH", `/${id}`, manager, {
      name: `${tag} After`,
    });
    expect(renamed.status).toBe(200);

    const body = { scope: "all", permissions: {} };
    const taken = [
      await send("POST", "/", manager, { ...body, name: `${tag} After` }),
      await send("PATCH", `/${other}`, manager, { name: `${tag} After` }),
    ];
    for (const res of taken) {
      expect(res.status).toBe(422);
      expect(await codeOf(res)).toBe("role_exists");
    }

    const reused = { ...body, name: `${tag} Before` };
    expect((await send("POST", "/", manager, reused)).status).toBe(201);
  });

  test("a rename clash the lookup cannot see is refused by the index, the same way", async () => {
    const id = await created(`${tag} Racer`);
    const name = `zz-race-${uid()}`;
    let pending: Promise<Response> | undefined;
    await db.transaction(async (tx) => {
      // Not yet committed, so the request's lookup misses it and its update
      // waits on the unique index until this commits.
      await tx.insert(schema.roles).values({ slug: name, name, scope: "all" });
      pending = send("PATCH", `/${id}`, manager, { name });
      await blockedOnLock();
    });
    const res = await pending!;
    expect(res.status).toBe(422);
    const refusal = (await res.json()) as { code: string; message: string };
    expect(refusal.code).toBe("role_exists");
    expect(refusal.message).toBe(`Role "${name}" sudah ada`);
    expect((await read(id)).name).toBe(`${tag} Racer`);
  });

  test("a name with a comma is 422 role_name_comma", async () => {
    const res = await send("PATCH", `/${target}`, manager, {
      name: `${tag} a, b`,
    });
    expect(res.status).toBe(422);
    expect(await codeOf(res)).toBe("role_name_comma");
  });

  test("a menu that does not exist is 422 unknown_menu_slug", async () => {
    const res = await send("PATCH", `/${target}`, manager, {
      permissions: { "no-such-menu": "manage" },
    });
    expect(res.status).toBe(422);
    expect(await codeOf(res)).toBe("unknown_menu_slug");
  });

  test("narrowing the scope while a holder has no NIK is 422 scope_unsatisfiable", async () => {
    const id = await makeRole(`${tag} Wide`, { scope: "all" });
    await makeUser(id);

    const res = await send("PATCH", `/${id}`, manager, { scope: "dept" });
    expect(res.status).toBe(422);
    const refusal = (await res.json()) as {
      code: string;
      message: string;
      errors: { field: string }[];
    };
    expect(refusal.code).toBe("scope_unsatisfiable");
    expect(refusal.message).toBe(
      'Lingkup "dept" memerlukan NIK; 1 akun tidak memilikinya'
    );
    expect(refusal.errors.map((e) => e.field)).toEqual(["scope"]);
    expect((await read(id)).scope).toBe("all");
  });

  test("an unknown id is 404 role_not_found", async () => {
    const res = await send("PATCH", `/${crypto.randomUUID()}`, manager, {
      description: "x",
    });
    expect(res.status).toBe(404);
    expect(await codeOf(res)).toBe("role_not_found");
  });

  test("needs manage on roles: view is 403", async () => {
    const res = await send("PATCH", `/${target}`, viewer, { description: "x" });
    expect(res.status).toBe(403);
  });

  test("a holder's next request sees the changed permission, default or extra", async () => {
    const held = await makeRole(`${tag} Held`, {
      scope: "all",
      grants: [{ menu: "roles", mode: "view" }],
    });
    const other = await makeRole(`${tag} Other`, { scope: "all" });
    const byDefault = await cookieOf(await makeUser(held));
    const byExtra = await cookieOf(await makeUser(other, [held]), held);

    // Both read once, so their principal and the role's grants are cached.
    for (const cookie of [byDefault, byExtra])
      expect((await send("GET", `/${target}`, cookie)).status).toBe(200);

    const res = await send("PATCH", `/${held}`, manager, {
      permissions: { dashboard: "view" },
    });
    expect(res.status).toBe(200);

    for (const cookie of [byDefault, byExtra])
      expect((await send("GET", `/${target}`, cookie)).status).toBe(403);
  });
});

describe("DELETE /roles/:id", () => {
  test("deletes the role: 200 in the envelope with no data, then 404", async () => {
    const id = await makeRole(`${tag} Gone`, {
      grants: [{ menu: "dashboard", mode: "view" }],
    });
    const res = await send("DELETE", `/${id}`, manager);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      status: 200,
      success: true,
      message: "Role deleted successfully",
      data: null,
    });
    expect((await send("GET", `/${id}`, viewer)).status).toBe(404);
  });

  test("a role an account holds, as default or extra, is 422 role_in_use", async () => {
    const id = await makeRole(`${tag} In use`);
    await makeUser(id);
    await makeUser(target, [id]);

    const res = await send("DELETE", `/${id}`, manager);
    expect(res.status).toBe(422);
    const refusal = (await res.json()) as {
      code: string;
      message: string;
      errors: { field: string }[];
    };
    expect(refusal.code).toBe("role_in_use");
    expect(refusal.message).toBe(`Role "${tag} In use" masih dipakai 2 user`);
    expect(refusal.errors.map((e) => e.field)).toEqual(["id"]);
    expect((await send("GET", `/${id}`, viewer)).status).toBe(200);
  });

  test("a role given away while the delete waits is refused by the foreign key, the same way", async () => {
    const id = await makeRole(`${tag} Raced`);
    let pending: Promise<Response> | undefined;
    await db.transaction(async (tx) => {
      // Not yet committed, so the request's delete waits on this account's
      // lock on the role until this commits, and the foreign key refuses it.
      const [user] = await tx
        .insert(schema.users)
        .values({
          email: `zz-${uid()}@uji.local`,
          name: tag,
          passwordHash: "x",
          roleId: id,
          mustChangePassword: false,
        })
        .returning({ id: schema.users.id });
      made.users.push(user!.id);
      pending = send("DELETE", `/${id}`, manager);
      await blockedOnLock();
    });
    const res = await pending!;
    expect(res.status).toBe(422);
    const refusal = (await res.json()) as { code: string; message: string };
    expect(refusal.code).toBe("role_in_use");
    expect(refusal.message).toBe(`Role "${tag} Raced" masih dipakai 1 user`);
  });

  test("an unknown id is 404 role_not_found", async () => {
    const res = await send("DELETE", `/${crypto.randomUUID()}`, manager);
    expect(res.status).toBe(404);
    expect(await codeOf(res)).toBe("role_not_found");
  });

  test("needs manage on roles: view is 403", async () => {
    expect((await send("DELETE", `/${target}`, viewer)).status).toBe(403);
  });

  // The error handler takes the whole context, so Elysia reads a DELETE's body
  // although the route declares none (#293).
  test("an unreadable JSON body is 400 invalid_body, and the role stays", async () => {
    const res = await sendUnreadable("DELETE", `/${target}`, manager);
    expect(res.status).toBe(400);
    expect(await codeOf(res)).toBe("invalid_body");
    expect((await send("GET", `/${target}`, viewer)).status).toBe(200);
  });
});
