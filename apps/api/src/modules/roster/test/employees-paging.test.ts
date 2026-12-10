/**
 * The register is paged by the server, one slim page per request. Driven
 * through the real routes; needs the dev Postgres and Redis:
 *   bun --env-file=.env test src/modules/roster/test/employees-paging.test.ts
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
const tag = `ZZ Uji Halaman ${uid()}`;

const made = {
  users: [] as string[],
  roles: [] as string[],
  employees: [] as string[],
  positions: [] as string[],
  companies: [] as string[],
  departments: [] as string[],
};

let deptA = "";
let deptB = "";
let admin = ""; // scope all
let deptAdmin = ""; // scope dept, department A
let viewer = ""; // scope all, no employees menu

type Page = {
  rows: Record<string, unknown>[];
  total: number;
  page: number;
  pageSize: number;
};

const get = (path: string, cookie = admin) =>
  app.handle(new Request(`http://localhost${path}`, { headers: { cookie } }));

const list = async (query: string, cookie = admin): Promise<Page> => {
  const res = await get(`/employees?${query}`, cookie);
  expect(res.status).toBe(200);
  return (await res.json()) as Page;
};

const mine = (extra = "") => `q=${encodeURIComponent(tag)}${extra}`;
const label = (i: number) => `${tag} ${String(i).padStart(2, "0")}`;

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

async function makeRole(scope: "all" | "dept", menu: string) {
  const [role] = await db
    .insert(schema.roles)
    .values({ slug: `zz-halaman-${uid()}`, name: tag, scope })
    .returning({ id: schema.roles.id });
  made.roles.push(role!.id);
  await db
    .insert(schema.rolePermissions)
    .values({ roleId: role!.id, menuSlug: menu, mode: "manage" });
  return role!.id;
}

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
  deptA = depts[0]!.id;
  deptB = depts[1]!.id;
  made.departments.push(deptA, deptB);

  const positions = await db
    .insert(schema.positions)
    .values([
      { name: `${tag} Pos A`, departmentId: deptA },
      { name: `${tag} Pos B`, departmentId: deptB },
    ])
    .returning({ id: schema.positions.id });
  made.positions.push(positions[0]!.id, positions[1]!.id);

  // 7 in A (the sixth inactive), 3 in B. Distinct stamps make the order total.
  const people = Array.from({ length: 10 }, (_, i) => ({
    i,
    d: i < 7 ? deptA : deptB,
    p: positions[i < 7 ? 0 : 1]!.id,
  }));
  const rows = await db
    .insert(schema.employees)
    .values(
      people.map(({ i, d, p }) => ({
        nik: `ZZH${uid()}${i}`,
        name: label(i),
        companyId,
        departmentId: d,
        positionId: p,
        status: i === 6 ? ("nonaktif" as const) : ("aktif" as const),
        medical: "rahasia",
        phone: "0812",
        emergency: "ibu",
        room: "9",
        block: "Z",
        createdAt: new Date(Date.now() - i * 60_000),
        updatedAt: new Date(Date.now() - i * 60_000),
      }))
    )
    .returning({ id: schema.employees.id, nik: schema.employees.nik });
  made.employees.push(...rows.map((r) => r.id));

  admin = await makeUser(await makeRole("all", "employees"), null);
  // Holds the account of someone in department A.
  deptAdmin = await makeUser(await makeRole("dept", "employees"), rows[0]!.nik);
  viewer = await makeUser(await makeRole("all", "roster"), null);
});

afterAll(async () => {
  if (made.users.length)
    await db.delete(schema.users).where(inArray(schema.users.id, made.users));
  if (made.roles.length)
    await db.delete(schema.roles).where(inArray(schema.roles.id, made.roles));
  if (made.employees.length)
    await db
      .delete(schema.employees)
      .where(inArray(schema.employees.id, made.employees));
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

describe("the page envelope", () => {
  test("no parameters gives page 1 of 10 with the true total", async () => {
    const res = await list("");
    expect(res.page).toBe(1);
    expect(res.pageSize).toBe(10);
    expect(res.rows.length).toBeLessThanOrEqual(10);
    expect(res.total).toBeGreaterThanOrEqual(10);
  });

  test("a requested page size is honoured", async () => {
    const res = await list(mine("&pageSize=4"));
    expect(res).toMatchObject({ page: 1, pageSize: 4, total: 10 });
    expect(res.rows).toHaveLength(4);
  });

  test("a page size of 0 or 101, or a page of 0, is refused", async () => {
    expect((await get("/employees?pageSize=0")).status).toBe(422);
    expect((await get("/employees?pageSize=101")).status).toBe(422);
    expect((await get("/employees?page=0")).status).toBe(422);
  });

  test("a page past the end is empty and keeps the true total", async () => {
    const res = await list(mine("&pageSize=4&page=9"));
    expect(res.rows).toEqual([]);
    expect(res).toMatchObject({ page: 9, pageSize: 4, total: 10 });
  });
});

describe("pages follow the register's order without overlap", () => {
  test("every row appears once across consecutive pages", async () => {
    const seen: string[] = [];
    for (let page = 1; page <= 4; page++) {
      const res = await list(mine(`&pageSize=3&page=${page}`));
      seen.push(...res.rows.map((r) => r.name as string));
    }
    // Freshest first, the inactive one (06) at the bottom.
    const expected = [0, 1, 2, 3, 4, 5, 7, 8, 9, 6].map(label);
    expect(seen).toEqual(expected);
  });
});

describe("the total follows the filters and the scope", () => {
  test("search, department and status each narrow it", async () => {
    expect((await list(mine(`&department=in.${deptB}`))).total).toBe(3);
    expect((await list(mine("&status=in.nonaktif"))).total).toBe(1);
    expect((await list(`q=${encodeURIComponent(`${tag} Pos B`)}`)).total).toBe(
      3
    );
    expect(
      (await list(mine(`&department=in.${deptA}&status=in.aktif`))).total
    ).toBe(6);
  });

  test("a department-scoped admin counts only their department", async () => {
    const res = await list(mine("&pageSize=100"), deptAdmin);
    expect(res.total).toBe(7);
    expect(res.rows).toHaveLength(7);
    const other = await list(mine(`&department=in.${deptB}`), deptAdmin);
    expect(other).toMatchObject({ total: 0, rows: [] });
  });

  test("a caller without the employees menu is refused", async () => {
    expect((await get("/employees", viewer)).status).toBe(403);
  });
});

describe("the list row is slim", () => {
  test("it carries the table's columns and nothing personal", async () => {
    const [row] = (await list(mine("&pageSize=1"))).rows;
    expect(Object.keys(row!).sort()).toEqual(
      [
        "departmentName",
        "id",
        "inductionHold",
        "name",
        "nik",
        "photoFileName",
        "positionName",
        "simperCodes",
        "simperExp",
        "simperNo",
        "simperTypeName",
        "status",
      ].sort()
    );
  });

  test("the detail read keeps the full shape", async () => {
    const [row] = (await list(mine("&pageSize=1"))).rows;
    const res = await get(`/employees/${row!.nik}`);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      medical: "rahasia",
      phone: "0812",
      emergency: "ibu",
      skills: [],
    });
  });
});
