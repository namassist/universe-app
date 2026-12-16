/**
 * Roster Detail's grid paging (spec #174, ticket #176): the page and its total
 * come from the database, the default is the list standard (10), the order is
 * name then NIK, and the scope holds on page, total and tally.
 *
 * Dates are 1997 so no real roster can ever cover them.
 *
 *   bun --env-file=.env test src/modules/roster/test/index.grid-paging.test.ts
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Elysia } from "elysia";
import { eq, inArray } from "drizzle-orm";
import type { Scope } from "@universe/contracts";

import { createSession, SESSION_COOKIE } from "../../auth/service";
import { db, schema } from "../../../db/index";
import { redis } from "../../../libs/redis";
import { rosterRoutes } from "../index";

const app = new Elysia().use(rosterRoutes);
const uid = () => crypto.randomUUID().slice(0, 8);
const tag = `ZZ GridPage ${uid()}`;

const MONTH = "1997-05-01";
const D1 = "1997-05-01";
const D2 = "1997-05-02";

const made = {
  users: [] as string[],
  roles: [] as string[],
  employees: [] as string[],
  departments: [] as string[],
  positions: [] as string[],
};
let companyId = "";
let deptA = "";
let deptB = "";
let docId = "";
let adminCookie = "";
let positionId = "";

/** 14 people in A, named so name order and NIK order disagree for two of them. */
const PEOPLE_A = Array.from({ length: 14 }, (_, i) => ({
  nik: `9705${String(i + 1).padStart(5, "0")}`,
  name: `${tag} Orang ${String(i + 1).padStart(2, "0")}`,
}));
// Same name as the first, a higher NIK: the tie is broken by NIK.
PEOPLE_A.push({ nik: "970599999", name: PEOPLE_A[0]!.name });
// A person of another department in the same document.
const PERSON_B = { nik: "970588888", name: `${tag} Orang B` };

async function login(scope: Scope, nik: string | null): Promise<string> {
  const [role] = await db
    .insert(schema.roles)
    .values({ slug: `zz-gp-${uid()}`, name: tag, scope })
    .returning({ id: schema.roles.id });
  made.roles.push(role!.id);
  await db
    .insert(schema.rolePermissions)
    .values({ roleId: role!.id, menuSlug: "roster-data", mode: "view" });
  const [user] = await db
    .insert(schema.users)
    .values({
      email: `zz-gp-${uid()}@uji.local`,
      name: tag,
      passwordHash: "x",
      roleId: role!.id,
      nik,
      mustChangePassword: false,
    })
    .returning({ id: schema.users.id });
  made.users.push(user!.id);
  return `${SESSION_COOKIE}=${(await createSession("user", user!.id, "cookie")).id}`;
}

beforeAll(async () => {
  if (redis.status === "end") await redis.connect();
  const [company] = await db
    .insert(schema.companies)
    .values({ name: `${tag} PT`, code: `ZP${uid().slice(0, 4)}` })
    .returning({ id: schema.companies.id });
  companyId = company!.id;
  for (const key of ["A", "B"] as const) {
    const [d] = await db
      .insert(schema.departments)
      .values({ name: `${tag} Dept ${key}`, companyId })
      .returning({ id: schema.departments.id });
    made.departments.push(d!.id);
    if (key === "A") deptA = d!.id;
    else deptB = d!.id;
  }
  const [position] = await db
    .insert(schema.positions)
    .values({ name: `${tag} Operator`, departmentId: deptA })
    .returning({ id: schema.positions.id });
  positionId = position!.id;
  made.positions.push(positionId);

  const [document] = await db
    .insert(schema.rosterDocuments)
    .values({
      departmentId: deptA,
      month: MONTH,
      fileName: `${tag}.xlsx`,
      source: "unggul",
    })
    .returning({ id: schema.rosterDocuments.id });
  docId = document!.id;

  const days: (typeof schema.rosterDays.$inferInsert)[] = [];
  for (const [person, departmentId] of [
    ...PEOPLE_A.map((p) => [p, deptA] as const),
    [PERSON_B, deptB] as const,
  ]) {
    const [row] = await db
      .insert(schema.employees)
      .values({
        nik: person.nik,
        name: person.name,
        companyId,
        departmentId,
        positionId,
        status: "aktif",
      })
      .returning({ id: schema.employees.id });
    made.employees.push(row!.id);
    days.push(
      { documentId: docId, employeeId: row!.id, date: D1, code: "D" },
      { documentId: docId, employeeId: row!.id, date: D2, code: "N" }
    );
  }
  await db.insert(schema.rosterDays).values(days);
  adminCookie = await login("all", null);
});

afterAll(async () => {
  await db
    .delete(schema.rosterDays)
    .where(eq(schema.rosterDays.documentId, docId));
  await db
    .delete(schema.rosterDocuments)
    .where(eq(schema.rosterDocuments.id, docId));
  await db
    .delete(schema.employees)
    .where(inArray(schema.employees.id, made.employees));
  await db.delete(schema.users).where(inArray(schema.users.id, made.users));
  await db.delete(schema.roles).where(inArray(schema.roles.id, made.roles));
  await db
    .delete(schema.positions)
    .where(inArray(schema.positions.id, made.positions));
  await db
    .delete(schema.departments)
    .where(inArray(schema.departments.id, made.departments));
  await db.delete(schema.companies).where(eq(schema.companies.id, companyId));
});

type Grid = {
  days: string[];
  rows: { nik: string; name: string }[];
  total: number;
  page: number;
  pageSize: number;
  summary: { code: string; count: number }[];
};

async function grid(
  params: Record<string, string> = {},
  cookie = adminCookie
): Promise<Grid> {
  const response = await app.handle(
    new Request(
      `http://localhost/roster/${docId}/days?${new URLSearchParams(params)}`,
      { headers: { cookie } }
    )
  );
  expect(response.status).toBe(200);
  return (await response.json()) as Grid;
}

const counts = (g: Grid) =>
  Object.fromEntries(g.summary.map((s) => [s.code, s.count]));

describe("the paging contract", () => {
  test("opens on page 1 of 10 rows, with the true total", async () => {
    const g = await grid();

    expect(g.page).toBe(1);
    expect(g.pageSize).toBe(10);
    expect(g.rows).toHaveLength(10);
    expect(g.total).toBe(16);
  });

  test("the last page holds the rest", async () => {
    const g = await grid({ page: "2" });

    expect(g.rows).toHaveLength(6);
    expect(g.total).toBe(16);
  });

  test("a page past the end is empty and still says the true total", async () => {
    const g = await grid({ page: "9" });

    expect(g.rows).toEqual([]);
    expect(g.total).toBe(16);
    expect(g.page).toBe(9);
  });

  test("pages never overlap or drop a person", async () => {
    const seen: string[] = [];
    for (const page of ["1", "2", "3", "4"]) {
      const g = await grid({ page, pageSize: "5" });
      seen.push(...g.rows.map((r) => r.nik));
    }

    expect(seen).toHaveLength(16);
    expect(new Set(seen).size).toBe(16);
  });

  test("the tally covers the whole set on every page", async () => {
    const first = await grid({ pageSize: "5", page: "1" });
    const last = await grid({ pageSize: "5", page: "4" });

    expect(counts(first)).toEqual({ D: 16, N: 16 });
    expect(counts(last)).toEqual(counts(first));
  });

  test("a search counts the people it matches, not the page", async () => {
    const g = await grid({ q: "Orang 0", pageSize: "5" });

    // Orang 01..09 plus the namesake of Orang 01.
    expect(g.total).toBe(10);
    expect(g.rows).toHaveLength(5);
    expect(counts(g)).toEqual({ D: 10, N: 10 });
  });

  test("a search matches the NIK as well as the name", async () => {
    const g = await grid({ q: "970599999" });

    expect(g.rows.map((r) => r.nik)).toEqual(["970599999"]);
  });

  test("a span with no one rostered in it is empty", async () => {
    const g = await grid({ date: "on.1997-05-20" });

    expect(g.total).toBe(0);
    expect(g.rows).toEqual([]);
  });
});

describe("the order", () => {
  test("by name, then NIK for the same name", async () => {
    const g = await grid({ pageSize: "25" });
    const names = g.rows.map((r) => r.name);

    expect(names).toEqual([...names].sort());
    expect(g.rows[0]!.nik).toBe("970500001");
    expect(g.rows[1]!.nik).toBe("970599999");
  });
});

describe("the caller's scope", () => {
  test("a self caller sees its own line on page, total and tally", async () => {
    const cookie = await login("self", PEOPLE_A[2]!.nik);
    const g = await grid({}, cookie);

    expect(g.rows.map((r) => r.nik)).toEqual([PEOPLE_A[2]!.nik]);
    expect(g.total).toBe(1);
    expect(counts(g)).toEqual({ D: 1, N: 1 });
  });

  test("a department-scoped caller sees its department and not the other", async () => {
    const own = await login("dept", PEOPLE_A[0]!.nik);
    const g = await grid({ pageSize: "25" }, own);

    expect(g.total).toBe(15);
    expect(g.rows.map((r) => r.nik)).not.toContain(PERSON_B.nik);
    expect(counts(g)).toEqual({ D: 15, N: 15 });

    const other = await login("dept", PERSON_B.nik);
    const stranger = await app.handle(
      new Request(`http://localhost/roster/${docId}/days`, {
        headers: { cookie: other },
      })
    );
    expect(stranger.status).toBe(404);
  });

  test("no session is refused and a caller without the grant is forbidden", async () => {
    const none = await app.handle(
      new Request(`http://localhost/roster/${docId}/days`)
    );
    expect(none.status).toBe(401);

    const [role] = await db
      .insert(schema.roles)
      .values({ slug: `zz-gp-${uid()}`, name: tag, scope: "all" })
      .returning({ id: schema.roles.id });
    made.roles.push(role!.id);
    const [user] = await db
      .insert(schema.users)
      .values({
        email: `zz-gp-${uid()}@uji.local`,
        name: tag,
        passwordHash: "x",
        roleId: role!.id,
        mustChangePassword: false,
      })
      .returning({ id: schema.users.id });
    made.users.push(user!.id);
    const cookie = `${SESSION_COOKIE}=${(await createSession("user", user!.id, "cookie")).id}`;
    const denied = await app.handle(
      new Request(`http://localhost/roster/${docId}/days`, {
        headers: { cookie },
      })
    );
    expect(denied.status).toBe(403);
  });
});
