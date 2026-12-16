/**
 * Roster Detail's Jabatan, Kode roster and Dikoreksi filters (spec #174,
 * ticket #179): each narrows the people, and the tally follows. Dates are 1996
 * so no real roster can cover them.
 *
 *   bun --env-file=.env test src/modules/roster/test/index.grid-filters.test.ts
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Elysia } from "elysia";
import { eq, inArray } from "drizzle-orm";

import { createSession, SESSION_COOKIE } from "../../auth/service";
import { db, schema } from "../../../db/index";
import { redis } from "../../../libs/redis";
import { rosterRoutes } from "../index";

const app = new Elysia().use(rosterRoutes);
const uid = () => crypto.randomUUID().slice(0, 8);
const tag = `ZZ GridFilter ${uid()}`;

const MARCH = "1996-03-01";
const FEB = "1996-02-01";
const D1 = "1996-03-01";
const D15 = "1996-03-15";

const made = {
  users: [] as string[],
  roles: [] as string[],
  employees: [] as string[],
};
let companyId = "";
let deptId = "";
let posX = "";
let posY = "";
let active = "";
let archived = "";
let cookie = "";
const ids: Record<string, string> = {};

type Grid = {
  days: string[];
  rows: { name: string; codes: (string | null)[] }[];
  total: number;
  summary: { code: string; count: number }[];
};

async function grid(docId: string, params: Record<string, string> = {}) {
  const response = await app.handle(
    new Request(
      `http://localhost/roster/${docId}/days?${new URLSearchParams(params)}`,
      { headers: { cookie } }
    )
  );
  expect(response.status).toBe(200);
  return (await response.json()) as Grid;
}
const who = (g: Grid) => g.rows.map((r) => r.name.slice(-2));
const tally = (g: Grid) =>
  Object.fromEntries(g.summary.map((s) => [s.code, s.count]));

beforeAll(async () => {
  if (redis.status === "end") await redis.connect();
  const [company] = await db
    .insert(schema.companies)
    .values({ name: `${tag} PT`, code: `ZF${uid().slice(0, 4)}` })
    .returning({ id: schema.companies.id });
  companyId = company!.id;
  const [dept] = await db
    .insert(schema.departments)
    .values({ name: `${tag} Dept`, companyId })
    .returning({ id: schema.departments.id });
  deptId = dept!.id;
  const positions = await db
    .insert(schema.positions)
    .values([
      { name: `${tag} X`, departmentId: deptId },
      { name: `${tag} Y`, departmentId: deptId },
    ])
    .returning({ id: schema.positions.id });
  [posX, posY] = [positions[0]!.id, positions[1]!.id];

  const docs = await db
    .insert(schema.rosterDocuments)
    .values([
      {
        departmentId: deptId,
        month: MARCH,
        fileName: `${tag} maret`,
        source: "unggul",
        status: "aktif",
      },
      {
        departmentId: deptId,
        month: FEB,
        fileName: `${tag} feb`,
        source: "unggul",
        status: "arsip",
      },
    ])
    .returning({ id: schema.rosterDocuments.id });
  [active, archived] = [docs[0]!.id, docs[1]!.id];

  // P1 (X): D on the 1st, N on the 15th. P2 (X): N, N. P3 (Y): D, D.
  const people = [
    { key: "P1", pos: posX, codes: ["D", "N"] },
    { key: "P2", pos: posX, codes: ["N", "N"] },
    { key: "P3", pos: posY, codes: ["D", "D"] },
  ];
  for (const [i, p] of people.entries()) {
    const [row] = await db
      .insert(schema.employees)
      .values({
        nik: `9603${i}0001`,
        name: `${tag} ${p.key}`,
        companyId,
        departmentId: deptId,
        positionId: p.pos,
        status: "aktif",
      })
      .returning({ id: schema.employees.id });
    ids[p.key] = row!.id;
    made.employees.push(row!.id);
    await db.insert(schema.rosterDays).values([
      {
        documentId: active,
        employeeId: row!.id,
        date: D1,
        code: p.codes[0]! as "D",
      },
      {
        documentId: active,
        employeeId: row!.id,
        date: D15,
        code: p.codes[1]! as "D",
      },
    ]);
  }
  // P1 is also on the archived February document.
  await db.insert(schema.rosterDays).values({
    documentId: archived,
    employeeId: ids.P1!,
    date: "1996-02-01",
    code: "D",
  });
  await db.insert(schema.rosterDays).values({
    documentId: archived,
    employeeId: ids.P2!,
    date: "1996-02-01",
    code: "N",
  });

  const [role] = await db
    .insert(schema.roles)
    .values({ slug: `zz-gf-${uid()}`, name: tag, scope: "all" })
    .returning({ id: schema.roles.id });
  made.roles.push(role!.id);
  await db
    .insert(schema.rolePermissions)
    .values({ roleId: role!.id, menuSlug: "roster-data", mode: "view" });
  const [user] = await db
    .insert(schema.users)
    .values({
      email: `zz-gf-${uid()}@uji.local`,
      name: tag,
      passwordHash: "x",
      roleId: role!.id,
      mustChangePassword: false,
    })
    .returning({ id: schema.users.id });
  made.users.push(user!.id);
  cookie = `${SESSION_COOKIE}=${(await createSession("user", user!.id, "cookie")).id}`;

  // P3 corrected on the 15th; P1's correction on the 1st was withdrawn; P2 is
  // corrected on the archived month's day (the archive ignores Dikoreksi).
  await db.insert(schema.rosterCorrections).values([
    {
      employeeId: ids.P3!,
      date: D15,
      fromCode: "D",
      toCode: "D",
      reason: "uji",
      createdBy: user!.id,
    },
    {
      employeeId: ids.P1!,
      date: D1,
      toCode: "D",
      reason: "ditarik",
      createdBy: user!.id,
      revokedBy: user!.id,
      revokedAt: new Date(),
    },
    {
      employeeId: ids.P2!,
      date: "1996-02-01",
      toCode: "N",
      reason: "arsip",
      createdBy: user!.id,
    },
  ]);
});

afterAll(async () => {
  const mine = Object.values(ids);
  await db
    .delete(schema.rosterCorrections)
    .where(inArray(schema.rosterCorrections.employeeId, mine));
  for (const d of [active, archived]) {
    await db
      .delete(schema.rosterDays)
      .where(eq(schema.rosterDays.documentId, d));
    await db
      .delete(schema.rosterDocuments)
      .where(eq(schema.rosterDocuments.id, d));
  }
  await db.delete(schema.employees).where(inArray(schema.employees.id, mine));
  await db.delete(schema.users).where(inArray(schema.users.id, made.users));
  await db.delete(schema.roles).where(inArray(schema.roles.id, made.roles));
  await db
    .delete(schema.positions)
    .where(inArray(schema.positions.id, [posX, posY]));
  await db.delete(schema.departments).where(eq(schema.departments.id, deptId));
  await db.delete(schema.companies).where(eq(schema.companies.id, companyId));
});

describe("Jabatan", () => {
  test("any of keeps that position's crew, and the tally follows", async () => {
    const g = await grid(active, { position: `in.${posX}` });
    expect(who(g)).toEqual(["P1", "P2"]);
    expect(g.total).toBe(2);
    expect(tally(g)).toEqual({ N: 3, D: 1 });
  });

  test("none of keeps the others", async () => {
    const g = await grid(active, { position: `notin.${posX}` });
    expect(who(g)).toEqual(["P3"]);
    expect(tally(g)).toEqual({ D: 2 });
  });

  test("a malformed id is ignored, not an error", async () => {
    const g = await grid(active, { position: "in.not-a-uuid" });
    expect(g.total).toBe(3);
  });
});

describe("Kode roster", () => {
  test("any of, in the month: rostered the code at least once", async () => {
    const g = await grid(active, { code: "in.N" });
    expect(who(g)).toEqual(["P1", "P2"]);
    // The people keep every day of theirs: P1's D on the 1st still counts.
    expect(tally(g)).toEqual({ N: 3, D: 1 });
  });

  test("none of, in the month: never rostered it", async () => {
    const g = await grid(active, { code: "notin.N" });
    expect(who(g)).toEqual(["P3"]);
  });

  test("any of with a day: who is on N on that day", async () => {
    const first = await grid(active, { code: "in.N", date: `on.${D1}` });
    expect(who(first)).toEqual(["P2"]);
    expect(first.days).toEqual([D1]);
    expect(tally(first)).toEqual({ N: 1 });

    const fifteenth = await grid(active, { code: "in.N", date: `on.${D15}` });
    expect(who(fifteenth)).toEqual(["P1", "P2"]);
  });

  test("none of with a day: never on it that day", async () => {
    const g = await grid(active, { code: "notin.N", date: `on.${D1}` });
    expect(who(g)).toEqual(["P1", "P3"]);
    expect(tally(g)).toEqual({ D: 2 });
  });

  test("several codes are any of / none of the list", async () => {
    expect(who(await grid(active, { code: "in.N,D" }))).toEqual([
      "P1",
      "P2",
      "P3",
    ]);
    expect(who(await grid(active, { code: "notin.N,D" }))).toEqual([]);
  });

  test("a code that is not a roster code is ignored", async () => {
    expect((await grid(active, { code: "in.ZZZ" })).total).toBe(3);
  });
});

describe("Dikoreksi", () => {
  test("yes: a live correction in the month", async () => {
    const g = await grid(active, { corrected: "in.yes" });
    // P1's withdrawn correction does not count.
    expect(who(g)).toEqual(["P3"]);
    expect(tally(g)).toEqual({ D: 2 });
  });

  test("no: none in the month", async () => {
    expect(who(await grid(active, { corrected: "in.no" }))).toEqual([
      "P1",
      "P2",
    ]);
    expect(who(await grid(active, { corrected: "notin.yes" }))).toEqual([
      "P1",
      "P2",
    ]);
  });

  test("both values is no narrowing", async () => {
    expect((await grid(active, { corrected: "in.yes,no" })).total).toBe(3);
  });

  test("follows the span", async () => {
    expect(
      who(await grid(active, { corrected: "in.yes", date: `on.${D15}` }))
    ).toEqual(["P3"]);
    expect(
      (await grid(active, { corrected: "in.yes", date: `on.${D1}` })).total
    ).toBe(0);
  });

  test("is ignored on an archived document", async () => {
    const g = await grid(archived, { corrected: "in.yes" });
    expect(who(g)).toEqual(["P1", "P2"]);
    const none = await grid(archived, { corrected: "in.no" });
    expect(none.total).toBe(2);
  });
});

describe("filters combine", () => {
  test("Tanggal, Kode roster and Jabatan together, and the search", async () => {
    const g = await grid(active, {
      date: `on.${D15}`,
      code: "in.N",
      position: `in.${posX}`,
      q: "P2",
    });
    expect(who(g)).toEqual(["P2"]);
    expect(tally(g)).toEqual({ N: 1 });
  });
});
