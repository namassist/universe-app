/**
 * `GET /employees/nik-availability` (ADR-0014): a NIK is unique across every
 * department, so the check deliberately ignores the caller's scope and
 * answers only a boolean. Needs the dev Postgres and Redis:
 *   bun --env-file=.env test src/modules/roster/test/employees-nik-availability.test.ts
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Elysia } from "elysia";
import { inArray } from "drizzle-orm";

import { createSession, SESSION_COOKIE } from "../../auth/service";
import { db, schema } from "../../../db/index";
import { redis } from "../../../libs/redis";
import { employeesRoutes } from "../employees";

const app = new Elysia().use(employeesRoutes);

const uid = () => crypto.randomUUID().slice(0, 8);
const tag = `ZZ Uji NIK ${uid()}`;

const made = {
  users: [] as string[],
  roles: [] as string[],
  employees: [] as string[],
  positions: [] as string[],
  companies: [] as string[],
  departments: [] as string[],
};

let bobNik = "";
let clerkNik = "";
let deptAdmin: string;
let viewer: string;

async function makeRole(
  scope: "all" | "dept",
  grants: [string, "view" | "manage"][]
) {
  const [role] = await db
    .insert(schema.roles)
    .values({ slug: `zz-nik-${uid()}`, name: tag, scope })
    .returning({ id: schema.roles.id });
  made.roles.push(role!.id);
  await db
    .insert(schema.rolePermissions)
    .values(
      grants.map(([menuSlug, mode]) => ({ roleId: role!.id, menuSlug, mode }))
    );
  return role!.id;
}

async function makeUser(roleId: string, nik: string | null) {
  const [user] = await db
    .insert(schema.users)
    .values({
      nik,
      email: nik ? null : `zz-${uid()}@uji.local`,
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

const ask = (nik: string, cookie?: string) =>
  app.handle(
    new Request(
      `http://localhost/employees/nik-availability?nik=${encodeURIComponent(nik)}`,
      { headers: cookie ? { cookie } : {} }
    )
  );

beforeAll(async () => {
  if (redis.status === "end") await redis.connect();

  const [company] = await db
    .insert(schema.companies)
    .values({ name: tag, code: `ZZ${uid()}` })
    .returning({ id: schema.companies.id });
  const companyId = company!.id;
  made.companies.push(companyId);

  const depts = await db
    .insert(schema.departments)
    .values([
      { name: `${tag} A`, companyId },
      { name: `${tag} B`, companyId },
    ])
    .returning({ id: schema.departments.id });
  const [a, b] = depts;
  made.departments.push(a!.id, b!.id);

  const positions = await db
    .insert(schema.positions)
    .values([
      { name: tag, departmentId: a!.id },
      { name: tag, departmentId: b!.id },
    ])
    .returning({ id: schema.positions.id });
  made.positions.push(...positions.map((p) => p.id));

  bobNik = `ZZBob${uid()}`;
  clerkNik = `ZZClerk${uid()}`;
  const rows = await db
    .insert(schema.employees)
    .values([
      {
        nik: bobNik,
        name: `${tag} Bob`,
        companyId,
        positionId: positions[1]!.id,
        departmentId: b!.id,
      },
      {
        nik: clerkNik,
        name: `${tag} Clerk`,
        companyId,
        positionId: positions[0]!.id,
        departmentId: a!.id,
      },
    ])
    .returning({ id: schema.employees.id });
  made.employees.push(...rows.map((r) => r.id));

  deptAdmin = await makeUser(
    await makeRole("dept", [["employees", "manage"]]),
    clerkNik
  );
  viewer = await makeUser(await makeRole("all", [["employees", "view"]]), null);
});

afterAll(async () => {
  if (made.employees.length)
    await db
      .delete(schema.employees)
      .where(inArray(schema.employees.id, made.employees));
  if (made.users.length)
    await db.delete(schema.users).where(inArray(schema.users.id, made.users));
  if (made.roles.length)
    await db.delete(schema.roles).where(inArray(schema.roles.id, made.roles));
  if (made.positions.length)
    await db
      .delete(schema.positions)
      .where(inArray(schema.positions.id, made.positions));
  if (made.departments.length)
    await db
      .delete(schema.departments)
      .where(inArray(schema.departments.id, made.departments));
  if (made.companies.length)
    await db
      .delete(schema.companies)
      .where(inArray(schema.companies.id, made.companies));
});

describe("GET /employees/nik-availability", () => {
  test("a registered NIK is taken, an unused one is not", async () => {
    const taken = await ask(clerkNik, deptAdmin);
    expect(taken.status).toBe(200);
    expect(await taken.json()).toEqual({ taken: true });

    const free = await ask(`ZZFree${uid()}`, deptAdmin);
    expect(free.status).toBe(200);
    expect(await free.json()).toEqual({ taken: false });
  });

  test("a department-scoped admin sees a NIK held in another department", async () => {
    const response = await ask(bobNik, deptAdmin);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ taken: true });
  });

  test("a view-only session is refused, no session is unauthorised", async () => {
    expect((await ask(clerkNik, viewer)).status).toBe(403);
    expect((await ask(clerkNik)).status).toBe(401);
  });

  test("surrounding whitespace is ignored", async () => {
    const response = await ask(`  ${bobNik}\t `, deptAdmin);
    expect(await response.json()).toEqual({ taken: true });
  });

  test("the body carries only `taken`", async () => {
    const body = (await (await ask(bobNik, deptAdmin)).json()) as object;
    expect(Object.keys(body)).toEqual(["taken"]);
  });

  test("a blank NIK is not a valid question", async () => {
    expect((await ask("   ", deptAdmin)).status).toBe(422);
  });

  test("is not read as a NIK by /:nik", async () => {
    const response = await ask(bobNik, deptAdmin);
    expect(response.headers.get("content-type")).toContain("json");
    expect(await response.json()).not.toHaveProperty("name");
  });
});
