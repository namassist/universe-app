/**
 * A catalogue export writes the rows the Table Toolbar's filters leave, as the
 * list on screen shows them (`docs/table-filter-api.md` §2.8). The filters
 * are the list's own: the search over every column the table shows (the
 * owner by the name on screen), the owner, the status, and the two columns
 * only one catalogue has (a unit type's equipment kind, a position's fleet
 * flag). Needs the dev Postgres and Redis:
 *   bun --env-file=.env test src/routes/master-export-filter.test.ts
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Elysia } from "elysia";
import { inArray } from "drizzle-orm";

import { createSession, SESSION_COOKIE } from "../auth/session";
import { db, schema } from "../db";
import { redis } from "../redis";
import { masterRoutes } from "./master";
import { readWorkbook } from "./master-import";

const app = new Elysia().use(masterRoutes);
const uid = () => crypto.randomUUID().slice(0, 8);
const tag = `ZZ Uji Ekspor ${uid()}`;

const made = {
  users: [] as string[],
  roles: [] as string[],
  types: [] as string[],
  positions: [] as string[],
  departments: [] as string[],
  companies: [] as string[],
};
let cookie = "";

/** The fixtures, named for what each test picks them by. */
const fx = {
  companyA: { id: "", code: `ZA${uid()}`.toUpperCase() },
  companyB: { id: "", code: `ZB${uid()}`.toUpperCase() },
  deptA: "",
  deptB: "",
};

const get = (path: string) =>
  app.handle(new Request(`http://localhost${path}`, { headers: { cookie } }));

/** The `nama` column of an exported sheet, in sheet order. */
async function exportedNames(kind: string, query: string): Promise<string[]> {
  const response = await get(`/master/${kind}/export?${query}`);
  expect(response.status).toBe(200);
  const wb = await readWorkbook(await response.arrayBuffer());
  if ("code" in wb) throw new Error(wb.message);
  const ws = wb.worksheets[0]!;
  const header = (ws.getRow(1).values as unknown[]).map(String);
  const column = header.indexOf("nama");
  const names: string[] = [];
  ws.eachRow((row, n) => {
    if (n > 1) names.push(String((row.values as unknown[])[column]));
  });
  return names;
}

const q = (needle: string) => `q=${encodeURIComponent(needle)}`;

beforeAll(async () => {
  if (redis.status === "end") await redis.connect();
  const [role] = await db
    .insert(schema.roles)
    .values({ slug: `zz-ekspor-${uid()}`, name: tag, scope: "all" })
    .returning({ id: schema.roles.id });
  made.roles.push(role!.id);
  await db
    .insert(schema.rolePermissions)
    .values(
      (["perusahaan", "departemen", "jabatan", "jenis-unit"] as const).map(
        (menuSlug) => ({ roleId: role!.id, menuSlug, mode: "view" as const })
      )
    );
  const [user] = await db
    .insert(schema.users)
    .values({
      email: `zz-${uid()}@uji.local`,
      name: tag,
      passwordHash: "x",
      roleId: role!.id,
      mustChangePassword: false,
    })
    .returning({ id: schema.users.id });
  made.users.push(user!.id);
  const session = await createSession("user", user!.id, "cookie");
  cookie = `${SESSION_COOKIE}=${session.id}`;

  const companies = await db
    .insert(schema.companies)
    .values([
      { name: `${tag} Alfa`, code: fx.companyA.code },
      { name: `${tag} Beta`, code: fx.companyB.code },
    ])
    .returning({ id: schema.companies.id });
  fx.companyA.id = companies[0]!.id;
  fx.companyB.id = companies[1]!.id;
  made.companies.push(fx.companyA.id, fx.companyB.id);

  const departments = await db
    .insert(schema.departments)
    .values([
      { name: `${tag} TAMBANG`, companyId: fx.companyA.id },
      { name: `${tag} BENGKEL`, companyId: fx.companyB.id },
    ])
    .returning({ id: schema.departments.id });
  fx.deptA = departments[0]!.id;
  fx.deptB = departments[1]!.id;
  made.departments.push(fx.deptA, fx.deptB);

  const positions = await db
    .insert(schema.positions)
    .values([
      {
        name: `${tag} OPERATOR`,
        departmentId: fx.deptA,
        fleetAllocation: true,
        description: "menjalankan unit",
      },
      {
        name: `${tag} PENGAWAS`,
        departmentId: fx.deptA,
        fleetAllocation: false,
      },
      {
        name: `${tag} MEKANIK`,
        departmentId: fx.deptB,
        fleetAllocation: false,
        active: false,
      },
    ])
    .returning({ id: schema.positions.id });
  made.positions.push(...positions.map((p) => p.id));

  const types = await db
    .insert(schema.unitTypes)
    .values([
      { name: `${tag} GALI`, kind: "excavator" },
      { name: `${tag} ANGKUT`, kind: "rear-dump-truck" },
    ])
    .returning({ id: schema.unitTypes.id });
  made.types.push(...types.map((t) => t.id));
});

afterAll(async () => {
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
  if (made.types.length)
    await db
      .delete(schema.unitTypes)
      .where(inArray(schema.unitTypes.id, made.types));
  if (made.users.length)
    await db.delete(schema.users).where(inArray(schema.users.id, made.users));
  if (made.roles.length)
    await db.delete(schema.roles).where(inArray(schema.roles.id, made.roles));
});

describe("a catalogue export writes the rows the filters leave", () => {
  test("the search matches the name, case-insensitively", async () => {
    expect(await exportedNames("jabatan", q(tag.toLowerCase()))).toEqual([
      `${tag} MEKANIK`,
      `${tag} OPERATOR`,
      `${tag} PENGAWAS`,
    ]);
  });

  test("the search matches the description", async () => {
    expect(
      await exportedNames("jabatan", `${q(tag)}&${q("menjalankan")}`)
    ).toEqual([`${tag} OPERATOR`]);
  });

  test("qNot drops the rows any column matches", async () => {
    expect(
      await exportedNames(
        "jabatan",
        `${q(tag)}&qNot=${encodeURIComponent("operator")}`
      )
    ).toEqual([`${tag} MEKANIK`, `${tag} PENGAWAS`]);
  });

  test("a position's owner is searched as the screen shows it, company code / department", async () => {
    expect(
      await exportedNames("jabatan", q(`${fx.companyA.code} / ${tag} TAMBANG`))
    ).toEqual([`${tag} OPERATOR`, `${tag} PENGAWAS`]);
  });

  test("a department's owner is searched by the company's name", async () => {
    expect(await exportedNames("departemen", q(`${tag} Beta`))).toEqual([
      `${tag} BENGKEL`,
    ]);
  });

  test("parentId keeps one owner's rows, parentIdNot drops them", async () => {
    expect(
      await exportedNames("jabatan", `${q(tag)}&parentId=${fx.deptB}`)
    ).toEqual([`${tag} MEKANIK`]);
    expect(
      await exportedNames("jabatan", `${q(tag)}&parentIdNot=${fx.deptB}`)
    ).toEqual([`${tag} OPERATOR`, `${tag} PENGAWAS`]);
    expect(
      await exportedNames("departemen", `${q(tag)}&parentId=${fx.companyA.id}`)
    ).toEqual([`${tag} TAMBANG`]);
  });

  test("active narrows to one status", async () => {
    expect(await exportedNames("jabatan", `${q(tag)}&active=false`)).toEqual([
      `${tag} MEKANIK`,
    ]);
  });

  test("fleet narrows positions by the allocation flag", async () => {
    expect(await exportedNames("jabatan", `${q(tag)}&fleet=true`)).toEqual([
      `${tag} OPERATOR`,
    ]);
  });

  test("unitKind and unitKindNot narrow unit types by equipment kind", async () => {
    expect(
      await exportedNames("jenis-unit", `${q(tag)}&unitKind=excavator`)
    ).toEqual([`${tag} GALI`]);
    expect(
      await exportedNames("jenis-unit", `${q(tag)}&unitKindNot=excavator`)
    ).toEqual([`${tag} ANGKUT`]);
  });

  test("a filter the catalogue has no column for is ignored", async () => {
    expect(
      await exportedNames(
        "jenis-unit",
        `${q(tag)}&fleet=true&parentId=${fx.deptA}`
      )
    ).toEqual([`${tag} ANGKUT`, `${tag} GALI`]);
  });

  test("no filter still writes every row", async () => {
    const names = await exportedNames("perusahaan", "");
    expect(names).toContain(`${tag} Alfa`);
    expect(names).toContain(`${tag} Beta`);
  });

  test("an owner id that is not a uuid is refused", async () => {
    const response = await get(`/master/jabatan/export?parentId=mining`);
    expect(response.status).toBe(422);
  });
});
