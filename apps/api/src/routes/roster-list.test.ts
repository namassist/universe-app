/**
 * The roster document list's filters (`docs/table-filter-api.md` §2.3):
 * several departments or all but some, a search that can exclude and that
 * reaches the period it promises, and the month and status as before. Scope
 * comes first, so asking for another department's id finds nothing.
 *
 * The dev register holds real documents, so every assertion looks only at the
 * three made here, in months long past. Needs the dev Postgres and Redis:
 *   bun --env-file=.env test src/routes/roster-list.test.ts
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Elysia } from "elysia";
import { inArray } from "drizzle-orm";

import { createSession, SESSION_COOKIE } from "../auth/session";
import { db, schema } from "../db";
import { redis } from "../redis";
import { rosterRoutes } from "./roster";

const app = new Elysia().use(rosterRoutes);

const uid = () => crypto.randomUUID().slice(0, 8);
const tag = `ZZ RosterList ${uid()}`;

const made = {
  users: [] as string[],
  roles: [] as string[],
  documents: [] as string[],
  employees: [] as string[],
  positions: [] as string[],
  departments: [] as string[],
  companies: [] as string[],
};

let everyone = "";
let everyoneName = "";
let deptAdmin = "";
const dept = { a: "", b: "" };
/** Document ids, by the role each plays in the cases below. */
const d = { januaryA: "", januaryB: "", februaryA: "" };

async function makeAccount(
  scope: "all" | "dept",
  nik: string | null,
  name: string
) {
  const [role] = await db
    .insert(schema.roles)
    .values({ slug: `zz-rosterlist-${uid()}`, name: tag, scope })
    .returning({ id: schema.roles.id });
  made.roles.push(role!.id);
  await db
    .insert(schema.rolePermissions)
    .values({ roleId: role!.id, menuSlug: "roster-data", mode: "view" });
  const [user] = await db
    .insert(schema.users)
    .values({
      nik,
      email: nik ? null : `zz-rosterlist-${uid()}@uji.local`,
      name,
      passwordHash: "x",
      roleId: role!.id,
      mustChangePassword: false,
    })
    .returning({ id: schema.users.id });
  made.users.push(user!.id);
  const session = await createSession("user", user!.id, "cookie");
  return { id: user!.id, cookie: `${SESSION_COOKIE}=${session.id}` };
}

async function makeDocument(values: {
  departmentId: string;
  month: string;
  status: "aktif" | "arsip";
  uploadedBy: string | null;
  fileName: string;
}) {
  const [row] = await db
    .insert(schema.rosterDocuments)
    .values(values)
    .returning({ id: schema.rosterDocuments.id });
  made.documents.push(row!.id);
  return row!.id;
}

/** The ids of ours among the listed documents, sorted. */
async function listed(query: string, cookie = everyone): Promise<string[]> {
  const response = await app.handle(
    new Request(`http://localhost/roster?${query}`, { headers: { cookie } })
  );
  expect(response.status).toBe(200);
  const rows = (await response.json()) as { id: string }[];
  const ours = new Set(Object.values(d));
  return rows
    .map((r) => r.id)
    .filter((id) => ours.has(id))
    .sort();
}

const sorted = (...ids: string[]) => [...ids].sort();

beforeAll(async () => {
  if (redis.status === "end") await redis.connect();

  const [company] = await db
    .insert(schema.companies)
    .values({ name: tag, code: `ZZRL${uid()}` })
    .returning({ id: schema.companies.id });
  made.companies.push(company!.id);
  for (const key of ["a", "b"] as const) {
    const [row] = await db
      .insert(schema.departments)
      .values({ name: `${tag} ${key}`, companyId: company!.id })
      .returning({ id: schema.departments.id });
    dept[key] = row!.id;
    made.departments.push(row!.id);
  }

  everyoneName = `${tag} Pengunggah`;
  const uploader = await makeAccount("all", null, everyoneName);
  everyone = uploader.cookie;

  /* Department A's admin, through an employee record of their own there. */
  const [position] = await db
    .insert(schema.positions)
    .values({ name: tag, departmentId: dept.a })
    .returning({ id: schema.positions.id });
  made.positions.push(position!.id);
  const clerkNik = `ZZRL${uid()}`;
  const [clerk] = await db
    .insert(schema.employees)
    .values({
      nik: clerkNik,
      name: `${tag} Clerk`,
      companyId: company!.id,
      positionId: position!.id,
      departmentId: dept.a,
    })
    .returning({ id: schema.employees.id });
  made.employees.push(clerk!.id);
  deptAdmin = (await makeAccount("dept", clerkNik, `${tag} Admin`)).cookie;

  /*
   *            dept month    status uploader  file
   * januaryA   A    1997-01  aktif  everyone  roster-a-jan.xlsx
   * januaryB   B    1997-01  aktif  —         (mirrored)
   * februaryA  A    1997-02  arsip  everyone  roster-a-feb.xlsx
   */
  d.januaryA = await makeDocument({
    departmentId: dept.a,
    month: "1997-01-01",
    status: "aktif",
    uploadedBy: uploader.id,
    fileName: `${tag} roster-a-jan.xlsx`,
  });
  d.januaryB = await makeDocument({
    departmentId: dept.b,
    month: "1997-01-01",
    status: "aktif",
    uploadedBy: null,
    fileName: `${tag} unggul_att`,
  });
  d.februaryA = await makeDocument({
    departmentId: dept.a,
    month: "1997-02-01",
    status: "arsip",
    uploadedBy: uploader.id,
    fileName: `${tag} roster-a-feb.xlsx`,
  });
});

afterAll(async () => {
  if (made.documents.length)
    await db
      .delete(schema.rosterDocuments)
      .where(inArray(schema.rosterDocuments.id, made.documents));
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
    [schema.departments, made.departments],
    [schema.companies, made.companies],
  ] as const)
    if (list.length) await db.delete(table).where(inArray(table.id, list));
});

describe("the department", () => {
  test("any of two, or none of one", async () => {
    expect(
      await listed(`departmentId=${dept.a}&departmentId=${dept.b}`)
    ).toEqual(sorted(d.januaryA, d.januaryB, d.februaryA));
    expect(await listed(`departmentIdNot=${dept.a}`)).toEqual([d.januaryB]);
  });

  test("one id, as the web sends it today", async () => {
    expect(await listed(`departmentId=${dept.b}`)).toEqual([d.januaryB]);
  });

  test("a value that is not a uuid is a 422", async () => {
    const response = await app.handle(
      new Request("http://localhost/roster?departmentId=Mining", {
        headers: { cookie: everyone },
      })
    );
    expect(response.status).toBe(422);
  });
});

describe("the search", () => {
  test("reaches the period, as its placeholder says", async () => {
    expect(
      await listed(`q=1997-02&departmentId=${dept.a}&departmentId=${dept.b}`)
    ).toEqual([d.februaryA]);
  });

  test("does not contain drops a match in the uploader's name", async () => {
    const q = encodeURIComponent(tag);
    const notUploader = encodeURIComponent(everyoneName);
    expect(await listed(`q=${q}&qNot=${notUploader}`)).toEqual([d.januaryB]);
  });

  test("does not contain keeps a mirrored document with no uploader", async () => {
    const q = encodeURIComponent(tag);
    expect(await listed(`q=${q}&qNot=Pengunggah`)).toEqual([d.januaryB]);
    expect(await listed(`q=${q}&qNot=feb`)).toEqual(
      sorted(d.januaryA, d.januaryB)
    );
  });
});

describe("the filters that were already there", () => {
  test("month and status still filter", async () => {
    expect(await listed(`month=1997-01&departmentId=${dept.a}`)).toEqual([
      d.januaryA,
    ]);
    expect(await listed(`status=arsip&departmentId=${dept.a}`)).toEqual([
      d.februaryA,
    ]);
  });
});

describe("access scope comes first", () => {
  test("a department admin cannot widen their view by asking for more", async () => {
    expect(
      await listed(`departmentId=${dept.a}&departmentId=${dept.b}`, deptAdmin)
    ).toEqual(sorted(d.januaryA, d.februaryA));
    expect(await listed(`departmentId=${dept.b}`, deptAdmin)).toEqual([]);
  });
});
