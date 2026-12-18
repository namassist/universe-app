/**
 * The account list reads the account an admin changed most recently first and
 * the switched-off ones last. What is pinned is the timestamp behind it: which
 * writes move it (an admin's create, edit, switch, reset and import row) and
 * which never do (the person's own password change, login and role switch, an
 * edit of a role the account holds, an import row that changes nothing).
 *
 * Needs the dev Postgres and Redis:
 *   bun --env-file=.env test src/modules/auth/test/users.order.test.ts
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Elysia } from "elysia";
import { eq, inArray } from "drizzle-orm";
import ExcelJS from "exceljs";

import { hashPassword, invalidateUser } from "@utils";
import { createSession, SESSION_COOKIE } from "../session";
import { db, schema } from "../../../db/index";
import { redis } from "../../../libs/redis";
import { authRoutes } from "../index";
import { usersRoutes } from "../users";
import { XLSX_TYPE } from "../../../libs/mime";
import { errorHandler } from "../../../plugins/error-handler";
import { RolesModule } from "../../roles/index";

const app = new Elysia()
  .use(errorHandler)
  .use(usersRoutes)
  .use(RolesModule)
  .use(authRoutes);

const uid = () => crypto.randomUUID().slice(0, 8);
const tag = `ZZ Urut Akun ${uid()}`;
const PASSWORD = "password-sendiri-123";
const LONG_AGO = new Date("2020-01-01T00:00:00Z");
const nikOf = () =>
  `9908${uid().replace(/\D/g, "").padEnd(5, "0").slice(0, 5)}`;

const made = {
  roles: [] as string[],
  users: [] as string[],
  employees: [] as string[],
  niks: [] as string[],
};
const org = { company: "", department: "", position: "" };
let adminRole = "";
let roleA = "";
let roleB = "";
let cookie = "";

const send = (method: string, path: string, body?: unknown) =>
  app.handle(
    new Request(`http://localhost${path}`, {
      method,
      headers: {
        cookie,
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
  );

type UserBody = { id: string; updatedAt: string };

const mail = () => `zz-urut-${uid()}@uji.local`;

/** An account written straight to the table, its clocks set by the caller. */
async function account(
  over: Partial<typeof schema.users.$inferInsert> = {},
  passwordHash = "untouched"
) {
  const [row] = await db
    .insert(schema.users)
    .values({
      email: mail(),
      name: `${tag} akun`,
      passwordHash,
      mustChangePassword: false,
      roleId: roleA,
      createdAt: LONG_AGO,
      updatedAt: LONG_AGO,
      ...over,
    })
    .returning({ id: schema.users.id });
  made.users.push(row!.id);
  return row!.id;
}

async function employee(nik: string) {
  const [row] = await db
    .insert(schema.employees)
    .values({
      nik,
      name: `${tag} ${nik}`,
      companyId: org.company,
      departmentId: org.department,
      positionId: org.position,
      status: "aktif",
    })
    .returning({ id: schema.employees.id });
  made.employees.push(row!.id);
  made.niks.push(nik);
  return nik;
}

const stampOf = async (id: string) => {
  const res = await send("GET", `/users/${id}`);
  expect(res.status).toBe(200);
  return new Date(((await res.json()) as UserBody).updatedAt).getTime();
};

/** Backs the account's stamp up to a fixed old time, and returns that time. */
async function backdate(id: string) {
  await db
    .update(schema.users)
    .set({ updatedAt: LONG_AGO })
    .where(eq(schema.users.id, id));
  return LONG_AGO.getTime();
}

const isRecent = (ms: number) => Date.now() - ms < 60_000;

/** The ids of this test's accounts, in the order the list returns them. */
async function order() {
  const res = await send(
    "GET",
    `/users?q=${encodeURIComponent(tag)}&pageSize=100`
  );
  const { rows } = (await res.json()) as { rows: { id: string }[] };
  return rows.map((r) => r.id).filter((id) => made.users.includes(id));
}

beforeAll(async () => {
  if (redis.status === "end") await redis.connect();
  const [company] = await db
    .insert(schema.companies)
    .values({ name: `${tag} PT`, code: `ZU${uid().slice(0, 4)}` })
    .returning({ id: schema.companies.id });
  org.company = company!.id;
  const [department] = await db
    .insert(schema.departments)
    .values({ name: `${tag} Dept`, companyId: org.company })
    .returning({ id: schema.departments.id });
  org.department = department!.id;
  const [position] = await db
    .insert(schema.positions)
    .values({ name: `${tag} Pos`, departmentId: org.department })
    .returning({ id: schema.positions.id });
  org.position = position!.id;

  for (const [key, name] of [
    ["admin", "Admin"],
    ["a", "A"],
    ["b", "B"],
  ] as const) {
    const [row] = await db
      .insert(schema.roles)
      .values({
        slug: `zz-urut-${uid()}`,
        name: `${tag} ${name}`,
        scope: "all",
      })
      .returning({ id: schema.roles.id });
    made.roles.push(row!.id);
    if (key === "admin") adminRole = row!.id;
    if (key === "a") roleA = row!.id;
    if (key === "b") roleB = row!.id;
  }
  await db.insert(schema.rolePermissions).values([
    { roleId: adminRole, menuSlug: "users", mode: "manage" },
    { roleId: adminRole, menuSlug: "roles", mode: "manage" },
    { roleId: roleA, menuSlug: "dashboard", mode: "view" },
    { roleId: roleB, menuSlug: "dashboard", mode: "view" },
  ]);

  const admin = await account({ roleId: adminRole, updatedAt: undefined });
  cookie = `${SESSION_COOKIE}=${(await createSession("user", admin, "cookie")).id}`;
});

afterAll(async () => {
  await Promise.all(made.users.map(invalidateUser));
  if (made.users.length)
    await db.delete(schema.users).where(inArray(schema.users.id, made.users));
  if (made.niks.length)
    await db.delete(schema.users).where(inArray(schema.users.nik, made.niks));
  if (made.employees.length)
    await db
      .delete(schema.employees)
      .where(inArray(schema.employees.id, made.employees));
  await db
    .delete(schema.positions)
    .where(eq(schema.positions.id, org.position));
  await db
    .delete(schema.departments)
    .where(eq(schema.departments.id, org.department));
  await db.delete(schema.companies).where(eq(schema.companies.id, org.company));
  if (made.roles.length)
    await db.delete(schema.roles).where(inArray(schema.roles.id, made.roles));
});

describe("what stamps an account", () => {
  test("creating one", async () => {
    const res = await send("POST", "/users", {
      email: mail(),
      name: `${tag} baru`,
      roleId: roleA,
    });
    expect(res.status).toBe(201);
    const body = (await res.json()) as UserBody;
    made.users.push(body.id);
    expect(isRecent(new Date(body.updatedAt).getTime())).toBe(true);
    expect(isRecent(await stampOf(body.id))).toBe(true);
  });

  const edits: [string, () => Record<string, unknown>][] = [
    ["the name", () => ({ name: `${tag} ganti nama` })],
    ["the email", () => ({ email: mail() })],
    ["the role set", () => ({ roleIds: [roleA, roleB] })],
    ["the default role", () => ({ roleId: roleB })],
    ["switching it off", () => ({ active: false })],
  ];
  for (const [what, body] of edits) {
    test(`an admin's edit of ${what}`, async () => {
      const id = await account();
      const before = await backdate(id);
      const res = await send("PATCH", `/users/${id}`, body());
      expect(res.status).toBe(200);
      expect(await stampOf(id)).toBeGreaterThan(before);
      expect(isRecent(await stampOf(id))).toBe(true);
    });
  }

  test("an admin's edit of the NIK", async () => {
    const nik = await employee(nikOf());
    const id = await account();
    const before = await backdate(id);
    const res = await send("PATCH", `/users/${id}`, { nik });
    expect(res.status).toBe(200);
    expect(await stampOf(id)).toBeGreaterThan(before);
  });

  test("switching it back on", async () => {
    const id = await account({ active: false });
    const before = await backdate(id);
    expect((await send("PATCH", `/users/${id}`, { active: true })).status).toBe(
      200
    );
    expect(await stampOf(id)).toBeGreaterThan(before);
  });

  test("an admin's password reset", async () => {
    const id = await account();
    const before = await backdate(id);
    const res = await send("POST", `/users/${id}/reset-password`);
    expect(res.status).toBe(200);
    expect(await stampOf(id)).toBeGreaterThan(before);
  });
});

describe("what never stamps an account", () => {
  test("an edit that sets the stored values", async () => {
    const id = await account({ name: `${tag} sama` });
    const before = await backdate(id);
    const current = (await (await send("GET", `/users/${id}`)).json()) as {
      name: string;
      email: string;
      roleId: string;
    };
    const res = await send("PATCH", `/users/${id}`, {
      name: current.name,
      email: current.email,
      roleId: current.roleId,
      roleIds: [current.roleId],
      active: true,
    });
    expect(res.status).toBe(200);
    expect(await stampOf(id)).toBe(before);
  });

  describe("the person's own doing", () => {
    const email = mail();
    let id = "";
    let sessionId = "";

    const login = () =>
      app.handle(
        new Request("http://localhost/auth/login", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-forwarded-for": "192.168.10.10",
          },
          body: JSON.stringify({
            identifier: email,
            password: PASSWORD,
            transport: "bearer",
          }),
        })
      );
    const asThem = (method: string, path: string, body?: unknown) =>
      app.handle(
        new Request(`http://localhost${path}`, {
          method,
          headers: {
            authorization: `Bearer ${sessionId}`,
            "content-type": "application/json",
          },
          body: body === undefined ? undefined : JSON.stringify(body),
        })
      );
    const previousProxy = process.env.TRUST_PROXY;

    beforeAll(async () => {
      process.env.TRUST_PROXY = "true";
      id = await account({ email }, await hashPassword(PASSWORD));
      await db.insert(schema.userRoles).values({ userId: id, roleId: roleB });
    });
    afterAll(() => {
      if (previousProxy === undefined) delete process.env.TRUST_PROXY;
      else process.env.TRUST_PROXY = previousProxy;
    });

    test("logging in", async () => {
      const before = await backdate(id);
      const res = await login();
      expect(res.status).toBe(200);
      sessionId = ((await res.json()) as { sessionId: string }).sessionId;
      expect(await stampOf(id)).toBe(before);
    });

    test("switching the active role", async () => {
      const before = await backdate(id);
      const res = await asThem("POST", "/auth/switch-role", { roleId: roleB });
      expect(res.status).toBe(200);
      expect(await stampOf(id)).toBe(before);
    });

    test("changing their own password", async () => {
      const before = await backdate(id);
      const res = await asThem("POST", "/auth/change-password", {
        currentPassword: PASSWORD,
        newPassword: "password-baru-456-xyz",
      });
      expect(res.status).toBe(200);
      expect(await stampOf(id)).toBe(before);
    });
  });

  test("an edit of a role the account holds", async () => {
    const role = (
      await db
        .insert(schema.roles)
        .values({ slug: `zz-urut-${uid()}`, name: `${tag} held`, scope: "all" })
        .returning({ id: schema.roles.id })
    )[0]!.id;
    made.roles.push(role);
    const asDefault = await account({ roleId: role });
    const asExtra = await account();
    await db.insert(schema.userRoles).values({ userId: asExtra, roleId: role });
    const before = [await backdate(asDefault), await backdate(asExtra)];

    const res = await send("PATCH", `/roles/${role}`, {
      name: `${tag} held renamed`,
      permissions: { dashboard: "view" },
    });
    expect(res.status).toBe(200);
    expect([await stampOf(asDefault), await stampOf(asExtra)]).toEqual(before);
  });
});

describe("the import", () => {
  async function commit(rows: (string | null)[][]) {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("Akun");
    ws.addRow(["nik", "nama", "email", "role"]);
    for (const row of rows) ws.addRow(row);
    const form = new FormData();
    form.append(
      "file",
      new File([await wb.xlsx.writeBuffer()], "akun.xlsx", {
        type: XLSX_TYPE,
      })
    );
    return app.handle(
      new Request("http://localhost/users/import/commit", {
        method: "POST",
        headers: { cookie },
        body: form,
      })
    );
  }
  const idByNik = async (nik: string) =>
    (
      await db
        .select({ id: schema.users.id })
        .from(schema.users)
        .where(eq(schema.users.nik, nik))
    )[0]!.id;
  const roleName = `${tag} A`;

  test("a row that creates an account, a row that changes one, a row that changes nothing", async () => {
    const created = await employee(nikOf());
    const changed = await employee(nikOf());
    const same = await employee(nikOf());
    const changedId = await account({ nik: changed, email: null });
    const sameId = await account({
      nik: same,
      email: null,
      name: `${tag} sama`,
    });
    const beforeChanged = await backdate(changedId);
    const beforeSame = await backdate(sameId);

    const res = await commit([
      [created, `${tag} dibuat`, "", roleName],
      [changed, `${tag} diganti`, "", roleName],
      [same, `${tag} sama`, "", roleName],
    ]);
    expect(res.status).toBe(200);

    expect(isRecent(await stampOf(await idByNik(created)))).toBe(true);
    expect(await stampOf(changedId)).toBeGreaterThan(beforeChanged);
    expect(await stampOf(sameId)).toBe(beforeSame);
  });
});

describe("the list order", () => {
  const t = (day: number) => new Date(Date.UTC(2021, 0, day));

  test("inactive last, then updated, created, name, id", async () => {
    // Every account here is made fresh, so only these decide the order.
    const stale = await account({ updatedAt: t(1), createdAt: t(1) });
    const fresh = await account({ updatedAt: t(9), createdAt: t(1) });
    const freshOlder = await account({ updatedAt: t(9), createdAt: t(0) });
    const sameBoth = [
      await account({ updatedAt: t(5), createdAt: t(5), name: `${tag} b` }),
      await account({ updatedAt: t(5), createdAt: t(5), name: `${tag} a` }),
    ];
    const off = await account({
      updatedAt: t(30),
      createdAt: t(30),
      active: false,
    });
    const offOlder = await account({
      updatedAt: t(2),
      createdAt: t(2),
      active: false,
    });

    const got = await order();
    const mine = [
      fresh,
      freshOlder,
      sameBoth[1]!,
      sameBoth[0]!,
      stale,
      off,
      offOlder,
    ];
    expect(got.filter((id) => mine.includes(id))).toEqual(mine);
  });

  test("an admin's change moves an account to the top of the active ones", async () => {
    const [first, second] = (await order()).filter((id) => id !== "");
    const id = await account({ updatedAt: t(1), createdAt: t(1) });
    expect((await order()).indexOf(id)).toBeGreaterThan(
      (await order()).indexOf(first!)
    );
    expect(second).toBeDefined();
    const res = await send("PATCH", `/users/${id}`, { name: `${tag} naik` });
    expect(res.status).toBe(200);
    expect((await order())[0]).toBe(id);
  });
});
