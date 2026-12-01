/**
 * The employee register's filters (`docs/table-filter-api.md` §2.1): several
 * departments, statuses, positions and permit types, each also as "none of",
 * the permit type as empty, a search that can exclude, and an export that
 * answers with the list's rows. Access scope comes first: a filter only
 * narrows what the caller may already see.
 *
 * The dev register holds real people, so every assertion looks only at the
 * four made here. Needs the dev Postgres and Redis:
 *   bun --env-file=.env test src/routes/employees-list.test.ts
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Elysia } from "elysia";
import ExcelJS from "exceljs";
import { inArray } from "drizzle-orm";

import { createSession, SESSION_COOKIE } from "../auth/session";
import { db, schema } from "../db";
import { redis } from "../redis";
import { employeesRoutes } from "./employees";

const app = new Elysia().use(employeesRoutes);

const uid = () => crypto.randomUUID().slice(0, 8);
const tag = `ZZ EmpList ${uid()}`;

const made = {
  users: [] as string[],
  roles: [] as string[],
  employees: [] as string[],
  positions: [] as string[],
  simperTypes: [] as string[],
  departments: [] as string[],
  companies: [] as string[],
};

let everyone = "";
let deptAdmin = "";
let companyId = "";
const dept = { a: "", b: "" };
const pos = { a: "", a2: "", b: "" };
let simper = "";
/** NIKs, by the role each person plays in the cases below. */
const p = { one: "", two: "", three: "", four: "" };

async function makeAccount(scope: "all" | "dept", nik: string | null) {
  const [role] = await db
    .insert(schema.roles)
    .values({ slug: `zz-emplist-${uid()}`, name: tag, scope })
    .returning({ id: schema.roles.id });
  made.roles.push(role!.id);
  await db
    .insert(schema.rolePermissions)
    .values({ roleId: role!.id, menuSlug: "employees", mode: "view" });
  const [user] = await db
    .insert(schema.users)
    .values({
      nik,
      email: nik ? null : `zz-emplist-${uid()}@uji.local`,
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

async function makeEmployee(values: {
  label: string;
  departmentId: string;
  positionId: string;
  status?: "aktif" | "standby" | "nonaktif";
  simperTypeId?: string | null;
}) {
  const nik = `ZZEL${values.label}${uid()}`;
  const [row] = await db
    .insert(schema.employees)
    .values({
      nik,
      name: `${tag} ${values.label}`,
      companyId,
      positionId: values.positionId,
      departmentId: values.departmentId,
      status: values.status ?? "aktif",
      simperTypeId: values.simperTypeId ?? null,
    })
    .returning({ id: schema.employees.id });
  made.employees.push(row!.id);
  return nik;
}

/** The NIKs of ours among the listed people, sorted. */
async function listed(query: string, cookie = everyone): Promise<string[]> {
  const response = await app.handle(
    new Request(`http://localhost/employees?${query}`, {
      headers: { cookie },
    })
  );
  expect(response.status).toBe(200);
  const rows = (await response.json()) as { nik: string }[];
  const ours = new Set(Object.values(p));
  return rows
    .map((r) => r.nik)
    .filter((nik) => ours.has(nik))
    .sort();
}

const status = async (query: string) =>
  (
    await app.handle(
      new Request(`http://localhost/employees?${query}`, {
        headers: { cookie: everyone },
      })
    )
  ).status;

const sorted = (...niks: string[]) => [...niks].sort();

beforeAll(async () => {
  if (redis.status === "end") await redis.connect();

  const [company] = await db
    .insert(schema.companies)
    .values({ name: tag, code: `ZZEL${uid()}` })
    .returning({ id: schema.companies.id });
  companyId = company!.id;
  made.companies.push(companyId);

  for (const key of ["a", "b"] as const) {
    const [row] = await db
      .insert(schema.departments)
      .values({ name: `${tag} ${key}`, companyId })
      .returning({ id: schema.departments.id });
    dept[key] = row!.id;
    made.departments.push(row!.id);
  }
  for (const [key, departmentId] of [
    ["a", dept.a],
    ["a2", dept.a],
    ["b", dept.b],
  ] as const) {
    const [row] = await db
      .insert(schema.positions)
      .values({ name: `${tag} jabatan ${key}`, departmentId })
      .returning({ id: schema.positions.id });
    pos[key] = row!.id;
    made.positions.push(row!.id);
  }
  const [type] = await db
    .insert(schema.simperTypes)
    .values({ name: `${tag} simper` })
    .returning({ id: schema.simperTypes.id });
  simper = type!.id;
  made.simperTypes.push(simper);

  /*
   *         dept position status    simper
   * one     A    a        aktif     S
   * two     A    a2       standby   —
   * three   B    b        nonaktif  S
   * four    B    b        aktif     —
   */
  p.one = await makeEmployee({
    label: "Satu",
    departmentId: dept.a,
    positionId: pos.a,
    simperTypeId: simper,
  });
  p.two = await makeEmployee({
    label: "Dua",
    departmentId: dept.a,
    positionId: pos.a2,
    status: "standby",
  });
  p.three = await makeEmployee({
    label: "Tiga",
    departmentId: dept.b,
    positionId: pos.b,
    status: "nonaktif",
    simperTypeId: simper,
  });
  p.four = await makeEmployee({
    label: "Empat",
    departmentId: dept.b,
    positionId: pos.b,
  });

  everyone = await makeAccount("all", null);
  /* Department A's admin, through an employee record of their own there. */
  const clerk = await makeEmployee({
    label: "Clerk",
    departmentId: dept.a,
    positionId: pos.a,
  });
  deptAdmin = await makeAccount("dept", clerk);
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
  for (const [table, list] of [
    [schema.positions, made.positions],
    [schema.simperTypes, made.simperTypes],
    [schema.departments, made.departments],
    [schema.companies, made.companies],
  ] as const)
    if (list.length) await db.delete(table).where(inArray(table.id, list));
});

describe("the status", () => {
  test("any of two", async () => {
    expect(await listed("status=aktif&status=standby")).toEqual(
      sorted(p.one, p.two, p.four)
    );
  });

  test("none of one", async () => {
    expect(await listed("statusNot=nonaktif")).toEqual(
      sorted(p.one, p.two, p.four)
    );
  });

  test("one value, as the web sends it today", async () => {
    expect(await listed("status=standby")).toEqual([p.two]);
  });

  test("a value outside the three is a 422", async () => {
    expect(await status("status=cuti")).toBe(422);
  });
});

describe("the department and the position", () => {
  test("any of a department, or none of one", async () => {
    expect(await listed(`departmentId=${dept.a}`)).toEqual(
      sorted(p.one, p.two)
    );
    expect(await listed(`departmentIdNot=${dept.a}`)).toEqual(
      sorted(p.three, p.four)
    );
  });

  test("any of two positions, or none of one", async () => {
    expect(await listed(`positionId=${pos.a},${pos.b}`)).toEqual(
      sorted(p.one, p.three, p.four)
    );
    expect(await listed(`positionIdNot=${pos.a}`)).toEqual(
      sorted(p.two, p.three, p.four)
    );
  });
});

describe("the permit type", () => {
  test("any of it, and empty", async () => {
    expect(await listed(`simperTypeId=${simper}`)).toEqual(
      sorted(p.one, p.three)
    );
    expect(await listed("simperTypeEmpty=true")).toEqual(sorted(p.two, p.four));
  });

  test("none of it keeps the people with no permit", async () => {
    expect(await listed(`simperTypeIdNot=${simper}`)).toEqual(
      sorted(p.two, p.four)
    );
  });
});

describe("the search", () => {
  test("does not contain drops a match in a joined name", async () => {
    const q = encodeURIComponent(tag);
    const notPosition = encodeURIComponent(`${tag} jabatan b`);
    expect(await listed(`q=${q}&qNot=${notPosition}`)).toEqual(
      sorted(p.one, p.two)
    );
  });
});

describe("access scope comes first", () => {
  test("a department admin cannot widen their view by asking for more", async () => {
    expect(
      await listed(`departmentId=${dept.a}&departmentId=${dept.b}`, deptAdmin)
    ).toEqual(sorted(p.one, p.two));
    expect(await listed(`departmentId=${dept.b}`, deptAdmin)).toEqual([]);
  });
});

describe("the export", () => {
  async function exported(query: string, cookie = everyone) {
    const response = await app.handle(
      new Request(`http://localhost/employees/export?${query}`, {
        headers: { cookie },
      })
    );
    expect(response.status).toBe(200);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await response.arrayBuffer());
    const niks: string[] = [];
    wb.worksheets[0]!.eachRow((row, n) => {
      if (n > 1) niks.push(String(row.getCell(1).value));
    });
    const ours = new Set(Object.values(p));
    return niks.filter((nik) => ours.has(nik)).sort();
  }

  test("answers with the rows the list does, for the same query", async () => {
    const query = `statusNot=nonaktif&simperTypeEmpty=true`;
    expect(await exported(query)).toEqual(await listed(query));
    expect(await exported(query)).toEqual(sorted(p.two, p.four));
  });

  test("keeps the caller's scope", async () => {
    expect(await exported(`departmentId=${dept.b}`, deptAdmin)).toEqual([]);
  });
});
