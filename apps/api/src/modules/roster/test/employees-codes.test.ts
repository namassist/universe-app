/**
 * Each register row carries the person's SIMPER code names, alphabetical, read
 * in one query for the whole page. Driven through the real route; needs the dev
 * Postgres and Redis:
 *   bun --env-file=.env test src/modules/roster/test/employees-codes.test.ts
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Elysia } from "elysia";
import { inArray } from "drizzle-orm";

import { createSession, SESSION_COOKIE } from "../../auth/service";
import { db, schema } from "../../../db/index";
import { redis } from "../../../libs/redis";
import { employeesRoutes } from "../employees";

const app = new Elysia().use(employeesRoutes);

const run = crypto.randomUUID().slice(0, 6).toUpperCase();
const tag = `ZZ Kode ${run}`;

const made = {
  users: [] as string[],
  roles: [] as string[],
  employees: [] as string[],
  positions: [] as string[],
  departments: [] as string[],
  companies: [] as string[],
  codes: [] as string[],
};
let cookie = "";
let placement = { companyId: "", departmentId: "", positionId: "" };
const codeIds = new Map<string, string>();

type Row = { nik: string; simperCodes: string[] };

const page = async (query: string) => {
  const res = await app.handle(
    new Request(`http://localhost/employees?${query}`, { headers: { cookie } })
  );
  expect(res.status).toBe(200);
  return (await res.json()) as { rows: Row[]; total: number };
};

async function makeEmployee(nik: string, codes: string[]) {
  const [row] = await db
    .insert(schema.employees)
    .values({ nik, name: `${tag} ${nik}`, ...placement })
    .returning({ id: schema.employees.id });
  made.employees.push(row!.id);
  if (codes.length)
    await db.insert(schema.employeeSkills).values(
      codes.map((c) => ({
        employeeId: row!.id,
        simperCodeId: codeIds.get(c)!,
      }))
    );
}

beforeAll(async () => {
  if (redis.status === "end") await redis.connect();
  const [company] = await db
    .insert(schema.companies)
    .values({ name: `${tag} Co`, code: `ZK${run}` })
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
  for (const name of ["C", "A", "B"]) {
    const [code] = await db
      .insert(schema.simperCodes)
      .values({ name: `${tag} ${name}` })
      .returning({ id: schema.simperCodes.id });
    made.codes.push(code!.id);
    codeIds.set(name, code!.id);
  }
  const [role] = await db
    .insert(schema.roles)
    .values({ slug: `zz-kode-${run}`, name: tag, scope: "all" })
    .returning({ id: schema.roles.id });
  made.roles.push(role!.id);
  await db
    .insert(schema.rolePermissions)
    .values({ roleId: role!.id, menuSlug: "employees", mode: "manage" });
  const [user] = await db
    .insert(schema.users)
    .values({
      email: `zz-kode-${run}@uji.local`,
      name: tag,
      passwordHash: "x",
      roleId: role!.id,
      mustChangePassword: false,
    })
    .returning({ id: schema.users.id });
  made.users.push(user!.id);
  const session = await createSession("user", user!.id, "cookie");
  cookie = `${SESSION_COOKIE}=${session.id}`;
});

afterAll(async () => {
  // Employees first: their skills cascade, which frees the codes.
  if (made.employees.length)
    await db
      .delete(schema.employees)
      .where(inArray(schema.employees.id, made.employees));
  if (made.codes.length)
    await db
      .delete(schema.simperCodes)
      .where(inArray(schema.simperCodes.id, made.codes));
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

describe("a register row carries the person's SIMPER codes", () => {
  test("code names come back alphabetically, whatever the insert order", async () => {
    await makeEmployee(`ZKA${run}`, ["C", "A", "B"]);
    const { rows } = await page(`q=ZKA${run}`);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.simperCodes).toEqual(
      ["A", "B", "C"].map((n) => `${tag} ${n}`)
    );
  });

  test("a person with no codes gets an empty list", async () => {
    await makeEmployee(`ZKN${run}`, []);
    const { rows } = await page(`q=ZKN${run}`);
    expect(rows[0]!.simperCodes).toEqual([]);
  });

  test("a full page of 100 each answers with its own codes", async () => {
    const names = ["A", "B", "C"];
    await Promise.all(
      Array.from({ length: 100 }, (_, i) =>
        makeEmployee(
          `ZKP${run}${String(i).padStart(3, "0")}`,
          names.slice(0, i % 4)
        )
      )
    );
    const { rows, total } = await page(`q=ZKP${run}&pageSize=100`);
    expect(total).toBe(100);
    expect(rows).toHaveLength(100);
    for (const row of rows) {
      const i = Number(row.nik.slice(-3));
      expect(row.simperCodes).toEqual(
        names.slice(0, i % 4).map((n) => `${tag} ${n}`)
      );
    }
  });
});
