/**
 * The account list's API (ADR-0012, ADR-0013): the paged read, its search and
 * Status filter, and the export that re-imports unchanged. The order and what
 * stamps an account are pinned in users-order.test.ts.
 *
 * Needs the dev Postgres and Redis:
 *   bun --env-file=.env test src/modules/auth/test/users-list.test.ts
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Elysia } from "elysia";
import { eq, inArray } from "drizzle-orm";
import ExcelJS from "exceljs";
import { ACCOUNT_IMPORT_COLUMNS } from "@universe/contracts";

import { invalidateUser } from "../principal";
import { createSession, SESSION_COOKIE } from "../session";
import { db, schema } from "../../../db/index";
import { redis } from "../../../libs/redis";
import { usersRoutes } from "../users";

const app = new Elysia().use(usersRoutes);

const uid = () => crypto.randomUUID().slice(0, 8);
const tag = `ZZ Daftar Akun ${uid()}`;
const nikOf = () =>
  `9907${uid().replace(/\D/g, "").padEnd(5, "0").slice(0, 5)}`;

const made = {
  roles: [] as string[],
  users: [] as string[],
  employees: [] as string[],
};
const org = { company: "", department: "", position: "" };
let adminRole = "";
let viewRole = "";
let noGrantRole = "";
let roleA = "";
let roleB = "";
const cookies = { admin: "", viewer: "", nobody: "" };

type Row = {
  id: string;
  email: string | null;
  nik: string | null;
  name: string;
  active: boolean;
  roles: { id: string; name: string }[];
};
type Page = { rows: Row[]; total: number; page: number; pageSize: number };

const send = (path: string, cookie = cookies.admin) =>
  app.handle(new Request(`http://localhost${path}`, { headers: { cookie } }));

const list = async (query: string, cookie = cookies.admin) => {
  const res = await send(`/users?${query}`, cookie);
  expect(res.status).toBe(200);
  return (await res.json()) as Page;
};

/** This test's own accounts, as the list returns them for `extra`. */
const mine = async (extra = "") =>
  (await list(`q=${encodeURIComponent(tag)}&pageSize=100${extra}`)).rows;

const mail = () => `zz-daftar-${uid()}@uji.local`;
const LONG_AGO = new Date("2020-01-01T00:00:00Z");

async function role(name: string) {
  const [row] = await db
    .insert(schema.roles)
    .values({
      slug: `zz-daftar-${uid()}`,
      name: `${tag} ${name}`,
      scope: "all",
    })
    .returning({ id: schema.roles.id });
  made.roles.push(row!.id);
  return row!.id;
}

async function account(over: Partial<typeof schema.users.$inferInsert> = {}) {
  const [row] = await db
    .insert(schema.users)
    .values({
      email: mail(),
      name: `${tag} akun`,
      passwordHash: "untouched",
      mustChangePassword: false,
      roleId: roleA,
      createdAt: LONG_AGO,
      updatedAt: LONG_AGO,
      ...over,
    })
    .returning({ id: schema.users.id });
  made.users.push(row!.id);
  return row!.id;
}

async function employee(nik: string) {
  const [row] = await db
    .insert(schema.employees)
    .values({
      nik,
      name: `${tag} ${nik}`,
      companyId: org.company,
      departmentId: org.department,
      positionId: org.position,
      status: "aktif",
    })
    .returning({ id: schema.employees.id });
  made.employees.push(row!.id);
  return nik;
}

async function login(roleId: string) {
  const id = await account({ roleId, updatedAt: undefined });
  return `${SESSION_COOKIE}=${(await createSession("user", id, "cookie")).id}`;
}

beforeAll(async () => {
  if (redis.status === "end") await redis.connect();
  const [company] = await db
    .insert(schema.companies)
    .values({ name: `${tag} PT`, code: `ZD${uid().slice(0, 4)}` })
    .returning({ id: schema.companies.id });
  org.company = company!.id;
  const [department] = await db
    .insert(schema.departments)
    .values({ name: `${tag} Dept`, companyId: org.company })
    .returning({ id: schema.departments.id });
  org.department = department!.id;
  const [position] = await db
    .insert(schema.positions)
    .values({ name: `${tag} Pos`, departmentId: org.department })
    .returning({ id: schema.positions.id });
  org.position = position!.id;

  adminRole = await role("Admin");
  viewRole = await role("Lihat");
  noGrantRole = await role("Tanpa");
  roleA = await role("A");
  roleB = await role("B");
  await db.insert(schema.rolePermissions).values([
    { roleId: adminRole, menuSlug: "users", mode: "manage" },
    { roleId: viewRole, menuSlug: "users", mode: "view" },
    { roleId: noGrantRole, menuSlug: "dashboard", mode: "view" },
  ]);
  cookies.admin = await login(adminRole);
  cookies.viewer = await login(viewRole);
  cookies.nobody = await login(noGrantRole);
});

afterAll(async () => {
  await Promise.all(made.users.map(invalidateUser));
  if (made.users.length)
    await db.delete(schema.users).where(inArray(schema.users.id, made.users));
  if (made.employees.length)
    await db
      .delete(schema.employees)
      .where(inArray(schema.employees.id, made.employees));
  await db
    .delete(schema.positions)
    .where(eq(schema.positions.id, org.position));
  await db
    .delete(schema.departments)
    .where(eq(schema.departments.id, org.department));
  await db.delete(schema.companies).where(eq(schema.companies.id, org.company));
  if (made.roles.length)
    await db.delete(schema.roles).where(inArray(schema.roles.id, made.roles));
});

describe("the paged read", () => {
  const names: string[] = [];

  beforeAll(async () => {
    // Twelve more accounts, so the tag matches more than one default page.
    for (let i = 0; i < 12; i++) {
      const name = `${tag} paging ${String(i).padStart(2, "0")}`;
      names.push(name);
      await account({ name });
    }
  });

  test("answers rows, total, page and page size, 10 to a page by default", async () => {
    const first = await list(`q=${encodeURIComponent(`${tag} paging`)}`);
    expect(first.page).toBe(1);
    expect(first.pageSize).toBe(10);
    expect(first.total).toBe(12);
    expect(first.rows).toHaveLength(10);
    expect(first.rows[0]).toMatchObject({
      id: expect.any(String),
      roleName: expect.any(String),
      mustChangePassword: false,
      roles: [expect.objectContaining({ id: roleA })],
    });
  });

  test("a request with no parameters is the first page, never everything", async () => {
    const res = await list("");
    expect(res.page).toBe(1);
    expect(res.pageSize).toBe(10);
    expect(res.rows.length).toBeLessThanOrEqual(10);
  });

  test("the second page continues where the first stopped", async () => {
    const q = `q=${encodeURIComponent(`${tag} paging`)}`;
    const a = await list(`${q}&pageSize=5&page=1`);
    const b = await list(`${q}&pageSize=5&page=2`);
    const c = await list(`${q}&pageSize=5&page=3`);
    const ids = [...a.rows, ...b.rows, ...c.rows].map((r) => r.id);
    expect(new Set(ids).size).toBe(12);
    expect(c.rows).toHaveLength(2);
    expect(c.total).toBe(12);
  });

  test("a page past the end answers no rows and the true total", async () => {
    const res = await list(`q=${encodeURIComponent(`${tag} paging`)}&page=9`);
    expect(res.rows).toEqual([]);
    expect(res.total).toBe(12);
    expect(res.page).toBe(9);
  });

  test("an account can be listed with no grant beyond view, and is refused without one", async () => {
    expect((await list("", cookies.viewer)).page).toBe(1);
    expect((await send("/users", cookies.nobody)).status).toBe(403);
    expect((await send("/users", "")).status).toBe(401);
  });
});

describe("the search", () => {
  const nik = nikOf();
  const email = `zz-cari-${uid()}@Uji.Local`;
  let id = "";

  beforeAll(async () => {
    id = await account({ nik, email, name: `${tag} Bu_Dewi 100%` });
  });

  const found = async (q: string) =>
    (await list(`q=${encodeURIComponent(q)}`)).rows.map((r) => r.id);

  test("matches the email, the name and the NIK", async () => {
    expect(await found(email.slice(0, 12))).toContain(id);
    expect(await found("bu_dewi")).toContain(id);
    expect(await found(nik)).toEqual([id]);
  });

  test("ignores case", async () => {
    expect(await found(email.toUpperCase())).toEqual([id]);
    expect(await found(`${tag} BU_DEWI`.toLowerCase())).toEqual([id]);
  });

  test("reads % and _ as themselves", async () => {
    expect(await found("100%")).toContain(id);
    expect(await found(`${tag} Bu%Dewi`)).toEqual([]);
    expect(await found(`${tag} Bu_Dewi`)).toEqual([id]);
    expect(await found(`${tag} BuXDewi`)).toEqual([]);
  });

  test("a blank search narrows nothing", async () => {
    const all = await list("");
    expect((await list("q=%20%20")).total).toBe(all.total);
  });
});

describe("the Status filter", () => {
  let on = "";
  let off = "";

  beforeAll(async () => {
    on = await account({ name: `${tag} status on`, active: true });
    off = await account({ name: `${tag} status off`, active: false });
  });

  const ids = async (status: string) =>
    (await mine(status ? `&status=${encodeURIComponent(status)}` : ""))
      .map((r) => r.id)
      .filter((id) => [on, off].includes(id));

  test("any of active or inactive", async () => {
    expect(await ids("in.active")).toEqual([on]);
    expect(await ids("in.inactive")).toEqual([off]);
    expect((await ids("in.active,inactive")).sort()).toEqual([on, off].sort());
  });

  test("none of active is the switched-off accounts, and the reverse", async () => {
    expect(await ids("notin.active")).toEqual([off]);
    expect(await ids("notin.inactive")).toEqual([on]);
    expect(await ids("notin.active,inactive")).toEqual([]);
  });

  test("the total counts the filtered set, not the table", async () => {
    const q = `q=${encodeURIComponent(`${tag} status`)}`;
    expect((await list(`${q}&status=in.active`)).total).toBe(1);
    expect((await list(`${q}&status=notin.active`)).total).toBe(1);
    expect((await list(q)).total).toBe(2);
  });

  test("a malformed or unknown parameter is ignored", async () => {
    const q = `q=${encodeURIComponent(`${tag} status`)}`;
    for (const bad of [
      "status=bogus",
      "status=in.bogus",
      "status=in.",
      "status=empty",
      "status=notempty",
      "status=contains.active",
      "role=in.x",
      "unknown=1",
    ]) {
      const res = await send(`/users?${q}&${bad}`);
      expect(res.status, bad).toBe(200);
      expect(((await res.json()) as Page).total, bad).toBe(2);
    }
  });
});

describe("the Role filter", () => {
  let roleC = "";
  let defaultOnly = "";
  let extraOnly = "";
  let both = "";
  let neither = "";

  beforeAll(async () => {
    roleC = await role("C");
    // Holds A as its default and nothing else.
    defaultOnly = await account({ name: `${tag} rl default`, roleId: roleA });
    // Default C, extra A.
    extraOnly = await account({ name: `${tag} rl extra`, roleId: roleC });
    // Default A, extras B and C.
    both = await account({ name: `${tag} rl both`, roleId: roleA });
    // Default C only.
    neither = await account({ name: `${tag} rl neither`, roleId: roleC });
    await db.insert(schema.userRoles).values([
      { userId: extraOnly, roleId: roleA },
      { userId: both, roleId: roleB },
      { userId: both, roleId: roleC },
    ]);
  });

  const mineIds = [
    () => defaultOnly,
    () => extraOnly,
    () => both,
    () => neither,
  ];
  const ids = async (role: string) =>
    (await mine(`&role=${encodeURIComponent(role)}`))
      .map((r) => r.id)
      .filter((id) => mineIds.some((get) => get() === id))
      .sort();
  const sorted = (...list: string[]) => list.sort();

  test("has any of counts the default and the extra roles", async () => {
    expect(await ids(`any.${roleA}`)).toEqual(
      sorted(defaultOnly, extraOnly, both)
    );
    expect(await ids(`any.${roleB}`)).toEqual([both]);
    expect(await ids(`any.${roleB},${roleC}`)).toEqual(
      sorted(extraOnly, both, neither)
    );
  });

  test("an account whose default is the only match is found", async () => {
    expect(await ids(`any.${roleA}`)).toContain(defaultOnly);
    expect(await ids(`all.${roleA}`)).toContain(defaultOnly);
  });

  test("has all of needs every listed role, default or extra", async () => {
    expect(await ids(`all.${roleA},${roleC}`)).toEqual(sorted(extraOnly, both));
    expect(await ids(`all.${roleA},${roleB},${roleC}`)).toEqual([both]);
    expect(await ids(`all.${roleB},${roleC}`)).toEqual([both]);
  });

  test("a role listed twice is counted once", async () => {
    expect(await ids(`all.${roleA},${roleA}`)).toEqual(
      sorted(defaultOnly, extraOnly, both)
    );
  });

  test("has none of excludes an account holding any listed role, extras too", async () => {
    expect(await ids(`none.${roleA}`)).toEqual([neither]);
    expect(await ids(`none.${roleB}`)).toEqual(
      sorted(defaultOnly, extraOnly, neither)
    );
    expect(await ids(`none.${roleA},${roleC}`)).toEqual([]);
  });

  test("the total counts accounts, not role rows", async () => {
    const q = `q=${encodeURIComponent(`${tag} rl`)}`;
    expect((await list(q)).total).toBe(4);
    expect((await list(`${q}&role=any.${roleA},${roleB},${roleC}`)).total).toBe(
      4
    );
    expect((await list(`${q}&role=all.${roleB},${roleC}`)).total).toBe(1);
  });

  test("a malformed filter, an id that is not a uuid, or empty is ignored", async () => {
    const q = `q=${encodeURIComponent(`${tag} rl`)}`;
    for (const bad of [
      "role=bogus",
      "role=any.",
      "role=any.not-a-uuid",
      `role=all.${roleA},not-a-uuid`,
      "role=empty",
      `role=in.${roleA}`,
    ]) {
      const res = await send(`/users?${q}&${bad}`);
      expect(res.status, bad).toBe(200);
      expect(((await res.json()) as Page).total, bad).toBe(4);
    }
  });

  test("the export follows it", async () => {
    const res = await send(
      `/users/export?q=${encodeURIComponent(`${tag} rl`)}&role=all.${roleB},${roleC}`
    );
    expect(res.status).toBe(200);
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(await res.arrayBuffer());
    const names = book.worksheets[0]!.getSheetValues()
      .slice(2)
      .map((r) => String((r as ExcelJS.CellValue[])[2]));
    expect(names).toEqual([`${tag} rl both`]);
  });
});

describe("the Password filter", () => {
  let must = "";
  let changed = "";

  beforeAll(async () => {
    must = await account({ name: `${tag} pw must`, mustChangePassword: true });
    changed = await account({
      name: `${tag} pw changed`,
      mustChangePassword: false,
    });
  });

  const q = () => `q=${encodeURIComponent(`${tag} pw`)}`;
  const ids = async (filter: string) =>
    (await list(`${q()}&password=${encodeURIComponent(filter)}`)).rows.map(
      (r) => r.id
    );

  test("Harus ganti and Sudah diganti", async () => {
    expect(await ids("in.mustChange")).toEqual([must]);
    expect(await ids("in.changed")).toEqual([changed]);
    expect((await ids("in.mustChange,changed")).sort()).toEqual(
      [must, changed].sort()
    );
  });

  test("none of one is the other", async () => {
    expect(await ids("notin.mustChange")).toEqual([changed]);
    expect(await ids("notin.changed")).toEqual([must]);
    expect(await ids("notin.mustChange,changed")).toEqual([]);
  });

  test("a malformed or unknown value is ignored", async () => {
    for (const bad of ["bogus", "in.bogus", "in.", "empty", "contains.changed"])
      expect((await list(`${q()}&password=${bad}`)).total, bad).toBe(2);
  });

  test("the export follows it", async () => {
    const res = await send(`/users/export?${q()}&password=in.mustChange`);
    expect(res.status).toBe(200);
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(await res.arrayBuffer());
    expect(book.worksheets[0]!.rowCount).toBe(2);
  });
});

describe("the Role default filter", () => {
  let onA = "";
  let onB = "";
  let extraB = "";

  beforeAll(async () => {
    onA = await account({ name: `${tag} df a`, roleId: roleA });
    onB = await account({ name: `${tag} df b`, roleId: roleB });
    // Holds B only as an extra: not a default match for B.
    extraB = await account({ name: `${tag} df extra`, roleId: roleA });
    await db.insert(schema.userRoles).values({ userId: extraB, roleId: roleB });
  });

  const q = () => `q=${encodeURIComponent(`${tag} df`)}`;
  const ids = async (filter: string) =>
    (await list(`${q()}&defaultRole=${encodeURIComponent(filter)}`)).rows
      .map((r) => r.id)
      .sort();

  test("any of reads the default role only, never an extra", async () => {
    expect(await ids(`in.${roleB}`)).toEqual([onB]);
    expect(await ids(`in.${roleA}`)).toEqual([onA, extraB].sort());
    expect(await ids(`in.${roleA},${roleB}`)).toEqual(
      [onA, onB, extraB].sort()
    );
  });

  test("none of keeps the accounts whose default is another role", async () => {
    expect(await ids(`notin.${roleA}`)).toEqual([onB]);
    expect(await ids(`notin.${roleB}`)).toEqual([onA, extraB].sort());
  });

  test("empty and a malformed id are ignored: every account has a default", async () => {
    for (const bad of [
      "empty",
      "notempty",
      "in.not-a-uuid",
      "bogus",
      "in.",
      `all.${roleA}`,
    ])
      expect(
        (await list(`${q()}&defaultRole=${encodeURIComponent(bad)}`)).total,
        bad
      ).toBe(3);
  });

  test("the export follows it", async () => {
    const res = await send(`/users/export?${q()}&defaultRole=in.${roleB}`);
    expect(res.status).toBe(200);
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(await res.arrayBuffer());
    expect(book.worksheets[0]!.rowCount).toBe(2);
  });
});

describe("filters combine with AND", () => {
  test("Role, Status and Password narrow together", async () => {
    const name = `${tag} and`;
    const a = await account({
      name: `${name} 1`,
      active: false,
      mustChangePassword: true,
    });
    await account({
      name: `${name} 2`,
      active: true,
      mustChangePassword: true,
    });
    await account({
      name: `${name} 3`,
      active: false,
      mustChangePassword: false,
    });
    const res = await list(
      `q=${encodeURIComponent(name)}&role=any.${roleA}&status=in.inactive&password=in.mustChange`
    );
    expect(res.rows.map((r) => r.id)).toEqual([a]);
  });
});

describe("the export", () => {
  const cell = (v: ExcelJS.CellValue) => (v == null ? "" : String(v));
  let exportedActive = "";
  let exportedOff = "";
  let multi = "";

  async function sheet(query: string) {
    const res = await send(`/users/export?${query}`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe(
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    );
    const bytes = await res.arrayBuffer();
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(bytes);
    const ws = wb.worksheets[0]!;
    const header = (ws.getRow(1).values as ExcelJS.CellValue[])
      .slice(1)
      .map(cell);
    const rows: string[][] = [];
    for (let n = 2; n <= ws.rowCount; n++)
      rows.push(
        (ws.getRow(n).values as ExcelJS.CellValue[]).slice(1).map(cell)
      );
    return { bytes, header, rows };
  }

  beforeAll(async () => {
    const q = `${tag} export`;
    exportedActive = await account({
      name: `${q} aktif`,
      nik: await employee(nikOf()),
      email: mail(),
    });
    exportedOff = await account({
      name: `${q} mati`,
      nik: await employee(nikOf()),
      email: null,
      active: false,
    });
    multi = await account({
      name: `${q} banyak`,
      nik: await employee(nikOf()),
      email: mail(),
      roleId: roleB,
    });
    await db.insert(schema.userRoles).values({ userId: multi, roleId: roleA });
  });

  const exportQuery = () => `q=${encodeURIComponent(`${tag} export`)}`;

  test("is exactly the import's columns, in the import's order", async () => {
    const { header } = await sheet(exportQuery());
    expect(header).toEqual([...ACCOUNT_IMPORT_COLUMNS]);
    expect(header).toEqual(["nik", "nama", "email", "role"]);
  });

  test("writes roles comma separated with the default first", async () => {
    const { rows } = await sheet(exportQuery());
    const row = rows.find((r) => r[1]!.endsWith("banyak"))!;
    expect(row[3]).toBe(`${tag} B, ${tag} A`);
  });

  test("follows the search and the Status filter, and never the paging", async () => {
    const all = await sheet(`${exportQuery()}&pageSize=1`);
    expect(all.rows).toHaveLength(3);

    const off = await sheet(`${exportQuery()}&status=in.inactive`);
    expect(off.rows.map((r) => r[1])).toEqual([`${tag} export mati`]);

    const on = await sheet(`${exportQuery()}&status=notin.inactive&page=2`);
    expect(on.rows).toHaveLength(2);

    const one = await sheet(`q=${encodeURIComponent(`${tag} export aktif`)}`);
    expect(one.rows).toHaveLength(1);
  });

  test("a file of the whole list passes the import's validation with no errors and no changes", async () => {
    const { bytes } = await sheet(exportQuery());
    const form = new FormData();
    form.append(
      "file",
      new File([bytes], "akun.xlsx", {
        type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      })
    );
    const res = await app.handle(
      new Request("http://localhost/users/import/validate", {
        method: "POST",
        headers: { cookie: cookies.admin },
        body: form,
      })
    );
    expect(res.status).toBe(200);
    const preview = (await res.json()) as {
      errorCount: number;
      newCount: number;
      updatedCount: number;
      rows: { kind: string; changes: unknown[] }[];
    };
    expect(preview.errorCount).toBe(0);
    expect(preview.newCount).toBe(0);
    expect(preview.updatedCount).toBe(3);
    expect(preview.rows.every((r) => r.changes.length === 0)).toBe(true);
  });

  test("needs view on the users menu", async () => {
    expect((await send("/users/export", cookies.viewer)).status).toBe(200);
    expect((await send("/users/export", cookies.nobody)).status).toBe(403);
    expect((await send("/users/export", "")).status).toBe(401);
    expect([exportedActive, exportedOff]).toHaveLength(2);
  });
});
