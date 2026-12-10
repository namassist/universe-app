/**
 * The employee export follows the register's search and filters: for the same
 * parameters it writes the list's rows across every page, an unfiltered export
 * still writes the whole scope, a department-scoped caller never gets outside
 * rows, and the columns are the import format.
 *
 *   bun --env-file=.env test src/modules/roster/test/employees-export.test.ts
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Elysia } from "elysia";
import { inArray } from "drizzle-orm";
import ExcelJS from "exceljs";

import { createSession, SESSION_COOKIE } from "../../auth/service";
import { db, schema } from "../../../db/index";
import { redis } from "../../../libs/redis";
import { employeesRoutes } from "../employees";

const app = new Elysia().use(employeesRoutes);

const uid = () => crypto.randomUUID().slice(0, 6).toUpperCase();
const run = uid();
const tag = `ZZ Filter ${run}`;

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

type Row = { nik: string; name: string };
type Page = { rows: Row[]; total: number };

/** The fixtures' own niks come back, sorted, for one query string. */
async function ask(query: string, cookie = adminCookie): Promise<Page> {
  const res = await app.handle(
    new Request(`http://localhost/employees?${query}`, {
      headers: { cookie },
    })
  );
  expect(res.status).toBe(200);
  return (await res.json()) as Page;
}

/** The export's NIKs, in sheet order, and its header row. */
async function exported(query: string, cookie = adminCookie) {
  const res = await app.handle(
    new Request(`http://localhost/employees/export?${query}`, {
      headers: { cookie },
    })
  );
  expect(res.status).toBe(200);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(await res.arrayBuffer());
  const ws = wb.worksheets[0]!;
  const headers = (ws.getRow(1).values as unknown[])
    .slice(1)
    .map((h) => String(h));
  const nikCol = headers.findIndex((h) => h.toLowerCase() === "nik") + 1;
  const niks: string[] = [];
  ws.eachRow((row, n) => {
    if (n > 1) niks.push(String(row.getCell(nikCol).value));
  });
  return { headers, niks };
}

/** Every NIK the list returns for `query`, walking all of its pages. */
async function listed(query: string, cookie = adminCookie) {
  const niks: string[] = [];
  for (let page = 1; ; page++) {
    const got = await ask(`${query}&pageSize=2&page=${page}`, cookie);
    niks.push(...got.rows.map((r) => r.nik));
    if (niks.length >= got.total || !got.rows.length) return niks;
  }
}

async function makeEmployee(
  label: string,
  name: string,
  dept = deptA,
  pos = posA
) {
  const nik = `ZZF${run}${label}`;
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
  return nik;
}

async function makeAccount(scope: "all" | "dept", nik: string | null) {
  const [role] = await db
    .insert(schema.roles)
    .values({ slug: `zz-filter-${uid()}`, name: tag, scope })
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

  await makeEmployee("01", "Budi Santoso");
  await makeEmployee("02", "BUDIMAN Hakim");
  await makeEmployee("03", "Siti Aminah");
  await makeEmployee("04", "Rate 50% off");
  await makeEmployee("05", "Rate 50 off");
  await makeEmployee("06", "Under_score");
  await makeEmployee("07", "UnderXscore");
  await makeEmployee("08", "Budi Outsider", deptB, posB);
  const clerk = await makeEmployee("09", "Clerk");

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

const mine = `nik=contains.${run}`;

describe("export follows the list", () => {
  test("a name filter exports the list's NIKs across all pages", async () => {
    const q = `${mine}&name=contains.budi`;
    const list = await listed(q);
    expect(list.length).toBe(3);
    const got = (await exported(q)).niks;
    expect([...got].sort()).toEqual([...list].sort());
  });

  test("the search box narrows the export like the list", async () => {
    const q = `${mine}&q=${encodeURIComponent("Siti Aminah")}`;
    const list = await listed(q);
    expect(list).toEqual([`ZZF${run}03`]);
    expect((await exported(q)).niks).toEqual(list);
  });

  test("department, status and filters combine with AND", async () => {
    const q = `${mine}&department=in.${deptB}&status=in.aktif&name=contains.budi`;
    expect((await exported(q)).niks).toEqual([`ZZF${run}08`]);
    expect((await exported(`${mine}&status=in.nonaktif`)).niks).toEqual([]);
  });

  test("a malformed filter is ignored, as in the list", async () => {
    const q = `${mine}&name=bogus`;
    expect((await exported(q)).niks.length).toBe((await listed(q)).length);
  });

  test("the order is by NIK", async () => {
    const { niks } = await exported(mine);
    expect(niks).toEqual([...niks].sort());
  });
});

describe("export scope and shape", () => {
  test("unfiltered, it still writes the whole scope", async () => {
    const { niks } = await exported("");
    for (let i = 1; i <= 9; i++) expect(niks).toContain(`ZZF${run}0${i}`);
  });

  test("a department-scoped caller never gets outside rows", async () => {
    const { niks } = await exported("", deptCookie);
    expect(niks).toContain(`ZZF${run}01`);
    expect(niks).not.toContain(`ZZF${run}08`);
    const filtered = await exported("name=contains.budi", deptCookie);
    expect(filtered.niks).not.toContain(`ZZF${run}08`);
    expect(filtered.niks).toContain(`ZZF${run}01`);
  });

  test("the columns are the import format, filtered or not", async () => {
    const plain = (await exported("")).headers;
    expect(plain[0]!.toLowerCase()).toBe("nik");
    expect((await exported(`${mine}&name=contains.budi`)).headers).toEqual(
      plain
    );
  });
});
