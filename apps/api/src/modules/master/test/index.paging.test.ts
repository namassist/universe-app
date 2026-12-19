/**
 * The catalogue list read: paged, searched per catalogue, filtered by Status,
 * sorted, and exported as what the screen shows (ADR-0012, ADR-0013). Needs the
 * test Postgres and Redis:
 *   bun test src/modules/master/test/index.paging.test.ts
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
const tag = `ZZPage${uid()}`;

type Page = {
  data: Record<string, unknown>[];
  meta: { page: number; limit: number; totalCount: number };
};

let cookie = "";
let userId = "";
let roleId = "";
const made = {
  mess: [] as string[],
  companies: [] as string[],
  departments: [] as string[],
  positions: [] as string[],
  classes: [] as string[],
};

const get = (path: string) =>
  app.handle(new Request(`http://localhost${path}`, { headers: { cookie } }));
/** A list read's page, out of its envelope. */
const list = async (path: string): Promise<Page> => {
  const res = await get(path);
  expect(res.status).toBe(200);
  return ((await res.json()) as { data: Page }).data;
};
const names = (page: Page) => page.data.map((r) => r.name as string);

beforeAll(async () => {
  if (redis.status === "end") await redis.connect();
  const [role] = await db
    .insert(schema.roles)
    .values({ slug: `zz-page-${uid()}`, name: tag, scope: "all" })
    .returning({ id: schema.roles.id });
  roleId = role!.id;
  await db
    .insert(schema.rolePermissions)
    .values(
      ["mess", "perusahaan", "departemen", "jabatan", "kelas-unit"].map(
        (menuSlug) => ({ roleId, menuSlug, mode: "manage" as const })
      )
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

  // Twelve mess, the last two inactive.
  const mess = await db
    .insert(schema.mess)
    .values(
      Array.from({ length: 12 }, (_, i) => ({
        name: `${tag} mess ${String(i).padStart(2, "0")}`,
        active: i < 10,
      }))
    )
    .returning({ id: schema.mess.id });
  made.mess.push(...mess.map((m) => m.id));

  const [company] = await db
    .insert(schema.companies)
    .values({
      name: `${tag} Perkasa`,
      code: `ZC${tag.slice(-5)}`,
      description: `${tag}deskripsi`,
    })
    .returning({ id: schema.companies.id });
  made.companies.push(company!.id);
  const [dept] = await db
    .insert(schema.departments)
    .values({ name: `${tag} Dept`, companyId: company!.id })
    .returning({ id: schema.departments.id });
  made.departments.push(dept!.id);
  const [position] = await db
    .insert(schema.positions)
    .values({ name: `${tag} Posisi`, departmentId: dept!.id })
    .returning({ id: schema.positions.id });
  made.positions.push(position!.id);
  const [klass] = await db
    .insert(schema.unitClasses)
    .values({ name: `${tag}-KLS`, description: `${tag}uraian` })
    .returning({ id: schema.unitClasses.id });
  made.classes.push(klass!.id);
});

afterAll(async () => {
  const del = async (table: { id: AnyPgColumn } & PgTable, ids: string[]) => {
    if (ids.length) await db.delete(table).where(inArray(table.id, ids));
  };
  await del(schema.positions, made.positions);
  await del(schema.departments, made.departments);
  await del(schema.companies, made.companies);
  await del(schema.mess, made.mess);
  await del(schema.unitClasses, made.classes);
  await del(schema.users, [userId]);
  await del(schema.roles, [roleId]);
});

describe("the paging contract", () => {
  test("answers the first default page with the true total", async () => {
    const res = await get(`/master/mess?search=${tag}`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { data: Page };
    expect(body).toMatchObject({ status: 200, success: true });
    const page = body.data;
    expect(page.meta.page).toBe(1);
    expect(page.meta.limit).toBe(10);
    expect(page.meta.totalCount).toBe(12);
    expect(page.data).toHaveLength(10);
  });

  test("a bare read is bounded: never the whole catalogue", async () => {
    const page = await list("/master/mess");
    expect(page.data.length).toBeLessThanOrEqual(10);
    expect(page.meta.limit).toBe(10);
  });

  test("honours page and perPage, and the last page is short", async () => {
    const second = await list(`/master/mess?search=${tag}&page=2`);
    expect(second.data).toHaveLength(2);
    const small = await list(`/master/mess?search=${tag}&perPage=5&page=3`);
    expect(small.data).toHaveLength(2);
    expect(small.meta.limit).toBe(5);
  });

  test("a page past the end is empty with the true total", async () => {
    const page = await list(`/master/mess?search=${tag}&page=9`);
    expect(page.data).toEqual([]);
    expect(page.meta.totalCount).toBe(12);
    expect(page.meta.page).toBe(9);
  });

  test("pages never overlap", async () => {
    const a = await list(`/master/mess?search=${tag}&perPage=5&page=1`);
    const b = await list(`/master/mess?search=${tag}&perPage=5&page=2`);
    const c = await list(`/master/mess?search=${tag}&perPage=5&page=3`);
    const all = [...names(a), ...names(b), ...names(c)];
    expect(new Set(all).size).toBe(12);
  });

  test("the removed active flag is ignored, not an unbounded mode", async () => {
    const page = await list(`/master/mess?search=${tag}&active=false`);
    expect(page.meta.totalCount).toBe(12);
    expect(page.data).toHaveLength(10);
  });

  test("rows carry the parents' names", async () => {
    const dept = await list(`/master/departemen?search=${tag}`);
    expect(dept.data[0]!.companyName).toBe(`${tag} Perkasa`);
    const pos = await list(`/master/jabatan?search=${tag}`);
    expect(pos.data[0]!.departmentName).toBe(`${tag} Dept`);
    expect(pos.data[0]!.companyCode).toBe(`ZC${tag.slice(-5)}`);
  });
});

describe("search reach", () => {
  test("Perusahaan matches name and code, not description", async () => {
    const code = `ZC${tag.slice(-5)}`;
    expect(
      (await list(`/master/perusahaan?search=${code}`)).meta.totalCount
    ).toBe(1);
    expect(
      (await list(`/master/perusahaan?search=${tag.toLowerCase()}`)).meta
        .totalCount
    ).toBe(1);
    expect(
      (await list(`/master/perusahaan?search=${tag}deskripsi`)).meta.totalCount
    ).toBe(0);
  });

  test("Kelas Unit matches its code, not its description", async () => {
    expect(
      (await list(`/master/kelas-unit?search=${tag}-KLS`)).meta.totalCount
    ).toBe(1);
    expect(
      (await list(`/master/kelas-unit?search=${tag}uraian`)).meta.totalCount
    ).toBe(0);
  });

  test("a name catalogue matches its name, and % means itself", async () => {
    expect(
      (await list(`/master/jabatan?search=${tag} Posisi`)).meta.totalCount
    ).toBe(1);
    expect((await list(`/master/mess?search=%25`)).data.length).toBe(0);
  });
});

describe("the Status filter", () => {
  test("in.inactive and its negation", async () => {
    const off = await list(
      `/master/mess?search=${tag}&filter[status]=in.inactive`
    );
    expect(off.meta.totalCount).toBe(2);
    expect(off.data.every((r) => r.active === false)).toBe(true);
    const notOff = await list(
      `/master/mess?search=${tag}&filter[status]=notin.inactive`
    );
    expect(notOff.meta.totalCount).toBe(10);
    const on = await list(
      `/master/mess?search=${tag}&filter[status]=in.active`
    );
    expect(on.meta.totalCount).toBe(10);
  });

  test("inactive entries are last in the unfiltered list", async () => {
    const page = await list(`/master/mess?search=${tag}&perPage=25`);
    expect(page.data.map((r) => r.active)).toEqual([
      ...Array(10).fill(true),
      false,
      false,
    ]);
  });

  test("a filter the catalogue does not have is a 400 naming it", async () => {
    for (const key of ["color", "department", "description"]) {
      const res = await get(`/master/mess?filter[${key}]=in.x`);
      expect(res.status).toBe(400);
      expect(await res.json()).toMatchObject({
        success: false,
        code: "filter_unknown",
        errors: [{ field: `filter[${key}]` }],
      });
    }
  });

  test("a value that cannot be read is a 400", async () => {
    for (const value of ["bogus", "in.nonsense", "in.", ""]) {
      const res = await get(`/master/mess?filter[status]=${value}`);
      expect(res.status).toBe(400);
      expect(await res.json()).toMatchObject({
        code: "filter_invalid",
        errors: [{ field: "filter[status]" }],
      });
    }
  });
});

describe("the sort", () => {
  test("by name, either way, whatever the status", async () => {
    const path = `/master/mess?search=${tag}&perPage=25&sort=name`;
    const up = names(await list(`${path}&sortDirection=asc`));
    const sorted = Array.from(
      { length: 12 },
      (_, i) => `${tag} mess ${String(i).padStart(2, "0")}`
    );
    expect(up).toEqual(sorted);
    const down = names(await list(`${path}&sortDirection=desc`));
    expect(down).toEqual([...sorted].reverse());
  });

  test("one the list does not offer is a 422", async () => {
    for (const query of ["sort=code", "sortDirection=up"]) {
      const res = await get(`/master/mess?${query}`);
      expect(res.status).toBe(422);
      expect(await res.json()).toMatchObject({ code: "validation_failed" });
    }
  });
});

describe("export follows the search and Status", () => {
  async function exported(query: string) {
    const res = await get(`/master/mess/export?${query}`);
    expect(res.status).toBe(200);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await res.arrayBuffer());
    const ws = wb.worksheets[0]!;
    const out: string[] = [];
    ws.eachRow((row, i) => {
      if (i > 1) out.push(String(row.getCell(1).value));
    });
    return out;
  }

  test("only the matching set", async () => {
    expect(await exported(`search=${tag}`)).toHaveLength(12);
    expect(
      await exported(`search=${tag}&filter[status]=in.inactive`)
    ).toHaveLength(2);
    expect(
      await exported(`search=${tag}&filter[status]=in.active&page=2`)
    ).toHaveLength(10);
  });
});
