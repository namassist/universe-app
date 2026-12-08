/**
 * The employee list search matches `%`, `_` and `\` literally, and still
 * reaches NIK, name, email and the joined company, position and department.
 *
 *   bun --env-file=.env test src/modules/roster/test/employees-search.test.ts
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Elysia } from "elysia";
import { inArray } from "drizzle-orm";

import { createSession, SESSION_COOKIE } from "../../auth/service";
import { db, schema } from "../../../db/index";
import { redis } from "../../../libs/redis";
import { employeesRoutes } from "../employees";

const app = new Elysia().use(employeesRoutes);

const uid = () => crypto.randomUUID().slice(0, 6).toUpperCase();
const run = uid();
const tag = `ZZ Cari ${run}`;

const made = {
  users: [] as string[],
  roles: [] as string[],
  employees: [] as string[],
  positions: [] as string[],
  departments: [] as string[],
  companies: [] as string[],
};
let cookie = "";
let placement = { companyId: "", departmentId: "", positionId: "" };

type Row = { nik: string; name: string };

/** One full page of hits: the fixtures are the freshest rows, so they lead. */
const search = async (q: string): Promise<Row[]> => {
  const res = await app.handle(
    new Request(
      `http://localhost/employees?q=${encodeURIComponent(q)}&pageSize=100`,
      { headers: { cookie } }
    )
  );
  expect(res.status).toBe(200);
  return ((await res.json()) as { rows: Row[] }).rows;
};

const niks = async (q: string) => (await search(q)).map((e) => e.nik).sort();

async function makeEmployee(nik: string, name: string, email?: string) {
  const [row] = await db
    .insert(schema.employees)
    .values({ nik, name, email, ...placement })
    .returning({ id: schema.employees.id });
  made.employees.push(row!.id);
}

beforeAll(async () => {
  if (redis.status === "end") await redis.connect();
  const [company] = await db
    .insert(schema.companies)
    .values({ name: `${tag} Co`, code: `ZZ${run}` })
    .returning({ id: schema.companies.id });
  made.companies.push(company!.id);
  const [department] = await db
    .insert(schema.departments)
    .values({ name: `${tag} Dept`, companyId: company!.id })
    .returning({ id: schema.departments.id });
  made.departments.push(department!.id);
  const [position] = await db
    .insert(schema.positions)
    .values({ name: `${tag} Pos`, departmentId: department!.id })
    .returning({ id: schema.positions.id });
  made.positions.push(position!.id);
  placement = {
    companyId: company!.id,
    departmentId: department!.id,
    positionId: position!.id,
  };

  const [role] = await db
    .insert(schema.roles)
    .values({ slug: `zz-cari-${run}`, name: tag, scope: "all" })
    .returning({ id: schema.roles.id });
  made.roles.push(role!.id);
  await db
    .insert(schema.rolePermissions)
    .values({ roleId: role!.id, menuSlug: "employees", mode: "manage" });
  const [user] = await db
    .insert(schema.users)
    .values({
      email: `zz-${run}@uji.local`,
      name: tag,
      passwordHash: "x",
      roleId: role!.id,
      mustChangePassword: false,
    })
    .returning({ id: schema.users.id });
  made.users.push(user!.id);
  const session = await createSession("user", user!.id, "cookie");
  cookie = `${SESSION_COOKIE}=${session.id}`;

  await makeEmployee(`ZZC${run}1`, `Cari${run} under_score`);
  await makeEmployee(`ZZC${run}2`, `Cari${run} underXscore`);
  await makeEmployee(`ZZC${run}3`, `Cari${run} 50% off`);
  await makeEmployee(`ZZC${run}4`, `Cari${run} 50 off`);
  await makeEmployee(`ZZC${run}5`, `Cari${run} back\\slash`);
  await makeEmployee(`ZZC${run}6`, `Cari${run} backXslash`);
  await makeEmployee(
    `ZZC${run}7`,
    `Cari${run} Mail`,
    `kotak.${run.toLowerCase()}@ungguldinamika.co.id`
  );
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

describe("the list search is literal", () => {
  test("an underscore matches only an underscore", async () => {
    expect(await niks(`${run} under_score`)).toEqual([`ZZC${run}1`]);
    const bare = await search("_");
    expect(bare.length).toBeGreaterThan(0);
    // Everyone returned has an underscore in a searched field; the fixtures
    // without one are not among them.
    const bareNiks = bare.map((e) => e.nik);
    expect(bareNiks).toContain(`ZZC${run}1`);
    expect(bareNiks).not.toContain(`ZZC${run}2`);
  });

  test("a percent sign matches only a percent sign", async () => {
    expect(await niks(`${run} 50%`)).toEqual([`ZZC${run}3`]);
    const bareNiks = (await search("%")).map((e) => e.nik);
    expect(bareNiks).toContain(`ZZC${run}3`);
    expect(bareNiks).not.toContain(`ZZC${run}4`);
  });

  test("a backslash matches only a backslash", async () => {
    expect(await niks(`${run} back\\slash`)).toEqual([`ZZC${run}5`]);
  });
});

describe("the list search still reaches its fields", () => {
  test("NIK, name, email, company, position and department", async () => {
    expect(await niks(`ZZC${run}4`)).toEqual([`ZZC${run}4`]);
    expect(await niks(`cari${run} mail`)).toEqual([`ZZC${run}7`]);
    expect(await niks(`kotak.${run.toLowerCase()}`)).toEqual([`ZZC${run}7`]);
    const all = Array.from({ length: 7 }, (_, i) => `ZZC${run}${i + 1}`);
    expect(await niks(`${tag} Co`)).toEqual(all);
    expect(await niks(`${tag} Pos`)).toEqual(all);
    expect(await niks(`${tag} Dept`)).toEqual(all);
  });
});
