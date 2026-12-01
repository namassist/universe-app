/**
 * The unit register's filters (`docs/table-filter-api.md` §2.2): every column
 * the table shows can be asked for by id, several at once or all but some, the
 * two nullable ones can be asked for empty, and the export answers with the
 * same rows as the list.
 *
 * The dev register holds real units, so every assertion looks only at the
 * four made here. Needs the dev Postgres and Redis:
 *   bun --env-file=.env test src/routes/units-list.test.ts
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Elysia } from "elysia";
import ExcelJS from "exceljs";
import { inArray } from "drizzle-orm";

import { createSession, SESSION_COOKIE } from "../auth/session";
import { db, schema } from "../db";
import { redis } from "../redis";
import { unitsRoutes } from "./units";

const app = new Elysia().use(unitsRoutes);

const uid = () => crypto.randomUUID().slice(0, 8);
const tag = `ZZ UnitList ${uid()}`;
const code = (n: number) => `ZZUL-${uid()}-${n}`.toUpperCase();

const made = {
  users: [] as string[],
  roles: [] as string[],
  units: [] as string[],
  classes: [] as string[],
  types: [] as string[],
  models: [] as string[],
  brands: [] as string[],
  simper: [] as string[],
  departments: [] as string[],
  companies: [] as string[],
};

let viewer = "";
const ids = {
  cls: ["", ""],
  typ: ["", ""],
  mdl: ["", ""],
  brd: ["", ""],
  dept: ["", ""],
  simper: "",
};
/** Unit codes, by the role each plays in the cases below. */
const u = { one: "", two: "", three: "", four: "" };

async function catalogue(
  table:
    | typeof schema.unitClasses
    | typeof schema.unitTypes
    | typeof schema.unitModels
    | typeof schema.unitBrands
    | typeof schema.simperCodes,
  into: string[],
  name: string
) {
  const [row] = await db
    .insert(table)
    .values({ name: `${tag} ${name}` })
    .returning({ id: table.id });
  into.push(row!.id);
  return row!.id;
}

type Unit = { code: string };

/** The codes of ours among the listed units, sorted. */
async function listed(query: string): Promise<string[]> {
  const response = await app.handle(
    new Request(`http://localhost/units?${query}`, {
      headers: { cookie: viewer },
    })
  );
  expect(response.status).toBe(200);
  const rows = (await response.json()) as Unit[];
  const ours = new Set(Object.values(u));
  return rows
    .map((r) => r.code)
    .filter((c) => ours.has(c))
    .sort();
}

const status = async (query: string) =>
  (
    await app.handle(
      new Request(`http://localhost/units?${query}`, {
        headers: { cookie: viewer },
      })
    )
  ).status;

const sorted = (...codes: string[]) => [...codes].sort();

beforeAll(async () => {
  if (redis.status === "end") await redis.connect();

  const [role] = await db
    .insert(schema.roles)
    .values({ slug: `zz-unitlist-${uid()}`, name: tag, scope: "all" })
    .returning({ id: schema.roles.id });
  made.roles.push(role!.id);
  await db
    .insert(schema.rolePermissions)
    .values({ roleId: role!.id, menuSlug: "database-unit", mode: "view" });
  const [user] = await db
    .insert(schema.users)
    .values({
      email: `zz-unitlist-${uid()}@uji.local`,
      name: tag,
      passwordHash: "x",
      roleId: role!.id,
      mustChangePassword: false,
    })
    .returning({ id: schema.users.id });
  made.users.push(user!.id);
  const session = await createSession("user", user!.id, "cookie");
  viewer = `${SESSION_COOKIE}=${session.id}`;

  for (const i of [0, 1]) {
    ids.cls[i] = await catalogue(
      schema.unitClasses,
      made.classes,
      `kelas ${i}`
    );
    ids.typ[i] = await catalogue(schema.unitTypes, made.types, `jenis ${i}`);
    ids.mdl[i] = await catalogue(schema.unitModels, made.models, `model ${i}`);
    ids.brd[i] = await catalogue(schema.unitBrands, made.brands, `merk ${i}`);
  }
  ids.simper = await catalogue(schema.simperCodes, made.simper, "simper");

  const [company] = await db
    .insert(schema.companies)
    .values({ name: tag, code: `ZZUL${uid()}` })
    .returning({ id: schema.companies.id });
  made.companies.push(company!.id);
  for (const i of [0, 1]) {
    const [dept] = await db
      .insert(schema.departments)
      .values({ name: `${tag} dept ${i}`, companyId: company!.id })
      .returning({ id: schema.departments.id });
    made.departments.push(dept!.id);
    ids.dept[i] = dept!.id;
  }

  /*
   *         class type model brand dept  simper active description
   * one     0     0    0     0     0     S      yes    rusak ringan
   * two     1     1    1     1     1     —      yes
   * three   0     1    0     1     —     S      yes
   * four    1     0    1     0     —     —      no
   */
  const units = [
    ["one", 0, 0, ids.dept[0], ids.simper, true, "rusak ringan"],
    ["two", 1, 1, ids.dept[1], null, true, ""],
    ["three", 0, 1, null, ids.simper, true, ""],
    ["four", 1, 0, null, null, false, ""],
  ] as const;
  for (const [key, a, b, dept, simper, active, description] of units) {
    const unitCode = code(made.units.length);
    const [row] = await db
      .insert(schema.units)
      .values({
        code: unitCode,
        classId: ids.cls[a]!,
        typeId: ids.typ[b]!,
        modelId: ids.mdl[a]!,
        brandId: ids.brd[b]!,
        departmentId: dept,
        simperCodeId: simper,
        active,
        description,
      })
      .returning({ id: schema.units.id });
    made.units.push(row!.id);
    u[key] = unitCode;
  }
});

afterAll(async () => {
  if (made.units.length)
    await db.delete(schema.units).where(inArray(schema.units.id, made.units));
  for (const [table, list] of [
    [schema.unitClasses, made.classes],
    [schema.unitTypes, made.types],
    [schema.unitModels, made.models],
    [schema.unitBrands, made.brands],
    [schema.simperCodes, made.simper],
    [schema.departments, made.departments],
    [schema.companies, made.companies],
  ] as const)
    if (list.length) await db.delete(table).where(inArray(table.id, list));
  if (made.users.length)
    await db.delete(schema.users).where(inArray(schema.users.id, made.users));
  if (made.roles.length)
    await db.delete(schema.roles).where(inArray(schema.roles.id, made.roles));
});

describe("the catalogue columns", () => {
  test("any of one class", async () => {
    expect(await listed(`classId=${ids.cls[0]}`)).toEqual(
      sorted(u.one, u.three)
    );
  });

  test("none of a class", async () => {
    expect(await listed(`classIdNot=${ids.cls[0]}`)).toEqual(
      sorted(u.two, u.four)
    );
  });

  test("type, model and brand each filter on their own column", async () => {
    expect(await listed(`typeId=${ids.typ[1]}`)).toEqual(
      sorted(u.two, u.three)
    );
    expect(await listed(`modelId=${ids.mdl[1]}`)).toEqual(
      sorted(u.two, u.four)
    );
    expect(await listed(`brandIdNot=${ids.brd[1]}`)).toEqual(
      sorted(u.one, u.four)
    );
  });

  test("two fields together are ANDed", async () => {
    expect(await listed(`classId=${ids.cls[0]}&typeId=${ids.typ[1]}`)).toEqual([
      u.three,
    ]);
  });
});

describe("the department", () => {
  test("any of two, as repeated keys or comma-separated", async () => {
    const both = sorted(u.one, u.two);
    expect(
      await listed(`departmentId=${ids.dept[0]}&departmentId=${ids.dept[1]}`)
    ).toEqual(both);
    expect(await listed(`departmentId=${ids.dept[0]},${ids.dept[1]}`)).toEqual(
      both
    );
  });

  test("none of one keeps the units no department owns", async () => {
    expect(await listed(`departmentIdNot=${ids.dept[0]}`)).toEqual(
      sorted(u.two, u.three, u.four)
    );
  });

  test("empty and not empty", async () => {
    expect(await listed("departmentEmpty=true")).toEqual(
      sorted(u.three, u.four)
    );
    expect(await listed("departmentEmpty=false")).toEqual(sorted(u.one, u.two));
  });

  /* What the web sends until it moves to the toolbar. */
  test("the old `none` still means no department", async () => {
    expect(await listed("departmentId=none")).toEqual(sorted(u.three, u.four));
  });

  test("a value that is neither a uuid nor `none` is a 422", async () => {
    expect(await status("departmentId=Mining")).toBe(422);
  });
});

describe("the qualification code", () => {
  test("none of it keeps the units with no code", async () => {
    expect(await listed(`simperCodeIdNot=${ids.simper}`)).toEqual(
      sorted(u.two, u.four)
    );
  });

  test("any of it, and empty", async () => {
    expect(await listed(`simperCodeId=${ids.simper}`)).toEqual(
      sorted(u.one, u.three)
    );
    expect(await listed("simperCodeEmpty=true")).toEqual(sorted(u.two, u.four));
  });
});

describe("the search", () => {
  test("does not contain drops a match in a joined name", async () => {
    expect(await listed(`q=${encodeURIComponent(tag)}`)).toEqual(
      sorted(u.one, u.two, u.three, u.four)
    );
    expect(
      await listed(
        `q=${encodeURIComponent(tag)}&qNot=${encodeURIComponent(`${tag} kelas 0`)}`
      )
    ).toEqual(sorted(u.two, u.four));
  });

  test("does not contain keeps a unit whose searched column is empty", async () => {
    expect(
      await listed(
        `q=${encodeURIComponent(tag)}&qNot=${encodeURIComponent("rusak")}`
      )
    ).toEqual(sorted(u.two, u.three, u.four));
  });
});

describe("the filters that were already there", () => {
  test("active still filters", async () => {
    expect(await listed(`active=false&classId=${ids.cls[1]}`)).toEqual([
      u.four,
    ]);
  });
});

describe("the export", () => {
  test("answers with the rows the list does, for the same query", async () => {
    const query = `departmentIdNot=${ids.dept[0]}&classId=${ids.cls[1]}`;
    const response = await app.handle(
      new Request(`http://localhost/units/export?${query}`, {
        headers: { cookie: viewer },
      })
    );
    expect(response.status).toBe(200);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await response.arrayBuffer());
    const codes: string[] = [];
    wb.worksheets[0]!.eachRow((row, n) => {
      if (n > 1) codes.push(String(row.getCell(1).value));
    });
    const ours = new Set(Object.values(u));

    expect(codes.filter((c) => ours.has(c)).sort()).toEqual(
      await listed(query)
    );
    expect(codes.filter((c) => ours.has(c)).sort()).toEqual(
      sorted(u.two, u.four)
    );
  });
});
