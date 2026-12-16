/**
 * The catalogue list read: paged in the register's dialect, searched per
 * catalogue, filtered by Status, and exported as what the screen shows
 * (ADR-0012, ADR-0013). Needs the dev Postgres and Redis:
 *   bun --env-file=.env test src/modules/master/test/index.paging.test.ts
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Elysia } from "elysia";
import ExcelJS from "exceljs";
import { inArray } from "drizzle-orm";
import type { AnyPgColumn, PgTable } from "drizzle-orm/pg-core";

import { createSession, SESSION_COOKIE } from "../../auth/service";
import { db, schema } from "../../../db/index";
import { redis } from "../../../libs/redis";
import { masterRoutes } from "../index";

const app = new Elysia().use(masterRoutes);
const uid = () => crypto.randomUUID().slice(0, 8);
const tag = `ZZPage${uid()}`;

type Page = {
  rows: Record<string, unknown>[];
  total: number;
  page: number;
  pageSize: number;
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
const list = async (path: string) => (await (await get(path)).json()) as Page;
const names = (page: Page) => page.rows.map((r) => r.name as string);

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
    const page = await list(`/master/mess?q=${tag}`);
    expect(page.page).toBe(1);
    expect(page.pageSize).toBe(10);
    expect(page.total).toBe(12);
    expect(page.rows).toHaveLength(10);
  });

  test("a bare read is bounded: never the whole catalogue", async () => {
    const page = await list("/master/mess");
    expect(page.rows.length).toBeLessThanOrEqual(10);
    expect(page.pageSize).toBe(10);
  });

  test("honours page and pageSize, and the last page is short", async () => {
    const second = await list(`/master/mess?q=${tag}&page=2`);
    expect(second.rows).toHaveLength(2);
    const small = await list(`/master/mess?q=${tag}&pageSize=5&page=3`);
    expect(small.rows).toHaveLength(2);
    expect(small.pageSize).toBe(5);
  });

  test("a page past the end is empty with the true total", async () => {
    const page = await list(`/master/mess?q=${tag}&page=9`);
    expect(page.rows).toEqual([]);
    expect(page.total).toBe(12);
    expect(page.page).toBe(9);
  });

  test("pages never overlap", async () => {
    const a = await list(`/master/mess?q=${tag}&pageSize=5&page=1`);
    const b = await list(`/master/mess?q=${tag}&pageSize=5&page=2`);
    const c = await list(`/master/mess?q=${tag}&pageSize=5&page=3`);
    const all = [...names(a), ...names(b), ...names(c)];
    expect(new Set(all).size).toBe(12);
  });

  test("the removed active flag is ignored, not an unbounded mode", async () => {
    const page = await list(`/master/mess?q=${tag}&active=false`);
    expect(page.total).toBe(12);
    expect(page.rows).toHaveLength(10);
  });

  test("rows carry the parents' names", async () => {
    const dept = await list(`/master/departemen?q=${tag}`);
    expect(dept.rows[0]!.companyName).toBe(`${tag} Perkasa`);
    const pos = await list(`/master/jabatan?q=${tag}`);
    expect(pos.rows[0]!.departmentName).toBe(`${tag} Dept`);
    expect(pos.rows[0]!.companyCode).toBe(`ZC${tag.slice(-5)}`);
  });
});

describe("search reach", () => {
  test("Perusahaan matches name and code, not description", async () => {
    const code = `ZC${tag.slice(-5)}`;
    expect((await list(`/master/perusahaan?q=${code}`)).total).toBe(1);
    expect(
      (await list(`/master/perusahaan?q=${tag.toLowerCase()}`)).total
    ).toBe(1);
    expect((await list(`/master/perusahaan?q=${tag}deskripsi`)).total).toBe(0);
  });

  test("Kelas Unit matches its code, not its description", async () => {
    expect((await list(`/master/kelas-unit?q=${tag}-KLS`)).total).toBe(1);
    expect((await list(`/master/kelas-unit?q=${tag}uraian`)).total).toBe(0);
  });

  test("a name catalogue matches its name, and % means itself", async () => {
    expect((await list(`/master/jabatan?q=${tag} Posisi`)).total).toBe(1);
    expect((await list(`/master/mess?q=%25`)).rows.length).toBe(0);
  });
});

describe("the Status filter", () => {
  test("in.inactive and its negation", async () => {
    const off = await list(`/master/mess?q=${tag}&status=in.inactive`);
    expect(off.total).toBe(2);
    expect(off.rows.every((r) => r.active === false)).toBe(true);
    const notOff = await list(`/master/mess?q=${tag}&status=notin.inactive`);
    expect(notOff.total).toBe(10);
    const on = await list(`/master/mess?q=${tag}&status=in.active`);
    expect(on.total).toBe(10);
  });

  test("inactive entries are last in the unfiltered list", async () => {
    const page = await list(`/master/mess?q=${tag}&pageSize=25`);
    expect(page.rows.map((r) => r.active)).toEqual([
      ...Array(10).fill(true),
      false,
      false,
    ]);
  });

  test("malformed and unknown parameters are ignored", async () => {
    for (const q of [
      "status=bogus",
      "status=in.nonsense",
      "status=in.",
      "status=",
      "color=blue",
      "department=in.x",
    ])
      expect((await list(`/master/mess?q=${tag}&${q}`)).total).toBe(12);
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
    expect(await exported(`q=${tag}`)).toHaveLength(12);
    expect(await exported(`q=${tag}&status=in.inactive`)).toHaveLength(2);
    expect(await exported(`q=${tag}&status=in.active&page=2`)).toHaveLength(10);
  });
});
