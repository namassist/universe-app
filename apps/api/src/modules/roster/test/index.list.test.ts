/**
 * Roster Data's list (spec #174, ticket #175): `GET /roster` paged by the
 * server with Departemen, Periode and Status, and `GET /roster/periods`.
 *
 *   bun --env-file=.env test src/modules/roster/test/index.list.test.ts
 *
 * Fixtures live in 1998, a year no real document covers, and every request
 * names that period so the production copy's documents never enter a count.
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Elysia } from "elysia";
import { eq, inArray } from "drizzle-orm";

import { createSession, SESSION_COOKIE } from "../../auth/service";
import { db, schema } from "../../../db/index";
import { redis } from "../../../libs/redis";
import { MasterModule } from "../../master/index";
import { rosterRoutes } from "../index";

const app = new Elysia().use(rosterRoutes).use(MasterModule);
const uid = () => crypto.randomUUID().slice(0, 8);
const tag = `ZZ RList ${uid()}`;

const MAR = "1998-03-01";
const FEB = "1998-02-01";
const JAN = "1998-01-01";
const OURS = "period=in.1998-01,1998-02,1998-03";

let companyId: string;
let deptA: string; // sorts first
let deptB: string;
let admin: string; // scope all, roster-data view
let clerk: string; // scope dept (A), roster-data view
let positionId: string;
let selfOnly: string; // scope all, roster-data view only, no master grant
const made = {
  users: [] as string[],
  roles: [] as string[],
  employees: [] as string[],
  docs: {} as Record<string, string>,
};

async function makeAccount(
  scope: "all" | "dept",
  nik?: string
): Promise<string> {
  const [role] = await db
    .insert(schema.roles)
    .values({ slug: `zz-rl-${uid()}`, name: tag, scope })
    .returning({ id: schema.roles.id });
  made.roles.push(role!.id);
  await db
    .insert(schema.rolePermissions)
    .values({ roleId: role!.id, menuSlug: "roster-data", mode: "view" });
  const [user] = await db
    .insert(schema.users)
    .values({
      email: `zz-rl-${uid()}@uji.local`,
      name: tag,
      passwordHash: "x",
      roleId: role!.id,
      nik: nik ?? null,
      mustChangePassword: false,
    })
    .returning({ id: schema.users.id });
  made.users.push(user!.id);
  return `${SESSION_COOKIE}=${(await createSession("user", user!.id, "cookie")).id}`;
}

async function makeDoc(
  key: string,
  departmentId: string,
  month: string,
  status: "aktif" | "arsip"
) {
  const [d] = await db
    .insert(schema.rosterDocuments)
    .values({
      departmentId,
      month,
      status,
      fileName: `${tag} ${key}.xlsx`,
      source: "unggul",
    })
    .returning({ id: schema.rosterDocuments.id });
  made.docs[key] = d!.id;
}

beforeAll(async () => {
  if (redis.status === "end") await redis.connect();
  const [company] = await db
    .insert(schema.companies)
    .values({ name: `${tag} PT`, code: `ZL${uid().slice(0, 4)}` })
    .returning({ id: schema.companies.id });
  companyId = company!.id;
  const depts = await db
    .insert(schema.departments)
    .values([
      { name: `${tag} A`, companyId },
      { name: `${tag} B`, companyId },
    ])
    .returning({ id: schema.departments.id, name: schema.departments.name });
  deptA = depts.find((d) => d.name.endsWith(" A"))!.id;
  deptB = depts.find((d) => d.name.endsWith(" B"))!.id;

  // B/Mar inserted first, so insertion order cannot pass the order test.
  await makeDoc("B-mar", deptB, MAR, "aktif");
  await makeDoc("A-mar", deptA, MAR, "aktif");
  await makeDoc("A-feb", deptA, FEB, "aktif");
  await makeDoc("B-feb", deptB, FEB, "arsip");
  await makeDoc("A-jan", deptA, JAN, "arsip");

  const [position] = await db
    .insert(schema.positions)
    .values({ name: `${tag} Op`, departmentId: deptA })
    .returning({ id: schema.positions.id });
  positionId = position!.id;
  const [emp] = await db
    .insert(schema.employees)
    .values({
      nik: `99${uid().slice(0, 6)}`,
      name: tag,
      companyId,
      departmentId: deptA,
      positionId,
      status: "aktif",
    })
    .returning({ id: schema.employees.id, nik: schema.employees.nik });
  made.employees.push(emp!.id);

  admin = await makeAccount("all");
  selfOnly = await makeAccount("all");
  clerk = await makeAccount("dept", emp!.nik);
});

afterAll(async () => {
  await db
    .delete(schema.rosterDocuments)
    .where(inArray(schema.rosterDocuments.id, Object.values(made.docs)));
  await db.delete(schema.users).where(inArray(schema.users.id, made.users));
  await db.delete(schema.roles).where(inArray(schema.roles.id, made.roles));
  await db
    .delete(schema.employees)
    .where(inArray(schema.employees.id, made.employees));
  await db.delete(schema.positions).where(eq(schema.positions.id, positionId));
  await db
    .delete(schema.departments)
    .where(inArray(schema.departments.id, [deptA, deptB]));
  await db.delete(schema.companies).where(eq(schema.companies.id, companyId));
});

type Page = {
  rows: { id: string; month: string; status: string; departmentId: string }[];
  total: number;
  page: number;
  pageSize: number;
};

const get = (path: string, cookie?: string) =>
  app.handle(
    new Request(
      `http://localhost${path}`,
      cookie ? { headers: { cookie } } : {}
    )
  );

async function list(query: string, cookie = admin): Promise<Page> {
  const res = await get(`/roster?${query}`, cookie);
  expect(res.status).toBe(200);
  return (await res.json()) as Page;
}

const keys = (p: Page) =>
  p.rows.map(
    (r) => Object.entries(made.docs).find(([, id]) => id === r.id)?.[0]
  );

describe("the paging contract", () => {
  test("answers rows, total, page and pageSize, ten to a page by default", async () => {
    const p = await list(OURS);
    expect(p.total).toBe(3);
    expect(p.page).toBe(1);
    expect(p.pageSize).toBe(10);
    expect(p.rows.length).toBe(3);
  });

  test("pages in the database: size and page cut the rows, the total stays", async () => {
    const p = await list(`${OURS}&status=all&pageSize=2&page=2`);
    expect(p.total).toBe(5);
    expect(p.rows.length).toBe(2);
    expect(p.page).toBe(2);
  });

  test("a page past the end is empty with the true total", async () => {
    const p = await list(`${OURS}&status=all&pageSize=2&page=9`);
    expect(p.rows).toEqual([]);
    expect(p.total).toBe(5);
  });

  test("has no unbounded mode: a page size beyond the cap is refused", async () => {
    const res = await get(`/roster?${OURS}&pageSize=100000`, admin);
    expect(res.status).toBe(422);
  });

  test("rows keep their fields", async () => {
    const p = await list(OURS);
    expect(Object.keys(p.rows[0]!)).toEqual(
      expect.arrayContaining([
        "id",
        "departmentName",
        "month",
        "fileName",
        "status",
        "employeeCount",
        "dayCount",
        "createdAt",
      ])
    );
  });
});

describe("order", () => {
  test("month newest first, then department A to Z", async () => {
    const p = await list(`${OURS}&status=all`);
    expect(keys(p)).toEqual(["A-mar", "B-mar", "A-feb", "B-feb", "A-jan"]);
  });
});

describe("Status", () => {
  test("defaults to Aktif", async () => {
    expect(keys(await list(OURS))).toEqual(["A-mar", "B-mar", "A-feb"]);
  });
  test("arsip", async () => {
    expect(keys(await list(`${OURS}&status=in.arsip`))).toEqual([
      "B-feb",
      "A-jan",
    ]);
  });
  test("none of aktif is arsip", async () => {
    expect(keys(await list(`${OURS}&status=notin.aktif`))).toEqual([
      "B-feb",
      "A-jan",
    ]);
  });
  test("all is every status", async () => {
    expect((await list(`${OURS}&status=all`)).total).toBe(5);
  });
  test("a malformed value falls back to Aktif", async () => {
    expect((await list(`${OURS}&status=nonsense`)).total).toBe(3);
  });
});

describe("Departemen", () => {
  test("any of", async () => {
    const p = await list(`${OURS}&status=all&department=in.${deptB}`);
    expect(keys(p)).toEqual(["B-mar", "B-feb"]);
  });
  test("none of", async () => {
    const p = await list(`${OURS}&status=all&department=notin.${deptB}`);
    expect(keys(p)).toEqual(["A-mar", "A-feb", "A-jan"]);
  });
  test("an id that is not a uuid is ignored, not an error", async () => {
    const res = await get(`/roster?${OURS}&department=in.nope`, admin);
    expect(res.status).toBe(200);
  });
});

describe("Periode", () => {
  test("any of", async () => {
    const p = await list(
      `period=in.1998-02&status=all&department=in.${deptA},${deptB}`
    );
    expect(keys(p)).toEqual(["A-feb", "B-feb"]);
  });
  test("none of", async () => {
    const p = await list(
      `period=notin.1998-02,1998-03&status=all&department=in.${deptA},${deptB}`
    );
    expect(keys(p)).toEqual(["A-jan"]);
  });
  test("a value that is not a month is ignored", async () => {
    const res = await get(`/roster?period=in.1998-13`, admin);
    expect(res.status).toBe(200);
  });
});

describe("GET /roster/periods", () => {
  test("lists the months with a document, any status, newest first", async () => {
    const res = await get("/roster/periods", admin);
    expect(res.status).toBe(200);
    const months = ((await res.json()) as { month: string }[]).map(
      (m) => m.month
    );
    const ours = months.filter((m) => m.startsWith("1998-"));
    expect(ours).toEqual(["1998-03", "1998-02", "1998-01"]);
    expect(months).toEqual([...months].sort().reverse());
    expect(new Set(months).size).toBe(months.length);
  });
  test("a department-scoped account sees only its department's months", async () => {
    const res = await get("/roster/periods", clerk);
    const months = ((await res.json()) as { month: string }[])
      .map((m) => m.month)
      .filter((m) => m.startsWith("1998-"));
    // Department A holds Mar, Feb and Jan (archived); B's Feb is also A's Feb.
    expect(months).toEqual(["1998-03", "1998-02", "1998-01"]);
  });
  test("no session is 401", async () => {
    expect((await get("/roster/periods")).status).toBe(401);
  });
});

describe("scope", () => {
  test("a department-scoped account sees its department's documents in the page and the total", async () => {
    const p = await list(`${OURS}&status=all`, clerk);
    expect(keys(p)).toEqual(["A-mar", "A-feb", "A-jan"]);
    expect(p.total).toBe(3);
  });
  test("it cannot widen the scope with a Departemen filter", async () => {
    const p = await list(`${OURS}&status=all&department=in.${deptB}`, clerk);
    expect(p.total).toBe(0);
  });
  test("no session is 401", async () => {
    expect((await get("/roster")).status).toBe(401);
  });
});

describe("Departemen choices under roster-data view alone", () => {
  test("the catalogue's options open with that grant", async () => {
    const res = await get("/master/departemen/options", selfOnly);
    expect(res.status).toBe(200);
    const { data } = (await res.json()) as { data: { id: string }[] };
    expect(data.some((r) => r.id === deptA)).toBe(true);
  });
  test("no other catalogue opens with it", async () => {
    // Jabatan opens too since #179 (Roster Detail's filter); the rest do not.
    for (const kind of ["mess", "perusahaan", "kelas-unit"])
      expect((await get(`/master/${kind}/options`, selfOnly)).status).toBe(403);
  });
});
