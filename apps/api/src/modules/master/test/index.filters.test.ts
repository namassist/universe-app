/**
 * The catalogues' remaining filter fields (ADR-0013): Deskripsi, Perusahaan,
 * Departemen, Alokasi Fleet and Jenis Alat, each with its negation, combined
 * with AND, and followed by the export. Needs the dev Postgres and Redis:
 *   bun --env-file=.env test src/modules/master/test/index.filters.test.ts
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Elysia } from "elysia";
import ExcelJS from "exceljs";
import { inArray } from "drizzle-orm";
import type { AnyPgColumn, PgTable } from "drizzle-orm/pg-core";

import { createSession, SESSION_COOKIE } from "../../auth/service";
import { db, schema } from "../../../db/index";
import { redis } from "../../../libs/redis";
import { errorHandler } from "../../../plugins/error-handler";
import { MasterModule } from "../index";

const app = new Elysia().use(errorHandler).use(MasterModule);
const uid = () => crypto.randomUUID().slice(0, 8);
const tag = `ZZFilt${uid()}`;

type Page = {
  data: Record<string, unknown>[];
  meta: { totalCount: number };
};

let cookie = "";
let userId = "";
let roleId = "";
const ids = {
  companies: [] as string[],
  departments: [] as string[],
  positions: [] as string[],
  types: [] as string[],
};
const c = {} as Record<"a" | "b", string>;
const d = {} as Record<"a1" | "a2" | "b1", string>;

const get = (path: string) =>
  app.handle(new Request(`http://localhost${path}`, { headers: { cookie } }));
/** A list read's page, out of its envelope. */
const list = async (path: string): Promise<Page> => {
  const res = await get(path);
  expect(res.status).toBe(200);
  return ((await res.json()) as { data: Page }).data;
};
/** A read the list refuses with a 400 on that filter. */
const refused = async (path: string, code: string, field: string) => {
  const res = await get(path);
  expect(res.status).toBe(400);
  expect(await res.json()).toMatchObject({ code, errors: [{ field }] });
};
const names = (page: Page) => page.data.map((r) => r.name as string).sort();
const q = encodeURIComponent(tag);

beforeAll(async () => {
  if (redis.status === "end") await redis.connect();
  const [role] = await db
    .insert(schema.roles)
    .values({ slug: `zz-filt-${uid()}`, name: tag, scope: "all" })
    .returning({ id: schema.roles.id });
  roleId = role!.id;
  await db.insert(schema.rolePermissions).values(
    ["perusahaan", "departemen", "jabatan", "jenis-unit"].map((menuSlug) => ({
      roleId,
      menuSlug,
      mode: "manage" as const,
    }))
  );
  const [user] = await db
    .insert(schema.users)
    .values({
      email: `zz-${uid()}@uji.local`,
      name: tag,
      passwordHash: "x",
      roleId,
      mustChangePassword: false,
    })
    .returning({ id: schema.users.id });
  userId = user!.id;
  const session = await createSession("user", userId, "cookie");
  cookie = `${SESSION_COOKIE}=${session.id}`;

  const companies = await db
    .insert(schema.companies)
    .values([
      {
        name: `${tag} A`,
        code: `ZA${tag.slice(-5)}`,
        description: "tambang batubara",
      },
      {
        name: `${tag} B`,
        code: `ZB${tag.slice(-5)}`,
        description: "kontraktor",
      },
    ])
    .returning({ id: schema.companies.id, name: schema.companies.name });
  c.a = companies.find((x) => x.name.endsWith(" A"))!.id;
  c.b = companies.find((x) => x.name.endsWith(" B"))!.id;
  ids.companies.push(c.a, c.b);

  const depts = await db
    .insert(schema.departments)
    .values([
      { name: `${tag} a1`, companyId: c.a, description: "produksi" },
      { name: `${tag} a2`, companyId: c.a, description: "logistik" },
      { name: `${tag} b1`, companyId: c.b, description: "produksi" },
    ])
    .returning({ id: schema.departments.id, name: schema.departments.name });
  for (const k of ["a1", "a2", "b1"] as const)
    d[k] = depts.find((x) => x.name.endsWith(` ${k}`))!.id;
  ids.departments.push(d.a1, d.a2, d.b1);

  const positions = await db
    .insert(schema.positions)
    .values([
      {
        name: `${tag} p1`,
        departmentId: d.a1,
        description: "operator",
        fleetAllocation: true,
      },
      {
        name: `${tag} p2`,
        departmentId: d.a2,
        description: "staf",
        fleetAllocation: false,
      },
      {
        name: `${tag} p3`,
        departmentId: d.b1,
        description: "operator",
        fleetAllocation: true,
      },
    ])
    .returning({ id: schema.positions.id });
  ids.positions.push(...positions.map((p) => p.id));

  const types = await db
    .insert(schema.unitTypes)
    .values([
      { name: `${tag} t1`, kind: "excavator" },
      { name: `${tag} t2`, kind: "dozer" },
      { name: `${tag} t3`, kind: "excavator" },
    ])
    .returning({ id: schema.unitTypes.id });
  ids.types.push(...types.map((t) => t.id));
});

afterAll(async () => {
  const del = async (table: { id: AnyPgColumn } & PgTable, rows: string[]) => {
    if (rows.length) await db.delete(table).where(inArray(table.id, rows));
  };
  await del(schema.positions, ids.positions);
  await del(schema.departments, ids.departments);
  await del(schema.companies, ids.companies);
  await del(schema.unitTypes, ids.types);
  await del(schema.users, [userId]);
  await del(schema.roles, [roleId]);
});

describe("Deskripsi", () => {
  test("contains, does not contain and equals", async () => {
    const base = `/master/departemen?search=${q}`;
    expect(
      names(await list(`${base}&filter[description]=contains.PRODUK`))
    ).toEqual([`${tag} a1`, `${tag} b1`]);
    expect(
      names(await list(`${base}&filter[description]=notcontains.produk`))
    ).toEqual([`${tag} a2`]);
    expect(
      names(await list(`${base}&filter[description]=eq.LOGISTIK`))
    ).toEqual([`${tag} a2`]);
    expect(
      (await list(`${base}&filter[description]=eq.logis`)).meta.totalCount
    ).toBe(0);
  });

  test("a catalogue without the field refuses it", async () => {
    await refused(
      "/master/jenis-unit?filter[description]=eq.zzz",
      "filter_unknown",
      "filter[description]"
    );
  });

  test("Perusahaan and Jabatan read it too", async () => {
    expect(
      names(
        await list(
          `/master/perusahaan?search=${q}&filter[description]=contains.batu`
        )
      )
    ).toEqual([`${tag} A`]);
    expect(
      names(
        await list(
          `/master/jabatan?search=${q}&filter[description]=notcontains.oper`
        )
      )
    ).toEqual([`${tag} p2`]);
  });
});

describe("Perusahaan on Departemen", () => {
  test("any of and none of", async () => {
    const base = `/master/departemen?search=${q}`;
    expect(names(await list(`${base}&filter[company]=in.${c.a}`))).toEqual([
      `${tag} a1`,
      `${tag} a2`,
    ]);
    expect(names(await list(`${base}&filter[company]=notin.${c.a}`))).toEqual([
      `${tag} b1`,
    ]);
    expect(
      (await list(`${base}&filter[company]=in.${c.a},${c.b}`)).meta.totalCount
    ).toBe(3);
  });
});

describe("Jabatan filters", () => {
  const base = `/master/jabatan?search=${q}`;

  test("Departemen, any of and none of", async () => {
    expect(
      names(await list(`${base}&filter[department]=in.${d.a1},${d.b1}`))
    ).toEqual([`${tag} p1`, `${tag} p3`]);
    expect(
      names(await list(`${base}&filter[department]=notin.${d.a1}`))
    ).toEqual([`${tag} p2`, `${tag} p3`]);
  });

  test("Perusahaan through the department", async () => {
    expect(names(await list(`${base}&filter[company]=in.${c.a}`))).toEqual([
      `${tag} p1`,
      `${tag} p2`,
    ]);
    expect(names(await list(`${base}&filter[company]=notin.${c.a}`))).toEqual([
      `${tag} p3`,
    ]);
  });

  test("Alokasi Fleet, yes and no", async () => {
    expect(names(await list(`${base}&filter[fleet]=in.yes`))).toEqual([
      `${tag} p1`,
      `${tag} p3`,
    ]);
    expect(names(await list(`${base}&filter[fleet]=in.no`))).toEqual([
      `${tag} p2`,
    ]);
    expect(names(await list(`${base}&filter[fleet]=notin.yes`))).toEqual([
      `${tag} p2`,
    ]);
  });

  test("two fields combine with AND", async () => {
    expect(
      names(
        await list(`${base}&filter[company]=in.${c.a}&filter[fleet]=in.yes`)
      )
    ).toEqual([`${tag} p1`]);
    expect(
      names(
        await list(
          `${base}&filter[department]=in.${d.a1}&filter[description]=notcontains.oper`
        )
      )
    ).toEqual([]);
  });
});

describe("Jenis Alat on Jenis Unit", () => {
  test("any of and none of", async () => {
    const base = `/master/jenis-unit?search=${q}`;
    expect(names(await list(`${base}&filter[unitKind]=in.excavator`))).toEqual([
      `${tag} t1`,
      `${tag} t3`,
    ]);
    expect(
      names(await list(`${base}&filter[unitKind]=notin.excavator`))
    ).toEqual([`${tag} t2`]);
  });

  test("an unknown kind is refused", async () => {
    await refused(
      "/master/jenis-unit?filter[unitKind]=in.nope",
      "filter_invalid",
      "filter[unitKind]"
    );
  });
});

describe("export follows every field", () => {
  test("Departemen filtered by Perusahaan and Deskripsi", async () => {
    const res = await get(
      `/master/departemen/export?search=${q}&filter[company]=in.${c.a}&filter[description]=contains.log`
    );
    expect(res.status).toBe(200);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await res.arrayBuffer());
    const out: string[] = [];
    wb.worksheets[0]!.eachRow((row, i) => {
      if (i > 1) out.push(String(row.getCell(2).value));
    });
    expect(out.join("|")).toContain(`${tag} a2`);
    expect(out.join("|")).not.toContain(`${tag} a1`);
    expect(out.join("|")).not.toContain(`${tag} b1`);
  });
});
