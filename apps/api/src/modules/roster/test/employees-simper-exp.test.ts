/**
 * The employee list's `simperExp` date filter (ADR-0013): the presets against
 * the site's calendar date, single days and ranges, `empty`, the total, and the
 * caller's scope.
 *
 *   bun --env-file=.env test src/modules/roster/test/employees-simper-exp.test.ts
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Elysia } from "elysia";
import { inArray } from "drizzle-orm";

import { createSession, SESSION_COOKIE } from "../../auth/service";
import { db, schema } from "../../../db/index";
import { redis } from "../../../libs/redis";
import { localDate } from "../../muster/service";
import { employeesRoutes } from "../employees";

const app = new Elysia().use(employeesRoutes);

const uid = () => crypto.randomUUID().slice(0, 6).toUpperCase();
const run = uid();
const tag = `ZZ Simper ${run}`;

/** The site's calendar date, `n` days from today (the API's own clock). */
function day(n: number): string {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return localDate(d);
}

const made = {
  users: [] as string[],
  roles: [] as string[],
  employees: [] as string[],
  positions: [] as string[],
  departments: [] as string[],
  companies: [] as string[],
};
let adminCookie = "";
let deptCookie = "";
let companyId = "";
let deptA = "";
let deptB = "";
let posA = "";
let posB = "";

type Page = { rows: { nik: string; name: string }[]; total: number };

/** Names (the label after the tag) of this run's fixtures that match. */
async function names(query: string, cookie = adminCookie): Promise<string[]> {
  const res = await app.handle(
    new Request(
      `http://localhost/employees?pageSize=100&nik=contains.${run}&${query}`,
      { headers: { cookie } }
    )
  );
  expect(res.status).toBe(200);
  const page = (await res.json()) as Page;
  expect(page.total).toBe(page.rows.length);
  return page.rows.map((r) => r.name.replace(`${tag} `, "")).sort();
}

async function makeEmployee(
  label: string,
  simperExp: string | null,
  dept = deptA,
  pos = posA
) {
  const nik = `ZZS${run}${label}`;
  const [row] = await db
    .insert(schema.employees)
    .values({
      nik,
      name: `${tag} ${label}`,
      companyId,
      departmentId: dept,
      positionId: pos,
      simperExp,
    })
    .returning({ id: schema.employees.id });
  made.employees.push(row!.id);
  return nik;
}

async function makeAccount(scope: "all" | "dept", nik: string | null) {
  const [role] = await db
    .insert(schema.roles)
    .values({ slug: `zz-simper-${uid()}`, name: tag, scope })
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
    .values({ name: tag, code: `ZS${run}` })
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

  await makeEmployee("m1", day(-1));
  await makeEmployee("t0", day(0));
  await makeEmployee("p7", day(7));
  await makeEmployee("p8", day(8));
  await makeEmployee("p30", day(30));
  await makeEmployee("p60", day(60));
  await makeEmployee("p61", day(61));
  await makeEmployee("none", null);
  await makeEmployee("outsider", day(-3), deptB, posB);
  const clerk = await makeEmployee("clerk", null);

  adminCookie = await makeAccount("all", null);
  deptCookie = await makeAccount("dept", clerk);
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

describe("presets", () => {
  test("expired is before today: yesterday in, today out", async () => {
    expect(await names("simperExp=expired")).toEqual(["m1", "outsider"]);
  });

  test("within.7 includes today and today + 7, excludes expired and + 8", async () => {
    expect(await names("simperExp=within.7")).toEqual(["p7", "t0"]);
  });

  test("within.30 reaches today + 30", async () => {
    expect(await names("simperExp=within.30")).toEqual([
      "p30",
      "p7",
      "p8",
      "t0",
    ]);
  });

  test("within.60 reaches today + 60 and stops before + 61", async () => {
    expect(await names("simperExp=within.60")).toEqual([
      "p30",
      "p60",
      "p7",
      "p8",
      "t0",
    ]);
  });

  test("empty finds no expiry recorded", async () => {
    expect(await names("simperExp=empty")).toEqual(["clerk", "none"]);
  });
});

describe("dates", () => {
  test("on matches one day", async () => {
    expect(await names(`simperExp=on.${day(7)}`)).toEqual(["p7"]);
    expect(await names(`simperExp=on.${day(1)}`)).toEqual([]);
  });

  test("between is inclusive", async () => {
    expect(await names(`simperExp=between.${day(7)},${day(30)}`)).toEqual([
      "p30",
      "p7",
      "p8",
    ]);
  });

  test("a reversed between is the same range", async () => {
    expect(await names(`simperExp=between.${day(30)},${day(7)}`)).toEqual([
      "p30",
      "p7",
      "p8",
    ]);
  });

  test("a range may run into the past", async () => {
    expect(await names(`simperExp=between.${day(-3)},${day(0)}`)).toEqual([
      "m1",
      "outsider",
      "t0",
    ]);
  });
});

describe("with other filters and scope", () => {
  test("the total is the filtered set, not the page", async () => {
    const res = await app.handle(
      new Request(
        `http://localhost/employees?pageSize=1&nik=contains.${run}&simperExp=within.60`,
        { headers: { cookie: adminCookie } }
      )
    );
    const page = (await res.json()) as Page;
    expect(page.rows).toHaveLength(1);
    expect(page.total).toBe(5);
  });

  test("it is ANDed with the other filters", async () => {
    expect(await names("simperExp=expired&name=contains.out")).toEqual([
      "outsider",
    ]);
    expect(await names("simperExp=expired&name=contains.t0")).toEqual([]);
  });

  test("a department caller never sees another department", async () => {
    expect(await names("simperExp=expired", deptCookie)).toEqual(["m1"]);
    expect(await names("simperExp=empty", deptCookie)).toEqual([
      "clerk",
      "none",
    ]);
  });
});

describe("malformed parameters", () => {
  test("are ignored", async () => {
    const all = (await names("")).length;
    for (const bad of [
      "simperExp=soon",
      "simperExp=on.2026-02-30",
      "simperExp=on.x",
      "simperExp=between.2026-01-01",
      "simperExp=within.9",
      "simperExp=expired.1",
      "simperExp=",
    ])
      expect((await names(bad)).length).toBe(all);
  });
});
