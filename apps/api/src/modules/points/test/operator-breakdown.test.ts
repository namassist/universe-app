/**
 * Peringkat Operator's breakdown: one operator's period shift by shift, the
 * page the board's points open. Who may read it is the board's rule — and
 * the sums are the board's, so the number clicked is the number shown.
 *
 *   bun --env-file=.env test src/modules/points/test/operator-breakdown.test.ts
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Elysia } from "elysia";
import { eq, inArray } from "drizzle-orm";

import { createSession, SESSION_COOKIE } from "../../auth/service";
import { db, schema } from "../../../db/index";
import { redis } from "../../../libs/redis";
import { leaderboardRoutes } from "../index";

const app = new Elysia().use(leaderboardRoutes);
const uid = () => crypto.randomUUID().slice(0, 8);
const tag = `ZZ Rincian ${uid()}`;
const MAY = "from=1998-05-01&to=1998-05-31";

const made = {
  users: [] as string[],
  roles: [] as string[],
  employees: [] as string[],
  unitTypes: [] as string[],
  companies: [] as string[],
  departments: [] as string[],
  positions: [] as string[],
  documents: [] as string[],
};

let deptA: string, deptB: string, typeDump: string, typeExca: string;
let adi: string, citra: string, adiNik: string, citraNik: string;
/* Settled in Dept A early in May, now in Dept B. */
let dodi: string;
let all: string, deptAdmin: string, selfUser: string, noGrant: string;

type Breakdown = {
  from: string;
  to: string;
  unitType: { id: string; name: string } | null;
  employee: {
    id: string;
    nik: string;
    name: string;
    department: string | null;
  };
  total: number;
  penalty: number;
  counted: number;
  streak: number;
  unitTypes: { id: string; name: string }[];
  lines: {
    date: string;
    shift: string | null;
    rosterCode: string | null;
    kind: string;
    unitCode: string | null;
    onBoard: boolean;
    total: number;
    running: number;
  }[];
};

const get = (path: string, cookie?: string) =>
  app.handle(
    new Request(`http://localhost${path}`, {
      headers: cookie ? { cookie } : {},
    })
  );

async function makeUser(opts: {
  scope: "all" | "dept" | "self";
  grant?: boolean;
  nik?: string;
}) {
  const [role] = await db
    .insert(schema.roles)
    .values({ slug: `zz-rincian-${uid()}`, name: tag, scope: opts.scope })
    .returning({ id: schema.roles.id });
  made.roles.push(role!.id);
  await db.insert(schema.rolePermissions).values({
    roleId: role!.id,
    menuSlug: opts.grant === false ? "report" : "leaderboard",
    mode: "view",
  });
  const [user] = await db
    .insert(schema.users)
    .values({
      email: `zz-${uid()}@uji.local`,
      name: tag,
      passwordHash: "x",
      roleId: role!.id,
      nik: opts.nik ?? null,
      mustChangePassword: false,
    })
    .returning({ id: schema.users.id });
  made.users.push(user!.id);
  const session = await createSession("user", user!.id, "cookie");
  return `${SESSION_COOKIE}=${session.id}`;
}

beforeAll(async () => {
  if (redis.status === "end") await redis.connect();

  const [co] = await db
    .insert(schema.companies)
    .values({ name: `${tag} PT`, code: `ZB${uid()}` })
    .returning({ id: schema.companies.id });
  made.companies.push(co!.id);
  const depts = await db
    .insert(schema.departments)
    .values([
      { name: `${tag} Dept A`, companyId: co!.id },
      { name: `${tag} Dept B`, companyId: co!.id },
    ])
    .returning({ id: schema.departments.id });
  [deptA, deptB] = depts.map((d) => d.id) as [string, string];
  made.departments.push(deptA, deptB);
  const [position] = await db
    .insert(schema.positions)
    .values({ name: `${tag} Operator`, departmentId: deptA })
    .returning({ id: schema.positions.id });
  made.positions.push(position!.id);

  const types = await db
    .insert(schema.unitTypes)
    .values([{ name: `${tag} Dump` }, { name: `${tag} Exca` }])
    .returning({ id: schema.unitTypes.id });
  [typeDump, typeExca] = types.map((t) => t.id) as [string, string];
  made.unitTypes.push(typeDump, typeExca);

  const people = await db
    .insert(schema.employees)
    .values(
      (["Adi", "Citra", "Dodi"] as const).map((name, i) => ({
        nik: `98rb${uid()}${i}`,
        name: `${tag} ${name}`,
        companyId: co!.id,
        departmentId: i === 0 ? deptA : deptB,
        positionId: position!.id,
        status: "aktif" as const,
      }))
    )
    .returning({ id: schema.employees.id, nik: schema.employees.nik });
  [adi, citra, dodi] = people.map((p) => p.id) as [string, string, string];
  [adiNik, citraNik] = people.map((p) => p.nik) as [string, string];
  made.employees.push(adi, citra, dodi);

  const shift = (
    employeeId: string,
    departmentId: string,
    date: string,
    unitTypeId: string,
    unitCode: string,
    outcome: "operated" | "not-ready",
    total: number,
    streak: number
  ) => ({
    date,
    shift: "day" as const,
    employeeId,
    nik: employeeId === adi ? adiNik : citraNik,
    name: `${tag} ${employeeId === adi ? "Adi" : employeeId === citra ? "Citra" : "Dodi"}`,
    departmentId,
    unitTypeId,
    unitCode,
    outcome,
    base: outcome === "not-ready" ? -15 : 10,
    onTime: outcome === "operated" ? 2 : 0,
    sleep: outcome === "operated" ? 3 : 0,
    streakBonus: 0,
    total,
    streak,
    attended: outcome === "operated",
  });
  await db
    .insert(schema.operatorPoints)
    .values([
      shift(adi, deptA, "1998-05-01", typeDump, "DT1", "operated", 15, 1),
      shift(adi, deptA, "1998-05-02", typeExca, "EX1", "operated", 17, 2),
      shift(adi, deptA, "1998-05-03", typeDump, "DT1", "not-ready", -15, 0),
      shift(citra, deptB, "1998-05-01", typeDump, "DT9", "operated", 15, 1),
      shift(dodi, deptA, "1998-05-01", typeDump, "DT3", "operated", 15, 1),
    ]);

  /* Adi's May roster, in force; and an archived upload of the same month
     whose CR on the 6th the page must not read. */
  const docs = await db
    .insert(schema.rosterDocuments)
    .values([
      { departmentId: deptA, month: "1998-05-01", fileName: `${tag}.xlsx` },
      {
        departmentId: deptA,
        month: "1998-05-01",
        fileName: `${tag} old.xlsx`,
        status: "arsip",
      },
    ])
    .returning({ id: schema.rosterDocuments.id });
  const [live, archived] = docs.map((d) => d.id) as [string, string];
  made.documents.push(live, archived);
  await db.insert(schema.rosterDays).values([
    { documentId: live, employeeId: adi, date: "1998-05-01", code: "D" },
    { documentId: live, employeeId: adi, date: "1998-05-02", code: "D" },
    { documentId: live, employeeId: adi, date: "1998-05-03", code: "D" },
    { documentId: live, employeeId: adi, date: "1998-05-04", code: "OFF" },
    { documentId: live, employeeId: adi, date: "1998-05-05", code: "N" },
    { documentId: archived, employeeId: adi, date: "1998-05-06", code: "CR" },
    /* Dept A's document still carries Dodi after he moved to Dept B. */
    { documentId: live, employeeId: dodi, date: "1998-05-01", code: "D" },
    { documentId: live, employeeId: dodi, date: "1998-05-10", code: "SICK" },
  ]);

  all = await makeUser({ scope: "all" });
  deptAdmin = await makeUser({ scope: "dept", nik: adiNik });
  selfUser = await makeUser({ scope: "self", nik: citraNik });
  noGrant = await makeUser({ scope: "all", grant: false });
});

afterAll(async () => {
  await db
    .delete(schema.rosterDocuments)
    .where(inArray(schema.rosterDocuments.id, made.documents));
  await db
    .delete(schema.operatorPoints)
    .where(inArray(schema.operatorPoints.employeeId, made.employees));
  await db
    .delete(schema.employees)
    .where(inArray(schema.employees.id, made.employees));
  await db
    .delete(schema.unitTypes)
    .where(inArray(schema.unitTypes.id, made.unitTypes));
  await db
    .delete(schema.positions)
    .where(inArray(schema.positions.id, made.positions));
  await db
    .delete(schema.departments)
    .where(inArray(schema.departments.id, made.departments));
  await db
    .delete(schema.companies)
    .where(inArray(schema.companies.id, made.companies));
  await db.delete(schema.users).where(inArray(schema.users.id, made.users));
  for (const id of made.roles)
    await db.delete(schema.roles).where(eq(schema.roles.id, id));
});

const path = (employeeId: string, query = "") =>
  `/leaderboard/operators/${employeeId}?${MAY}${query}`;

const read = async (url: string, cookie: string) =>
  (await (await get(url, cookie)).json()) as Breakdown;

describe("who may read it", () => {
  test("no session, no grant, and a self-scoped role are all refused", async () => {
    expect((await get(path(adi))).status).toBe(401);
    expect((await get(path(adi), noGrant)).status).toBe(403);
    expect((await get(path(adi), selfUser)).status).toBe(403);
  });

  test("a period that cannot be read is refused", async () => {
    const status = async (query: string) =>
      (await get(`/leaderboard/operators/${adi}?${query}`, all)).status;
    expect(await status("from=1998-05-31&to=1998-05-01")).toBe(422);
    expect(await status("from=1998-01-01&to=1999-12-31")).toBe(422);
    expect(await status("from=1998-05-01")).toBe(422);
  });

  /* The uuid format of a schema lets the `urn:uuid:` spelling through, which
     Postgres cannot cast. */
  test("an id spelled as a urn names nobody and no unit type", async () => {
    const person = await get(path(`urn:uuid:${adi}`), all);
    expect(person.status).toBe(404);
    expect(await person.json()).toMatchObject({ code: "operator_not_found" });

    const type = await get(path(adi, `&unitType=urn:uuid:${typeDump}`), all);
    expect(type.status).toBe(422);
    expect(await type.json()).toMatchObject({ code: "unit_type_not_found" });
  });

  test("somebody with no settled shift in the period is not found", async () => {
    expect(
      (
        await get(
          `/leaderboard/operators/${adi}?from=1998-08-01&to=1998-08-31`,
          all
        )
      ).status
    ).toBe(404);
    expect((await get(path(crypto.randomUUID()), all)).status).toBe(404);
  });
});

describe("the site's board", () => {
  test("every shift, with the roster days the ledger has none for", async () => {
    const res = await get(path(adi), all);
    expect(res.status).toBe(200);
    const body = (await res.json()) as Breakdown;
    expect(body.employee).toMatchObject({
      id: adi,
      nik: adiNik,
      name: `${tag} Adi`,
      department: `${tag} Dept A`,
    });
    expect(
      body.lines.map((l) => [l.date, l.kind, l.rosterCode, l.running])
    ).toEqual([
      ["1998-05-01", "operated", null, 15],
      ["1998-05-02", "operated", null, 32],
      ["1998-05-03", "not-ready", null, 17],
      ["1998-05-04", "off-roster", "OFF", 17],
      ["1998-05-05", "unsettled", "N", 17],
    ]);
    /* The same figures as the board's row for him. */
    expect(body).toMatchObject({
      total: 17,
      penalty: -15,
      counted: 2,
      streak: 0,
      unitType: null,
    });
    expect(body.unitTypes.map((t) => t.id).sort()).toEqual(
      [typeDump, typeExca].sort()
    );
  });
});

describe("a unit type's board", () => {
  test("only that type's shifts are summed; the others are listed, not counted", async () => {
    const body = await read(path(adi, `&unitType=${typeDump}`), all);
    expect(body.unitType).toEqual({ id: typeDump, name: `${tag} Dump` });
    expect(body).toMatchObject({ total: 0, penalty: -15, counted: 1 });
    expect(
      body.lines
        .filter((l) => l.rosterCode === null)
        .map((l) => [l.unitCode, l.onBoard])
    ).toEqual([
      ["DT1", true],
      ["EX1", false],
      ["DT1", true],
    ]);
  });
});

describe("a department-scoped role", () => {
  test("reads somebody of its own department", async () => {
    const body = await read(path(adi), deptAdmin);
    expect(body.total).toBe(17);
  });

  test("somebody of another department is not found, rather than refused", async () => {
    expect((await get(path(citra), deptAdmin)).status).toBe(404);
  });

  test("somebody who has left it: its roster stops at their last shift there", async () => {
    const own = await read(path(dodi), deptAdmin);
    expect(own.lines.map((l) => l.date)).toEqual(["1998-05-01"]);
    /* A site-wide role reads the document as it stands. */
    const site = await read(path(dodi), all);
    expect(site.lines.map((l) => [l.date, l.rosterCode])).toEqual([
      ["1998-05-01", null],
      ["1998-05-10", "SICK"],
    ]);
  });

  test("asking for another department is refused", async () => {
    expect(
      (await get(path(adi, `&department=in.${deptB}`), deptAdmin)).status
    ).toBe(403);
  });
});

describe("departments define the breakdown", () => {
  const JUNE = "from=1998-06-01&to=1998-06-30";
  let deptC: string;
  /* Settled in Dept A, then Dept B; in Dept C today. */
  let eka: string;

  beforeAll(async () => {
    const [company] = made.companies;
    const [c] = await db
      .insert(schema.departments)
      .values({ name: `${tag} Dept C`, companyId: company! })
      .returning({ id: schema.departments.id });
    deptC = c!.id;
    made.departments.push(deptC);
    const [person] = await db
      .insert(schema.employees)
      .values({
        nik: `98rc${uid()}`,
        name: `${tag} Eka`,
        companyId: company!,
        departmentId: deptC,
        positionId: made.positions[0]!,
        status: "aktif",
      })
      .returning({ id: schema.employees.id });
    eka = person!.id;
    made.employees.push(eka);

    const shift = (
      departmentId: string,
      date: string,
      total: number,
      streak: number
    ) => ({
      date,
      shift: "day" as const,
      employeeId: eka,
      nik: "1",
      name: `${tag} Eka`,
      departmentId,
      unitTypeId: typeDump,
      unitCode: "DT1",
      outcome: "operated" as const,
      base: 10,
      onTime: 0,
      sleep: 0,
      streakBonus: 0,
      total,
      streak,
      attended: true,
    });
    await db
      .insert(schema.operatorPoints)
      .values([
        shift(deptA, "1998-06-01", 10, 1),
        shift(deptB, "1998-06-03", 30, 2),
      ]);

    const docs = await db
      .insert(schema.rosterDocuments)
      .values(
        [deptA, deptB].map((departmentId) => ({
          departmentId,
          month: "1998-06-01",
          fileName: `${tag} June.xlsx`,
        }))
      )
      .returning({ id: schema.rosterDocuments.id });
    const [docA, docB] = docs.map((d) => d.id) as [string, string];
    made.documents.push(docA, docB);
    await db.insert(schema.rosterDays).values([
      { documentId: docA, employeeId: eka, date: "1998-06-01", code: "D" },
      { documentId: docA, employeeId: eka, date: "1998-06-02", code: "OFF" },
      { documentId: docB, employeeId: eka, date: "1998-06-03", code: "D" },
      { documentId: docA, employeeId: eka, date: "1998-06-05", code: "CR" },
      { documentId: docB, employeeId: eka, date: "1998-06-07", code: "N" },
    ]);
  });

  const june = (query = "") => `/leaderboard/operators/${eka}?${JUNE}${query}`;
  const days = async (query: string) =>
    (await read(june(query), all)).lines.map((l) => [l.date, l.total]);

  test("the ledger rows are those of the chosen departments", async () => {
    const both = await read(june(`&department=in.${deptA},${deptB}`), all);
    expect(both.total).toBe(40);
    expect((await read(june(`&department=in.${deptB}`), all)).total).toBe(30);
    expect((await read(june(`&department=notin.${deptB}`), all)).total).toBe(
      10
    );
  });

  test("its total is the leaderboard row's, for the same query", async () => {
    for (const [month, employeeId] of [
      [JUNE, eka],
      [MAY, adi],
    ] as const)
      for (const narrowing of [
        "",
        `&department=in.${deptA}`,
        `&department=in.${deptA},${deptB}`,
        `&department=notin.${deptC}`,
        `&department=in.${deptA}&unitType=${typeDump}`,
      ]) {
        const leaderboard = (await (
          await get(`/leaderboard?${month}${narrowing}&pageSize=100`, all)
        ).json()) as { rows: { employeeId: string; total: number }[] };
        const row = leaderboard.rows.find((r) => r.employeeId === employeeId);
        const res = await get(
          `/leaderboard/operators/${employeeId}?${month}${narrowing}`,
          all
        );
        const breakdown = (await res.json()) as Breakdown;
        expect([narrowing, breakdown.total]).toEqual([narrowing, row!.total]);
      }
  });

  test("outside the chosen departments today, roster days stop at the last shift settled in them", async () => {
    expect(await days(`&department=in.${deptA}`)).toEqual([["1998-06-01", 10]]);
    /* The set's last shift, not each department's: the OFF between stays. */
    expect(await days(`&department=in.${deptA},${deptB}`)).toEqual([
      ["1998-06-01", 10],
      ["1998-06-02", 0],
      ["1998-06-03", 30],
    ]);
    expect(await days(`&department=notin.${deptC}`)).toEqual(
      await days(`&department=in.${deptA},${deptB}`)
    );
  });

  test("inside them, the documents are read as they stand", async () => {
    const whole = await days("");
    expect(whole.map(([date]) => date)).toEqual([
      "1998-06-01",
      "1998-06-02",
      "1998-06-03",
      "1998-06-05",
      "1998-06-07",
    ]);
    expect(await days(`&department=in.${deptA},${deptB},${deptC}`)).toEqual(
      whole
    );
  });

  test("the leaderboard's search and paging are ignored", async () => {
    const res = await get(june("&q=nobody&page=3&pageSize=5"), all);
    expect(res.status).toBe(200);
    expect(((await res.json()) as Breakdown).total).toBe(40);
  });

  test("a bare id, as an old link carries it, filters nothing", async () => {
    expect((await read(june(`&department=${deptA}`), all)).total).toBe(40);
    /* Nor does it refuse a scoped role naming another's. */
    expect(
      (await get(path(adi, `&department=${deptB}`), deptAdmin)).status
    ).toBe(200);
  });

  test("an id that names no department is refused", async () => {
    const res = await get(june(`&department=in.${crypto.randomUUID()}`), all);
    expect(res.status).toBe(422);
    expect(await res.json()).toMatchObject({ code: "department_not_found" });
  });

  test("a department-scoped role is refused every naming but its own", async () => {
    for (const value of [
      `in.${deptA},${deptB}`,
      `notin.${deptB}`,
      `notin.${deptA}`,
      `in.${crypto.randomUUID()}`,
    ]) {
      const res = await get(june(`&department=${value}`), deptAdmin);
      expect([value, res.status]).toEqual([value, 403]);
    }
    const own = await read(june(`&department=in.${deptA}`), deptAdmin);
    expect(own.total).toBe(10);
  });
});
