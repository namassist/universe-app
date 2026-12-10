/**
 * The employee list's `simperCode` set filter (ADR-0013): any, all, none and
 * empty, AND with other fields, a total that equals the filtered set, the
 * caller's scope, and malformed parameters ignored.
 *
 *   bun --env-file=.env test src/modules/roster/test/employees-simper-code-filter.test.ts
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
const tag = `ZZ SCode ${run}`;

const made = {
  users: [] as string[],
  roles: [] as string[],
  employees: [] as string[],
  positions: [] as string[],
  departments: [] as string[],
  companies: [] as string[],
  codes: [] as string[],
};
const code = new Map<string, string>();
let adminCookie = "";
let deptCookie = "";
let companyId = "";
let deptA = "";
let deptB = "";
let posA = "";
let posB = "";

type Page = { rows: { nik: string; name: string }[]; total: number };

async function ask(query: string, cookie = adminCookie): Promise<Page> {
  const res = await app.handle(
    new Request(`http://localhost/employees?${query}`, {
      headers: { cookie },
    })
  );
  expect(res.status).toBe(200);
  return (await res.json()) as Page;
}

/** This run's fixtures only, by short name. */
const found = async (query: string, cookie = adminCookie) =>
  (await ask(`pageSize=100&nik=contains.${run}&${query}`, cookie)).rows
    .map((r) => r.name.replace(`${tag} `, ""))
    .sort();
const ids = (...c: string[]) => c.map((k) => code.get(k)!).join(",");

async function makeEmployee(
  label: string,
  name: string,
  codes: string[] = [],
  dept = deptA,
  pos = posA
) {
  const nik = `ZZC${run}${label}`;
  const [row] = await db
    .insert(schema.employees)
    .values({
      nik,
      name: `${tag} ${name}`,
      companyId,
      departmentId: dept,
      positionId: pos,
    })
    .returning({ id: schema.employees.id });
  made.employees.push(row!.id);
  if (codes.length)
    await db.insert(schema.employeeSkills).values(
      codes.map((c) => ({
        employeeId: row!.id,
        simperCodeId: code.get(c)!,
      }))
    );
  return nik;
}

async function makeAccount(scope: "all" | "dept", nik: string | null) {
  const [role] = await db
    .insert(schema.roles)
    .values({ slug: `zz-scode-${uid()}`, name: tag, scope })
    .returning({ id: schema.roles.id });
  made.roles.push(role!.id);
  await db
    .insert(schema.rolePermissions)
    .values({ roleId: role!.id, menuSlug: "employees", mode: "view" });
  const [user] = await db
    .insert(schema.users)
    .values({
      nik,
      email: nik ? null : `zz-${uid()}@uji.local`,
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

beforeAll(async () => {
  if (redis.status === "end") await redis.connect();
  const [company] = await db
    .insert(schema.companies)
    .values({ name: tag, code: `ZZ${run}` })
    .returning({ id: schema.companies.id });
  companyId = company!.id;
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
  const poss = await db
    .insert(schema.positions)
    .values([
      { name: `${tag} A`, departmentId: deptA },
      { name: `${tag} B`, departmentId: deptB },
    ])
    .returning({ id: schema.positions.id });
  posA = poss[0]!.id;
  posB = poss[1]!.id;
  made.positions.push(posA, posB);

  for (const c of ["EXC", "OHT", "DT"]) {
    const [row] = await db
      .insert(schema.simperCodes)
      .values({ name: `${tag} ${c}` })
      .returning({ id: schema.simperCodes.id });
    code.set(c, row!.id);
    made.codes.push(row!.id);
  }
  await makeEmployee("01", "Both", ["EXC", "OHT"]);
  await makeEmployee("02", "OnlyExc", ["EXC"]);
  await makeEmployee("03", "OnlyOht", ["OHT"]);
  await makeEmployee("04", "Dt", ["DT"]);
  await makeEmployee("05", "Nothing");
  await makeEmployee("06", "Outsider", ["EXC", "OHT"], deptB, posB);
  const clerk = await makeEmployee("09", "Clerk", ["EXC"]);

  adminCookie = await makeAccount("all", null);
  deptCookie = await makeAccount("dept", clerk);
});

afterAll(async () => {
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

describe("simperCode filter", () => {
  test("any: holding one of the two is enough", async () => {
    expect(await found(`simperCode=any.${ids("EXC", "OHT")}`)).toEqual([
      "Both",
      "Clerk",
      "OnlyExc",
      "OnlyOht",
      "Outsider",
    ]);
    expect(await found(`simperCode=any.${ids("DT")}`)).toEqual(["Dt"]);
  });

  test("all: needs every listed code, one of two does not match", async () => {
    expect(await found(`simperCode=all.${ids("EXC", "OHT")}`)).toEqual([
      "Both",
      "Outsider",
    ]);
    expect(await found(`simperCode=all.${ids("EXC")}`)).toContain("OnlyExc");
  });

  test("none: holds none of the listed, people without codes included", async () => {
    expect(await found(`simperCode=none.${ids("EXC", "OHT")}`)).toEqual([
      "Dt",
      "Nothing",
    ]);
  });

  test("empty: holds no code at all", async () => {
    expect(await found("simperCode=empty")).toEqual(["Nothing"]);
  });

  test("a code listed twice counts once for all", async () => {
    expect(
      await found(`simperCode=all.${ids("EXC", "OHT")},${ids("EXC")}`)
    ).toEqual(["Both", "Outsider"]);
  });
});

describe("simperCode combines", () => {
  test("is ANDed with other fields", async () => {
    expect(
      await found(`simperCode=any.${ids("EXC")}&name=contains.only`)
    ).toEqual(["OnlyExc"]);
    expect(await found("simperCode=empty&name=contains.only")).toEqual([]);
  });

  test("the total is the filtered set, not the page", async () => {
    const page = await ask(
      `nik=contains.${run}&simperCode=any.${ids("EXC")}&pageSize=1`
    );
    expect(page.rows).toHaveLength(1);
    expect(page.total).toBe(4);
  });

  test("a department caller never sees another department", async () => {
    const page = await ask(
      `nik=contains.${run}&simperCode=all.${ids("EXC", "OHT")}`,
      deptCookie
    );
    expect(page.rows.map((r) => r.name.replace(`${tag} `, ""))).toEqual([
      "Both",
    ]);
    expect(page.total).toBe(1);
    expect(
      (await ask(`nik=contains.${run}&simperCode=empty`, deptCookie)).total
    ).toBe(1);
  });
});

describe("simperCode malformed", () => {
  test("is ignored, each on its own", async () => {
    const base = `nik=contains.${run}`;
    const all = (await ask(base)).total;
    for (const bad of [
      "simperCode=",
      "simperCode=any.",
      "simperCode=any",
      "simperCode=some.x",
      "simperCode=empty.x",
      "simperCode=any.not-a-uuid",
      `simperCode=all.${ids("EXC")},zzz`,
    ])
      expect((await ask(`${base}&${bad}`)).total).toBe(all);
  });
});
