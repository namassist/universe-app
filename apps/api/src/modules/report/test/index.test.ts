/**
 * The Report menu's routes: who may read a report, whose rows they get, and
 * that the rows are the board's.
 *
 * What is worth being wrong about here is the scope. The reports carry names,
 * NIKs and FTW verdicts for a whole shift, and an `admin` or `manajer` reads
 * them for their own department only — decided on the server, whatever the
 * query string asks for.
 *
 *   bun --env-file=.env test src/modules/report/test/index.test.ts
 */

import {
  afterAll,
  beforeAll,
  describe,
  expect,
  setSystemTime,
  test,
} from "bun:test";
import ExcelJS from "exceljs";
import { Elysia } from "elysia";
import { and, eq, inArray } from "drizzle-orm";
import { REPORT_KINDS } from "@universe/contracts";

import { createSession, SESSION_COOKIE } from "../../auth/service";
import { db, schema } from "../../../db/index";
import { redis } from "../../../libs/redis";
import { localDate } from "../../muster/service";
import { reportRoutes } from "../index";

const app = new Elysia().use(reportRoutes);
const uid = () => crypto.randomUUID().slice(0, 8);
/** Digits only: a NIK is joined to savera's readings by its digits. */
const digits = () => String(Math.floor(Math.random() * 1e4)).padStart(4, "0");
const tag = `ZZ Laporan ${uid()}`;
/** A date nothing else in the database is rostered on. */
const DATE = "1998-03-03";
/** A date with a roster and no board. */
const NO_BOARD_DATE = "1998-03-04";
/** Induction Operators reads today alone, by the server's clock. */
const TODAY = localDate(new Date());
const YESTERDAY = localDate(new Date(Date.now() - 86_400_000));

const made = {
  users: [] as string[],
  roles: [] as string[],
  units: [] as string[],
  employees: [] as string[],
  cat: [] as {
    table: "unitClasses" | "unitTypes" | "unitModels" | "unitBrands";
    id: string;
  }[],
  companies: [] as string[],
  departments: [] as string[],
  positions: [] as string[],
  docs: [] as string[],
  rosterDocs: [] as string[],
  simperCodes: [] as string[],
};

let deptA: string, deptB: string;
let nikPlaced: string, nikLeftA: string, nikLeftB: string;
/** Spares the board left seatless whose SIMPERs reach only units that ask no
    FTW, or reach both kinds (owner, 2026-10-06). */
let nikDozerOnly: string, nikBoth: string;
/** Tapped in, FTW failed / never uploaded — Operator No FTW's own people. */
let nikTapFail: string, nikTapNoFtw: string;
/** Induction: held today in A and in B; and four who must not be listed —
    reactivated by hand, held yesterday, released, standby by hand. */
let nikHeldA: string, nikHeldB: string;
let nikReactivated: string, nikHeldYesterday: string;
let nikReleased: string, nikHandStandby: string;
/** Positions by their register ids: A's and B's share a name, and a third in A
    holds a comma, which only Both has. */
let posA: string, posB: string, posComma: string;
let unitPlaced: string,
  unitEmptyA: string,
  unitEmptyB: string,
  unitGlobal: string;

/**
 * A second company's department of the same name as Dept B, for one test: left
 * behind it would rename Dept B on every later sheet.
 */
async function withTwinOfDeptB(
  run: (twin: { id: string; code: string }) => Promise<void>
) {
  const [company] = await db
    .insert(schema.companies)
    .values({ name: `${tag} Twin`, code: `ZT${uid()}` })
    .returning({ id: schema.companies.id, code: schema.companies.code });
  const [twin] = await db
    .insert(schema.departments)
    .values({ name: `${tag} Dept B`, companyId: company!.id })
    .returning({ id: schema.departments.id });
  try {
    await run({ id: twin!.id, code: company!.code });
  } finally {
    await db
      .delete(schema.positions)
      .where(eq(schema.positions.departmentId, twin!.id));
    await db
      .delete(schema.departments)
      .where(eq(schema.departments.id, twin!.id));
    await db
      .delete(schema.companies)
      .where(eq(schema.companies.id, company!.id));
  }
}

const get = (path: string, cookie?: string) =>
  app.handle(
    new Request(`http://localhost${path}`, {
      headers: cookie ? { cookie } : {},
    })
  );

async function makeUser(opts: {
  scope: "all" | "dept" | "self";
  menuSlug?: "report" | "fleet-allocation";
  nik?: string;
}) {
  const [role] = await db
    .insert(schema.roles)
    .values({ slug: `zz-laporan-${uid()}`, name: tag, scope: opts.scope })
    .returning({ id: schema.roles.id });
  made.roles.push(role!.id);
  await db
    .insert(schema.rolePermissions)
    .values([
      { roleId: role!.id, menuSlug: opts.menuSlug ?? "report", mode: "view" },
    ]);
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

let all: string, deptAdmin: string, selfUser: string, noGrant: string;

beforeAll(async () => {
  if (redis.status === "end") await redis.connect();

  const [co] = await db
    .insert(schema.companies)
    .values({ name: `${tag} PT`, code: `ZL${uid()}` })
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
  const positions = await db
    .insert(schema.positions)
    .values([
      { name: `${tag} Operator`, departmentId: deptA, fleetAllocation: true },
      { name: `${tag} Operator`, departmentId: deptB, fleetAllocation: true },
      {
        name: `${tag} Operator, HD`,
        departmentId: deptA,
        fleetAllocation: true,
      },
    ])
    .returning({ id: schema.positions.id });
  made.positions.push(...positions.map((p) => p.id));
  [posA, posB, posComma] = positions.map((p) => p.id) as [
    string,
    string,
    string,
  ];

  const [cl] = await db
    .insert(schema.unitClasses)
    .values({ name: `${tag} K` })
    .returning({ id: schema.unitClasses.id });
  const [ty] = await db
    .insert(schema.unitTypes)
    .values({ name: `${tag} T` })
    .returning({ id: schema.unitTypes.id });
  const [mo] = await db
    .insert(schema.unitModels)
    .values({ name: `${tag} M` })
    .returning({ id: schema.unitModels.id });
  const [br] = await db
    .insert(schema.unitBrands)
    .values({ name: `${tag} B` })
    .returning({ id: schema.unitBrands.id });
  made.cat.push(
    { table: "unitClasses", id: cl!.id },
    { table: "unitTypes", id: ty!.id },
    { table: "unitModels", id: mo!.id },
    { table: "unitBrands", id: br!.id }
  );
  const catalogue = {
    classId: cl!.id,
    typeId: ty!.id,
    modelId: mo!.id,
    brandId: br!.id,
  };
  const units = await db
    .insert(schema.units)
    .values([
      { ...catalogue, code: `${tag}-P`, departmentId: deptA },
      { ...catalogue, code: `${tag}-EA`, departmentId: deptA },
      { ...catalogue, code: `${tag}-EB`, departmentId: deptB },
      { ...catalogue, code: `${tag}-G` },
    ])
    .returning({ id: schema.units.id });
  [unitPlaced, unitEmptyA, unitEmptyB, unitGlobal] = units.map((u) => u.id) as [
    string,
    string,
    string,
    string,
  ];
  made.units.push(...units.map((u) => u.id));

  /* Department B's empty seat asks for FTW; the site's own does not — a
     dozer, say. Each wants its own SIMPER code. */
  const codes = await db
    .insert(schema.simperCodes)
    .values([{ name: `${tag} OHT` }, { name: `${tag} DZ` }])
    .returning({ id: schema.simperCodes.id });
  const [codeFtw, codeNoFtw] = codes.map((c) => c.id) as [string, string];
  made.simperCodes.push(codeFtw, codeNoFtw);
  await db
    .update(schema.units)
    .set({ ftw: true, simperCodeId: codeFtw })
    .where(eq(schema.units.id, unitEmptyB));
  await db
    .update(schema.units)
    .set({ ftw: false, simperCodeId: codeNoFtw })
    .where(eq(schema.units.id, unitGlobal));

  nikPlaced = `9881${digits()}`;
  nikLeftA = `9882${digits()}`;
  nikLeftB = `9883${digits()}`;
  nikDozerOnly = `9884${digits()}`;
  nikBoth = `9885${digits()}`;
  nikTapFail = `9886${digits()}`;
  nikTapNoFtw = `9887${digits()}`;
  const people = await db
    .insert(schema.employees)
    .values([
      {
        nik: nikPlaced,
        name: `${tag} Placed`,
        companyId: co!.id,
        departmentId: deptA,
        positionId: posA,
      },
      {
        nik: nikLeftA,
        name: `${tag} Left A`,
        companyId: co!.id,
        departmentId: deptA,
        positionId: posA,
      },
      {
        nik: nikLeftB,
        name: `${tag} Left B`,
        companyId: co!.id,
        departmentId: deptB,
        positionId: posB,
      },
      {
        nik: nikDozerOnly,
        name: `${tag} Dozer Only`,
        companyId: co!.id,
        departmentId: deptA,
        positionId: posA,
      },
      {
        nik: nikBoth,
        name: `${tag} Both`,
        companyId: co!.id,
        departmentId: deptA,
        positionId: posComma,
      },
      {
        nik: nikTapFail,
        name: `${tag} Tap Fail`,
        companyId: co!.id,
        departmentId: deptA,
        positionId: posA,
      },
      {
        nik: nikTapNoFtw,
        name: `${tag} Tap No FTW`,
        companyId: co!.id,
        departmentId: deptA,
        positionId: posA,
      },
    ])
    .returning({ id: schema.employees.id });
  made.employees.push(...people.map((p) => p.id));
  const [
    opPlaced,
    opLeftA,
    opLeftB,
    opDozerOnly,
    opBoth,
    opTapFail,
    opTapNoFtw,
  ] = people.map((p) => p.id) as [
    string,
    string,
    string,
    string,
    string,
    string,
    string,
  ];
  await db.insert(schema.employeeSkills).values([
    /* The two left without a seat can reach an FTW seat, so the No FTW
       report holds them to it. */
    { employeeId: opLeftA, simperCodeId: codeFtw },
    { employeeId: opLeftB, simperCodeId: codeFtw },
    { employeeId: opDozerOnly, simperCodeId: codeNoFtw },
    { employeeId: opBoth, simperCodeId: codeFtw },
    { employeeId: opBoth, simperCodeId: codeNoFtw },
    { employeeId: opTapFail, simperCodeId: codeFtw },
    { employeeId: opTapNoFtw, simperCodeId: codeFtw },
  ]);

  all = await makeUser({ scope: "all" });
  deptAdmin = await makeUser({ scope: "dept", nik: nikLeftA });
  selfUser = await makeUser({ scope: "self", nik: nikLeftB });
  noGrant = await makeUser({ scope: "all", menuSlug: "fleet-allocation" });

  const rosterDocs = await db
    .insert(schema.rosterDocuments)
    .values(
      [deptA, deptB].map((departmentId) => ({
        departmentId,
        month: `${DATE.slice(0, 7)}-01`,
        fileName: `${tag}.xlsx`,
        uploadedBy: made.users[0]!,
      }))
    )
    .returning({
      id: schema.rosterDocuments.id,
      departmentId: schema.rosterDocuments.departmentId,
    });
  made.rosterDocs.push(...rosterDocs.map((d) => d.id));
  const docOf = (dept: string) =>
    rosterDocs.find((d) => d.departmentId === dept)!.id;
  await db.insert(schema.rosterDays).values(
    [DATE, NO_BOARD_DATE].flatMap((date) => [
      {
        documentId: docOf(deptA),
        employeeId: opPlaced,
        date,
        code: "D" as const,
      },
      {
        documentId: docOf(deptA),
        employeeId: opLeftA,
        date,
        code: "D" as const,
      },
      {
        documentId: docOf(deptB),
        employeeId: opLeftB,
        date,
        code: "D" as const,
      },
      {
        documentId: docOf(deptA),
        employeeId: opDozerOnly,
        date,
        code: "D" as const,
      },
      {
        documentId: docOf(deptA),
        employeeId: opBoth,
        date,
        code: "D" as const,
      },
      {
        documentId: docOf(deptA),
        employeeId: opTapFail,
        date,
        code: "D" as const,
      },
      {
        documentId: docOf(deptA),
        employeeId: opTapNoFtw,
        date,
        code: "D" as const,
      },
    ])
  );

  /* Operator No FTW lists only people who tapped in (owner, 2026-10-09), so
     its own fixtures tap; Placed and Left A/B stay untapped for the No
     Finger and No Equipment tests. */
  await db.insert(schema.fingerReadings).values(
    [DATE, NO_BOARD_DATE].flatMap((date) =>
      [nikTapFail, nikTapNoFtw, nikBoth, nikDozerOnly].map((nik) => ({
        nik,
        date,
        firstInAt: `${date} 05:00:00`,
      }))
    )
  );

  await db.insert(schema.ftwReadings).values(
    [nikLeftA, nikTapFail].map((nik) => ({
      nik,
      date: DATE,
      name: `${tag} FTW`,
      ftwDecision: "FTW Perlu Tindak Lanjut",
      sleepCategory: "Tidak Boleh Bekerja",
    }))
  );

  const [doc] = await db
    .insert(schema.fleetActualDocuments)
    .values({ date: DATE, shift: "day" })
    .returning({ id: schema.fleetActualDocuments.id });
  made.docs.push(doc!.id);
  await db.insert(schema.fleetActualSlots).values([
    {
      documentId: doc!.id,
      unitId: unitPlaced,
      employeeId: opPlaced,
      source: "plan",
      transportCode: "UD BU 09",
      workArea: "KASTURI - KOLAM",
    },
    { documentId: doc!.id, unitId: unitEmptyA, employeeId: null, source: null },
    { documentId: doc!.id, unitId: unitEmptyB, employeeId: null, source: null },
    { documentId: doc!.id, unitId: unitGlobal, employeeId: null, source: null },
  ]);

  nikHeldA = `9891${digits()}`;
  nikHeldB = `9892${digits()}`;
  nikReactivated = `9893${digits()}`;
  nikHeldYesterday = `9894${digits()}`;
  nikReleased = `9895${digits()}`;
  nikHandStandby = `9896${digits()}`;
  const inductees = await db
    .insert(schema.employees)
    .values(
      (
        [
          [nikHeldA, "Held A", deptA, posA, "standby"],
          [nikHeldB, "Held B", deptB, posB, "standby"],
          [nikReactivated, "Reactivated", deptA, posA, "aktif"],
          [nikHeldYesterday, "Held Yesterday", deptA, posA, "standby"],
          [nikReleased, "Released", deptA, posA, "standby"],
          [nikHandStandby, "Hand Standby", deptA, posA, "standby"],
        ] as const
      ).map(([nik, name, departmentId, positionId, status]) => ({
        nik,
        name: `${tag} ${name}`,
        companyId: co!.id,
        departmentId,
        positionId,
        status,
      }))
    )
    .returning({ id: schema.employees.id });
  made.employees.push(...inductees.map((p) => p.id));
  const [heldA, heldB, reactivated, heldYesterday, released] = inductees.map(
    (p) => p.id
  ) as [string, string, string, string, string];
  await db.insert(schema.inductionHolds).values([
    { employeeId: heldA, date: TODAY },
    { employeeId: heldB, date: TODAY },
    { employeeId: reactivated, date: TODAY },
    { employeeId: heldYesterday, date: YESTERDAY },
    { employeeId: released, date: TODAY, releasedAt: new Date() },
  ]);
  await db.insert(schema.ftwReadings).values({
    nik: nikHeldA,
    date: TODAY,
    name: `${tag} FTW`,
    ftwDecision: "FTW Perlu Tindak Lanjut",
    sleepCategory: "Istirahat Minimal 1 Jam",
  });
});

afterAll(async () => {
  await db
    .delete(schema.ftwReadings)
    .where(
      inArray(schema.ftwReadings.nik, [
        nikPlaced,
        nikLeftA,
        nikLeftB,
        nikTapFail,
        nikHeldA,
      ])
    );
  await db
    .delete(schema.fingerReadings)
    .where(
      inArray(schema.fingerReadings.nik, [
        nikTapFail,
        nikTapNoFtw,
        nikBoth,
        nikDozerOnly,
      ])
    );
  if (made.docs.length)
    await db
      .delete(schema.fleetActualDocuments)
      .where(inArray(schema.fleetActualDocuments.id, made.docs));
  if (made.rosterDocs.length)
    await db
      .delete(schema.rosterDocuments)
      .where(inArray(schema.rosterDocuments.id, made.rosterDocs));
  if (made.employees.length)
    await db
      .delete(schema.employees)
      .where(inArray(schema.employees.id, made.employees));
  if (made.units.length)
    await db.delete(schema.units).where(inArray(schema.units.id, made.units));
  if (made.simperCodes.length)
    await db
      .delete(schema.simperCodes)
      .where(inArray(schema.simperCodes.id, made.simperCodes));
  for (const c of made.cat)
    await db.delete(schema[c.table]).where(eq(schema[c.table].id, c.id));
  if (made.positions.length)
    await db
      .delete(schema.positions)
      .where(inArray(schema.positions.id, made.positions));
  if (made.departments.length)
    await db
      .delete(schema.departments)
      .where(inArray(schema.departments.id, made.departments));
  if (made.companies.length)
    await db
      .delete(schema.companies)
      .where(inArray(schema.companies.id, made.companies));
  if (made.users.length)
    await db.delete(schema.users).where(inArray(schema.users.id, made.users));
  if (made.roles.length)
    await db.delete(schema.roles).where(inArray(schema.roles.id, made.roles));
});

type Report = {
  kind: string;
  date: string;
  shift: string | null;
  department: { id: string; name: string } | null;
  boardGenerated: boolean;
  rows: Record<string, string>[];
  positions: string[];
};

const read = async (res: Response) => (await res.json()) as Report;

describe("who may read a report", () => {
  test("no session is 401, and a role without the grant is 403", async () => {
    const path = `/reports/final-validation?date=${DATE}&shift=day`;
    expect((await get(path)).status).toBe(401);
    expect((await get(path, noGrant)).status).toBe(403);
    expect((await get("/reports/departments", noGrant)).status).toBe(403);
  });

  test("an unknown report or a malformed date is refused, not guessed", async () => {
    expect(
      (await get(`/reports/nope?date=${DATE}&shift=day`, all)).status
    ).toBe(422);
    expect(
      (await get(`/reports/final-validation?date=03-03-1998&shift=day`, all))
        .status
    ).toBe(422);
  });

  test("a self-scoped role reads nobody's report", async () => {
    const res = await get(
      `/reports/final-validation?date=${DATE}&shift=day`,
      selfUser
    );
    expect(res.status).toBe(403);

    /* Scope is decided before the query is: a caller with no right to the
       report learns nothing more from it, however it asks. */
    expect((await get(`/reports/final-validation`, selfUser)).status).toBe(403);
  });
});

describe("a department-scoped role", () => {
  test("is narrowed to its own department without asking", async () => {
    const res = await get(
      `/reports/equipment-no-operator?date=${DATE}&shift=day`,
      deptAdmin
    );
    expect(res.status).toBe(200);
    const body = await read(res);
    expect(body.department?.id).toBe(deptA);
    expect(body.rows.map((r) => r.unit)).toEqual([`${tag}-EA`]);
  });

  test("cannot ask for another department's", async () => {
    const res = await get(
      `/reports/equipment-no-operator?date=${DATE}&shift=day&department=${deptB}`,
      deptAdmin
    );
    expect(res.status).toBe(403);
  });

  test("the export is narrowed the same way", async () => {
    const res = await get(
      `/reports/equipment-no-operator/export?date=on.${DATE}&shift=in.day&department=in.${deptB}`,
      deptAdmin
    );
    expect(res.status).toBe(403);
  });

  test("reads only its own department's people on every person report", async () => {
    for (const kind of [
      "final-validation",
      "operator-no-equipment",
      "operator-no-ftw",
      "operator-no-finger",
    ]) {
      const res = await get(
        `/reports/${kind}?date=${DATE}&shift=day`,
        deptAdmin
      );
      if (res.status === 422) return; // no deadline configured for the shift
      const body = await read(res);
      expect(body.department?.id).toBe(deptA);
      expect(body.rows.map((r) => r.nik)).not.toContain(nikLeftB);
      expect(body.rows.every((r) => r.department === `${tag} Dept A`)).toBe(
        true
      );
    }
  });

  test("is offered its own department and no other", async () => {
    const res = await get("/reports/departments", deptAdmin);
    const list = (await res.json()) as { id: string }[];
    expect(list.map((d) => d.id)).toEqual([deptA]);
  });
});

describe("Equipment No Operator", () => {
  test("lists every empty seat on the board, including the site's own", async () => {
    const body = await read(
      await get(`/reports/equipment-no-operator?date=${DATE}&shift=day`, all)
    );
    expect(body.boardGenerated).toBe(true);
    const mine = body.rows.map((r) => r.unit).filter((u) => u?.startsWith(tag));
    expect(mine.sort()).toEqual([`${tag}-EA`, `${tag}-EB`, `${tag}-G`].sort());
  });

  test("says so when the board was never built", async () => {
    const body = await read(
      await get(
        `/reports/equipment-no-operator?date=${NO_BOARD_DATE}&shift=day`,
        all
      )
    );
    expect(body.boardGenerated).toBe(false);
    expect(body.rows).toEqual([]);
  });
});

describe("the person reports", () => {
  /* The finger and FTW rules need the timeline's deadlines; a database
     without them answers 422, which the route states rather than guessing. */
  const person = async (kind: string, query = "") => {
    const res = await get(
      `/reports/${kind}?date=${DATE}&shift=day${query}`,
      all
    );
    if (res.status === 422) return null;
    expect(res.status).toBe(200);
    return read(res);
  };

  test("Final Validation names the seat, or SPARE", async () => {
    const body = await person("final-validation", `&department=${deptA}`);
    if (!body) return;
    expect(body.department).toEqual({ id: deptA, name: `${tag} Dept A` });
    const byNik = new Map(body.rows.map((r) => [r.nik, r]));
    expect(byNik.get(nikPlaced)).toMatchObject({
      unit: `${tag}-P`,
      bus: "UD BU 09",
      location: "KASTURI - KOLAM",
      department: `${tag} Dept A`,
    });
    /* Left A never tapped and holds no seat: not in the final result
       (owner, 2026-10-11). Placed never tapped either, but holds a unit. */
    expect(byNik.has(nikLeftA)).toBe(false);
    /* Department B's operator is not on department A's sheet. */
    expect(byNik.has(nikLeftB)).toBe(false);
  });

  /* The phone's narrowing to one position (owner, 2026-10-11). The choices
     stay whole whatever is chosen. */
  test("Final Validation narrows to one position, and offers them all", async () => {
    const whole = await person("final-validation");
    if (!whole) return;
    expect(whole.positions.length).toBeGreaterThan(0);
    const chosen = whole.positions[0]!;

    const narrowed = await person(
      "final-validation",
      `&position=${encodeURIComponent(chosen)}`
    );
    expect(narrowed!.rows.length).toBeGreaterThan(0);
    expect(narrowed!.rows.every((r) => r.position === chosen)).toBe(true);
    expect(narrowed!.positions).toEqual(whole.positions);
  });

  /* Placed and Left A/B never tapped in: the unplaced are the No Finger
     report's, not this one's (owner, 2026-10-07). The rule's other halves
     are proven case by case in rows.test.ts. */
  test("Operator No Equipment leaves out whoever never tapped in", async () => {
    const body = await person("operator-no-equipment");
    if (!body) return;
    const niks = body.rows.map((r) => r.nik);
    expect(niks).not.toContain(nikLeftA);
    expect(niks).not.toContain(nikLeftB);
    expect(niks).not.toContain(nikPlaced);
    const noFinger = await person("operator-no-finger");
    const absent = noFinger!.rows.map((r) => r.nik);
    expect(absent).toContain(nikLeftA);
    expect(absent).toContain(nikLeftB);
  });

  test("Operator No FTW prints savera's category, or Belum FTW", async () => {
    const body = await person("operator-no-ftw");
    if (!body) return;
    const status = new Map(body.rows.map((r) => [r.nik, r.saveraStatus]));
    expect(status.get(nikTapFail)).toBe("Tidak Boleh Bekerja");
    expect(status.get(nikTapNoFtw)).toBe("Belum FTW");
  });

  test("Operator No FTW carries savera's decision, null with no reading", async () => {
    const body = await person("operator-no-ftw");
    if (!body) return;
    const decision = new Map(body.rows.map((r) => [r.nik, r.ftwDecision]));
    expect(decision.get(nikTapFail)).toBe("FTW Perlu Tindak Lanjut");
    expect(decision.get(nikTapNoFtw)).toBeNull();
  });

  /* Owner, 2026-10-09: the report lists who came and could not work. Left
     A failed FTW and Left B never uploaded, but neither tapped in — they are
     Operator No Finger's, not this report's. */
  test("Operator No FTW leaves out whoever never tapped in", async () => {
    const body = await person("operator-no-ftw");
    if (!body) return;
    const niks = body.rows.map((r) => r.nik);
    expect(niks).not.toContain(nikLeftA);
    expect(niks).not.toContain(nikLeftB);
  });

  /*
   * The trial of 2026-10-05: dozer and small-exca spares the board left
   * seatless were listed "Belum FTW", though no seat they could fill asks for
   * FTW — the engine never held it against them. With no seat and no
   * standing unit, FTW applies only if a unit they hold a SIMPER for asks
   * for it (owner, 2026-10-06).
   */
  test("Operator No FTW leaves out a spare whose every unit asks no FTW", async () => {
    const body = await person("operator-no-ftw");
    if (!body) return;
    const niks = body.rows.map((r) => r.nik);
    expect(niks).not.toContain(nikDozerOnly);
    /* One FTW seat within reach is enough: FTW is what kept him off it. */
    expect(niks).toContain(nikBoth);
  });

  test("…and on a date with no board, by the units in service", async () => {
    const res = await get(
      `/reports/operator-no-ftw?date=${NO_BOARD_DATE}&shift=day`,
      all
    );
    if (res.status === 422) return;
    const niks = (await read(res)).rows.map((r) => r.nik);
    expect(niks).not.toContain(nikDozerOnly);
    expect(niks).toContain(nikBoth);
  });

  test("Operator No Finger reads No Finger for nobody tapping", async () => {
    const body = await person("operator-no-finger");
    if (!body) return;
    const mine = body.rows.filter((r) =>
      [nikPlaced, nikLeftA, nikLeftB].includes(r.nik!)
    );
    expect(mine).toHaveLength(3);
    expect(new Set(mine.map((r) => r.jamIn))).toEqual(new Set(["No Finger"]));
    expect(mine[0]).toMatchObject({ roster: "D" });
  });
});

describe("the export", () => {
  test("is the report as a workbook, named for what it holds", async () => {
    const res = await get(
      `/reports/equipment-no-operator/export?date=on.${DATE}&shift=in.day&department=in.${deptA}`,
      all
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("content-disposition")).toBe(
      `attachment; filename="equipment-no-operator-${DATE}-siang.xlsx"`
    );
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await res.arrayBuffer());
    const ws = wb.worksheets[0]!;
    expect(ws.getCell("A1").value).toBe("EQUIPMENT NO OPERATOR REPORT");
    expect(ws.getCell("C5").value).toBe(`${tag} Dept A`);
    expect(ws.getCell("B7").value).toBe(`${tag}-EA`);
    expect(ws.getCell("B8").value).toBeNull();
  });
});

describe("Induction Operators", () => {
  const induction = (query = "", cookie = all) =>
    get(`/reports/induction-operators${query ? `?${query}` : ""}`, cookie);

  test("reads today with no date and no shift asked", async () => {
    const res = await induction();
    expect(res.status).toBe(200);
    const body = await read(res);
    expect(body.date).toBe(TODAY);
    expect(body.shift).toBeNull();
  });

  /* The rule the Employees screen's "Standby · Induksi" badge reads: held
     today, the hold still open, and still on standby (owner, 2026-10-30). */
  test("lists who is held on standby for induction today, and no one else", async () => {
    const body = await read(await induction());
    const niks = body.rows.map((r) => r.nik);
    expect(niks).toContain(nikHeldA);
    expect(niks).toContain(nikHeldB);
    expect(niks).not.toContain(nikReactivated);
    expect(niks).not.toContain(nikHeldYesterday);
    expect(niks).not.toContain(nikReleased);
    expect(niks).not.toContain(nikHandStandby);
  });

  test("prints ROSTER as IN and JAM TIDUR from today's FTW", async () => {
    const body = await read(await induction(`department=${deptA}`));
    expect(body.rows).toEqual([
      {
        nik: nikHeldA,
        name: `${tag} Held A`,
        position: `${tag} Operator`,
        roster: "IN",
        department: `${tag} Dept A`,
        sleepStatus: "Istirahat Minimal 1 Jam",
        remarks: "",
      },
    ]);
  });

  test("today's date may be named; any other is refused, not swapped", async () => {
    expect((await induction(`date=${TODAY}`)).status).toBe(200);
    const res = await induction(`date=${YESTERDAY}`);
    expect(res.status).toBe(422);
    expect(((await res.json()) as { code: string }).code).toBe("today_only");
  });

  test("a department-scoped role reads only its own department", async () => {
    const body = await read(await induction("", deptAdmin));
    expect(body.department?.id).toBe(deptA);
    const niks = body.rows.map((r) => r.nik);
    expect(niks).toContain(nikHeldA);
    expect(niks).not.toContain(nikHeldB);
    expect((await induction(`department=${deptB}`, deptAdmin)).status).toBe(
      403
    );
    expect((await induction("", selfUser)).status).toBe(403);
  });

  test("the workbook is the template's, with no Shift row", async () => {
    const res = await get(
      `/reports/induction-operators/export?department=in.${deptA}`,
      all
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("content-disposition")).toBe(
      `attachment; filename="induction-operators-${TODAY}.xlsx"`
    );
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await res.arrayBuffer());
    const ws = wb.worksheets[0]!;
    expect(ws.getCell("A1").value).toBe("OPERATOR INDUKSI");
    expect(ws.getCell("B3").value).toBe("Date");
    expect(ws.getCell("B4").value).toBeNull();
    expect(ws.getCell("C5").value).toBe(`${tag} Dept A`);
    expect(ws.getRow(6).values).toEqual([
      undefined,
      "NO",
      "NIK",
      "NAMA LENGKAP",
      "POSISI",
      "ROSTER",
      "DEPARTMENT",
      "JAM TIDUR",
      "KETERANGAN",
    ]);
    expect(ws.getCell("B7").value).toBe(nikHeldA);
    expect(ws.getCell("E7").value).toBe("IN");
    expect(ws.getCell("G7").value).toBe("Istirahat Minimal 1 Jam");
  });
});

describe("a per-shift report", () => {
  test("still needs its date and its shift", async () => {
    expect((await get(`/reports/final-validation?shift=day`, all)).status).toBe(
      422
    );
    expect(
      (await get(`/reports/final-validation?date=${DATE}`, all)).status
    ).toBe(422);
  });
});

/** The web's list (#216): server paging over the same rows as the phone's read. */
type ReportListBody = {
  kind: string;
  date: string;
  shift: string | null;
  boardGenerated: boolean;
  rows: Record<string, string>[];
  total: number;
  page: number;
  pageSize: number;
  positions: { id: string; name: string }[];
  chosenPositions: { id: string; name: string }[];
};

const list = async (kind: string, query = "", cookie = all) => {
  const res = await get(
    `/reports/${kind}/list${query ? `?${query}` : ""}`,
    cookie
  );
  expect(res.status).toBe(200);
  return (await res.json()) as ReportListBody;
};

/* Department A's and B's empty seats and the site's own: three rows on this
   board, all of them ours on a date nothing else uses. */
const board = () => `date=on.${DATE}&shift=in.day`;

describe("the report list", () => {
  test("cuts one page out of the report and counts it whole", async () => {
    const whole = await read(
      await get(`/reports/equipment-no-operator?date=${DATE}&shift=day`, all)
    );
    const body = await list("equipment-no-operator", `${board()}&pageSize=2`);
    expect(body).toMatchObject({
      kind: "equipment-no-operator",
      date: DATE,
      shift: "day",
      boardGenerated: true,
      total: 3,
      page: 1,
      pageSize: 2,
    });
    expect(body.rows).toEqual(whole.rows.slice(0, 2));

    const second = await list(
      "equipment-no-operator",
      `${board()}&pageSize=2&page=2`
    );
    expect(second.rows).toEqual(whole.rows.slice(2));
  });

  test("opens on page 1 of 10 rows", async () => {
    const body = await list("equipment-no-operator", board());
    expect(body).toMatchObject({ total: 3, page: 1, pageSize: 10 });
    expect(body.rows).toHaveLength(3);
  });

  test("answers a page past the end with no rows and the true total", async () => {
    const body = await list("equipment-no-operator", `${board()}&page=9`);
    expect(body).toMatchObject({ rows: [], total: 3, page: 9 });
  });
});

/* Search (#217): the reports about people by name and NIK, Equipment No
   Operator by unit code, Final Validation by all three. */
describe("the report list's search", () => {
  const search = (kind: string, q: string, query = board()) =>
    list(kind, `${query}&pageSize=25&q=${encodeURIComponent(q)}`);

  test("matches the unit code on Equipment No Operator, case aside", async () => {
    const body = await search(
      "equipment-no-operator",
      `${tag}-e`.toLowerCase()
    );
    expect(body.total).toBe(2);
    expect(body.rows.map((r) => r.unit).sort()).toEqual([
      `${tag}-EA`,
      `${tag}-EB`,
    ]);
  });

  test("matches name and NIK on the reports about people, case aside", async () => {
    for (const kind of ["operator-no-finger", "final-validation"]) {
      const byName = await search(kind, `${tag} PLACED`.toUpperCase());
      expect(byName.rows.map((r) => r.nik)).toEqual([nikPlaced]);
      const byNik = await search(kind, nikPlaced);
      expect(byNik.rows.map((r) => r.nik)).toEqual([nikPlaced]);
    }
    /* Placed tapped nowhere, so he is on neither of these; the fixtures that
       tapped are. */
    for (const kind of ["operator-no-ftw", "operator-no-equipment"]) {
      const whole = await list(kind, `${board()}&pageSize=25`);
      expect(whole.total).toBeGreaterThan(0);
      const one = whole.rows[0]!;
      expect((await search(kind, one.name!.toLowerCase())).rows).toContainEqual(
        one
      );
      expect((await search(kind, one.nik!)).rows).toEqual([one]);
    }
  });

  test("matches the unit on Final Validation", async () => {
    const body = await search("final-validation", `${tag}-p`);
    expect(body.rows.map((r) => r.nik)).toEqual([nikPlaced]);
  });

  test("matches name and NIK on Induction Operators", async () => {
    const byName = await search("induction-operators", `${tag} held a`, "");
    expect(byName.rows.map((r) => r.nik)).toEqual([nikHeldA]);
    const byNik = await search("induction-operators", nikHeldB, "");
    expect(byNik.rows.map((r) => r.nik)).toEqual([nikHeldB]);
  });

  test("counts and pages what matched; a blank search is none", async () => {
    const page = await list(
      "equipment-no-operator",
      `${board()}&q=${encodeURIComponent(`${tag}-e`)}&pageSize=1&page=2`
    );
    expect(page).toMatchObject({ total: 2, page: 2 });
    expect(page.rows).toHaveLength(1);
    expect((await search("equipment-no-operator", "  ")).total).toBe(3);
    expect((await search("equipment-no-operator", "no such unit")).total).toBe(
      0
    );
  });

  test("leaves the phone's read alone", async () => {
    const body = await read(
      await get(
        `/reports/equipment-no-operator?date=${DATE}&shift=day&q=nothing`,
        all
      )
    );
    expect(body.rows).toHaveLength(3);
  });
});

/* The site's clock is the server's. Set to the board's own day, so a bare
   address is that board at 11:59 and the night after it at noon. */
describe("the report list's Tanggal and Shift", () => {
  const at = async (time: string, query = "") => {
    setSystemTime(new Date(time));
    try {
      return await list("equipment-no-operator", query);
    } finally {
      setSystemTime();
    }
  };

  test("opens on today and the desk shift: day before noon, night from noon", async () => {
    expect(await at("1998-03-03T11:59:00")).toMatchObject({
      date: DATE,
      shift: "day",
      total: 3,
    });
    expect(await at("1998-03-03T12:00:00")).toMatchObject({
      date: DATE,
      shift: "night",
      boardGenerated: false,
      total: 0,
    });
  });

  test("reads today, yesterday and now by the site's clock", async () => {
    expect(
      await at("1998-03-04T00:30:00", "date=today&shift=in.now")
    ).toMatchObject({ date: NO_BOARD_DATE, shift: "day" });
    expect(
      await at("1998-03-04T00:30:00", "date=yesterday&shift=in.night")
    ).toMatchObject({ date: DATE, shift: "night" });
  });

  test("takes one day and one shift; anything wider is the default", async () => {
    for (const wider of [
      "date=all&shift=all",
      `date=between.${DATE},${NO_BOARD_DATE}&shift=in.day,night`,
      `date=${DATE}&shift=notin.night`,
      "date=on.1998-02-30&shift=in.evening",
      "date=last.7&shift=empty",
    ])
      expect(await at("1998-03-04T09:00:00", wider)).toMatchObject({
        date: NO_BOARD_DATE,
        shift: "day",
      });
  });

  /* Postgres has no year 0: asked as a date it would be a 500. */
  test("reads year 0000 as malformed", async () => {
    for (const suffix of ["list", "export"])
      expect(
        (
          await get(
            `/reports/equipment-no-operator/${suffix}?date=on.0000-01-01&shift=in.day`,
            all
          )
        ).status
      ).toBe(200);
    expect(await at("1998-03-04T09:00:00", "date=on.0000-01-01")).toMatchObject(
      { date: NO_BOARD_DATE }
    );
  });

  test("takes any one day, past or future", async () => {
    const body = await list(
      "equipment-no-operator",
      "date=on.2999-01-01&shift=in.night"
    );
    expect(body).toMatchObject({
      date: "2999-01-01",
      shift: "night",
      boardGenerated: false,
      total: 0,
    });
  });
});

describe("the report list's states and refusals", () => {
  test("Induction Operators ignores a date and a shift, never a 422", async () => {
    for (const query of [
      "",
      `date=on.${DATE}&shift=in.night`,
      "date=yesterday&shift=in.day",
      "date=nonsense&shift=nonsense",
    ]) {
      const body = await list(
        "induction-operators",
        `${query}&department=in.${deptA}&pageSize=25`
      );
      expect(body).toMatchObject({
        date: TODAY,
        shift: null,
        boardGenerated: false,
        total: 1,
      });
      expect(body.rows.map((r) => r.nik)).toEqual([nikHeldA]);
    }
  });

  test("says when the board was never built", async () => {
    const body = await list(
      "equipment-no-operator",
      `date=on.${NO_BOARD_DATE}&shift=in.day`
    );
    expect(body).toMatchObject({ boardGenerated: false, rows: [], total: 0 });
  });

  test("refuses a shift the timeline gives no deadline", async () => {
    const ids = (
      await db
        .select({ id: schema.timelineStages.id })
        .from(schema.timelineStages)
        .where(
          and(
            eq(schema.timelineStages.action, "finger-in"),
            eq(schema.timelineStages.active, true)
          )
        )
    ).map((r) => r.id);
    const setActive = async (active: boolean) => {
      if (ids.length)
        await db
          .update(schema.timelineStages)
          .set({ active })
          .where(inArray(schema.timelineStages.id, ids));
    };
    await setActive(false);
    try {
      for (const suffix of ["list", "export"]) {
        const res = await get(
          `/reports/final-validation/${suffix}?date=on.${DATE}&shift=in.day`,
          all
        );
        expect(res.status).toBe(422);
        expect(((await res.json()) as { code: string }).code).toBe(
          "no_deadline"
        );
      }
    } finally {
      await setActive(true);
    }
  });
});

/* Departemen (#218): any of / none of, under the report's own scope rule. */
describe("the report list's Departemen", () => {
  const PEOPLE = REPORT_KINDS.filter((k) => k !== "equipment-no-operator");

  /** A report's rows on the board's day, narrowed or whole. */
  const rowsOf = async (kind: string, department?: string, cookie = all) =>
    (
      await list(
        kind,
        `${board()}&pageSize=100${department ? `&department=${department}` : ""}`,
        cookie
      )
    ).rows;

  const units = async (department?: string) =>
    (await rowsOf("equipment-no-operator", department)).map((r) => r.unit);

  test("narrows Equipment No Operator by the unit's department", async () => {
    expect(await units(`in.${deptB}`)).toEqual([`${tag}-EB`]);
    /* Several at once; the unit with no department is nobody's. */
    expect(await units(`in.${deptA},${deptB}`)).toEqual([
      `${tag}-EA`,
      `${tag}-EB`,
    ]);
    expect(await units(`notin.${deptA}`)).toEqual([`${tag}-EB`]);
  });

  test("lists a unit with no department only when unfiltered", async () => {
    expect(await units()).toContain(`${tag}-G`);
    for (const filter of [
      `in.${deptA}`,
      `notin.${deptA}`,
      `notin.${deptA},${deptB}`,
    ])
      expect(await units(filter)).not.toContain(`${tag}-G`);
  });

  /* The department each row prints is the operator's, so the narrowed sheet is
     the whole one filtered by it. */
  test("narrows every report about people by the operator's department", async () => {
    const [a, b] = [`${tag} Dept A`, `${tag} Dept B`];
    for (const kind of PEOPLE) {
      const whole = await rowsOf(kind);
      const kept = (keep: (department: string) => boolean) =>
        whole.filter((r) => keep(r.department!));
      expect(await rowsOf(kind, `in.${deptA}`)).toEqual(kept((d) => d === a));
      expect(await rowsOf(kind, `in.${deptB}`)).toEqual(kept((d) => d === b));
      expect(await rowsOf(kind, `in.${deptA},${deptB}`)).toEqual(
        kept((d) => d === a || d === b)
      );
      expect(await rowsOf(kind, `notin.${deptA}`)).toEqual(
        kept((d) => d !== a)
      );
    }
    /* And the fixtures do put people on both sides. */
    const finger = async (department: string) =>
      (await rowsOf("operator-no-finger", department)).map((r) => r.nik);
    expect(await finger(`in.${deptB}`)).toEqual([nikLeftB]);
    expect(await finger(`notin.${deptA}`)).toEqual([nikLeftB]);
    expect((await finger(`in.${deptA},${deptB}`)).sort()).toEqual(
      [nikPlaced, nikLeftA, nikLeftB].sort()
    );
    const induction = (await rowsOf("induction-operators", `in.${deptB}`)).map(
      (r) => r.nik
    );
    expect(induction).toEqual([nikHeldB]);
  });

  /** A refusal's status and code. */
  const refusal = async (path: string, cookie: string) => {
    const res = await get(path, cookie);
    const { code } = (await res.json()) as { code?: string };
    return { status: res.status, code };
  };
  const webRoutes = REPORT_KINDS.flatMap((kind) =>
    ["list", "export"].map(
      (route) => `/reports/${kind}/${route}?${board()}&department=`
    )
  );

  test("applies a scoped role's own department, asked for or not", async () => {
    const own = [`${tag}-EA`];
    for (const filter of [undefined, `in.${deptA}`])
      expect(
        (await rowsOf("equipment-no-operator", filter, deptAdmin)).map(
          (r) => r.unit
        )
      ).toEqual(own);
    for (const kind of PEOPLE) {
      const rows = await rowsOf(kind, `in.${deptA}`, deptAdmin);
      expect(rows).toEqual(await rowsOf(kind, undefined, deptAdmin));
      expect(rows.every((r) => r.department === `${tag} Dept A`)).toBe(true);
    }
  });

  test("refuses a scoped role any other department, on every web route", async () => {
    const asked = [
      `in.${deptB}`,
      `in.${deptA},${deptB}`,
      `notin.${deptB}`,
      /* None of mine is every other one. */
      `notin.${deptA}`,
      /* An id that names nothing is still not theirs: nothing is learnt. */
      `in.${crypto.randomUUID()}`,
      `in.nonsense`,
    ];
    for (const route of webRoutes)
      for (const filter of asked)
        expect(await refusal(route + filter, deptAdmin)).toEqual({
          status: 403,
          code: "forbidden",
        });
  });

  test("reads nothing for a self role, filtered or not", async () => {
    for (const route of webRoutes)
      for (const filter of ["", `in.${deptB}`, `notin.${deptA}`])
        expect((await get(route + filter, selfUser)).status).toBe(403);
    expect(await (await get("/reports/departments", selfUser)).json()).toEqual(
      []
    );
  });

  test("keeps the same rule on the phone's route", async () => {
    for (const kind of REPORT_KINDS) {
      const path = `/reports/${kind}?${
        kind === "induction-operators" ? "" : `date=${DATE}&shift=day&`
      }department=`;
      expect((await get(path + deptB, deptAdmin)).status).toBe(403);
      expect((await get(path + crypto.randomUUID(), deptAdmin)).status).toBe(
        403
      );
      expect((await get(path + deptB, selfUser)).status).toBe(403);
      /* The phone still asks with a bare id, and never in the grammar. */
      expect((await get(`${path}in.${deptB}`, all)).status).toBe(422);
    }
  });

  test("refuses an id that names no department", async () => {
    const ghost = crypto.randomUUID();
    for (const route of webRoutes)
      for (const filter of [
        `in.${ghost}`,
        `notin.${ghost}`,
        `in.${deptA},${ghost}`,
        "in.nonsense",
      ])
        expect(await refusal(route + filter, all)).toEqual({
          status: 422,
          code: "department_not_found",
        });
  });

  /* ADR-0012: a malformed value is its default, which is no filter. */
  test("reads a malformed Departemen as no filter, never as a wider one", async () => {
    for (const filter of [
      deptB,
      `eq.${deptB}`,
      "empty",
      "notempty",
      "in.",
      "all",
    ]) {
      expect(await units(filter)).toEqual(await units());
      expect(
        (await rowsOf("equipment-no-operator", filter, deptAdmin)).map(
          (r) => r.unit
        )
      ).toEqual([`${tag}-EA`]);
    }
  });

  const departmentCell = async (query: string, cookie = all) => {
    const res = await get(
      `/reports/equipment-no-operator/export?${board()}${query}`,
      cookie
    );
    expect(res.status).toBe(200);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await res.arrayBuffer());
    const ws = wb.worksheets[0]!;
    const rows: unknown[] = [];
    for (let row = 7; ws.getCell(row, 2).value; row++)
      rows.push(ws.getCell(row, 2).value);
    return { heading: ws.getCell("C5").value, rows };
  };

  test("names the departments on row 5 of the workbook", async () => {
    expect(await departmentCell(`&department=in.${deptB}`)).toEqual({
      heading: `${tag} Dept B`,
      rows: [`${tag}-EB`],
    });
    /* By name, whatever order they were picked in. */
    expect(await departmentCell(`&department=in.${deptB},${deptA}`)).toEqual({
      heading: `${tag} Dept A, ${tag} Dept B`,
      rows: [`${tag}-EA`, `${tag}-EB`],
    });
    const except = await departmentCell(`&department=notin.${deptB}`);
    expect(except.heading).toBe(`Semua departemen kecuali ${tag} Dept B`);
    expect(except.rows).toEqual([`${tag}-EA`]);
    expect((await departmentCell("")).heading).toBe("Semua");
    expect((await departmentCell("", deptAdmin)).heading).toBe(`${tag} Dept A`);
  });

  /* Two companies each have a "Mining Operation": the name alone would not say
     which one the sheet leaves out. */
  test("tells apart two departments of one name by their company", async () => {
    await withTwinOfDeptB(async (twin) => {
      expect(
        (await departmentCell(`&department=notin.${twin.id}`)).heading
      ).toBe(`Semua departemen kecuali ${tag} Dept B (${twin.code})`);
    });
  });
});

describe("the export of the web's list", () => {
  const sheetOf = async (res: Response) => {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await res.arrayBuffer());
    return wb.worksheets[0]!;
  };

  test("holds every row, not the page, named for the day and shift it resolved", async () => {
    setSystemTime(new Date("1998-03-03T08:00:00"));
    let res: Response;
    try {
      /* A page asked of the export is no page: the sheet is whole. */
      res = await get(
        "/reports/equipment-no-operator/export?page=2&pageSize=1",
        all
      );
    } finally {
      setSystemTime();
    }
    expect(res.status).toBe(200);
    expect(res.headers.get("content-disposition")).toBe(
      `attachment; filename="equipment-no-operator-${DATE}-siang.xlsx"`
    );
    const ws = await sheetOf(res);
    expect(ws.getCell("C4").value).toBe("Siang");
    expect([7, 8, 9, 10].map((row) => ws.getCell(row, 1).value)).toEqual([
      1,
      2,
      3,
      null,
    ]);
  });

  test("follows Posisi, and row 5 names it beside the department", async () => {
    const sheet = async (query: string) =>
      sheetOf(
        await get(
          `/reports/final-validation/export?date=on.${DATE}&shift=in.day&${query}`,
          all
        )
      );
    const one = await sheet(`position=in.${posComma}`);
    expect(one.getCell("C5").value).toBe(`Semua · Posisi: ${tag} Operator, HD`);
    expect(one.getCell("B7").value).toBe(nikBoth);
    expect(one.getCell("B8").value).toBeNull();
    expect(one.getRow(6).getCell(1).value).toBe("NO");

    const rest = await sheet(
      `position=notin.${posComma}&department=in.${deptA}`
    );
    expect(rest.getCell("C5").value).toBe(
      `${tag} Dept A · Posisi: semua kecuali ${tag} Operator, HD`
    );
    expect([7, 8, 9, 10, 11].map((r) => rest.getCell(r, 1).value)).toEqual([
      1,
      2,
      3,
      4,
      null,
    ]);

    /* Two departments' positions of one name are told apart. */
    const both = await sheet(`position=in.${posComma},${posA},${posB}`);
    expect(both.getCell("C5").value).toBe(
      `Semua · Posisi: ${operatorA()}, ${operatorB()}, ${tag} Operator, HD`
    );
    expect((await sheet("")).getCell("C5").value).toBe("Semua");
  });

  test("holds only what the search matches, and names it on row 5", async () => {
    const res = await get(
      `/reports/equipment-no-operator/export?date=on.${DATE}&shift=in.day&q=${encodeURIComponent(`${tag}-eb`)}`,
      all
    );
    expect(res.status).toBe(200);
    const ws = await sheetOf(res);
    expect(ws.getCell("C5").value).toBe(`Semua · Pencarian: "${tag}-eb"`);
    expect(ws.getCell("B6").value).toBe("UNIT");
    expect(ws.getCell("B7").value).toBe(`${tag}-EB`);
    expect(ws.getCell("B8").value).toBeNull();
  });

  test("of Induction Operators ignores a date and a shift", async () => {
    const res = await get(
      `/reports/induction-operators/export?date=on.${DATE}&shift=in.night&department=in.${deptA}`,
      all
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("content-disposition")).toBe(
      `attachment; filename="induction-operators-${TODAY}.xlsx"`
    );
    const ws = await sheetOf(res);
    expect(ws.getCell("B4").value).toBeNull();
    expect(ws.getCell("B7").value).toBe(nikHeldA);
  });
});

/* A and B each have a position of one name: the web names each with its
   department, as two choices that read alike cannot be told apart. */
const operatorA = () => `${tag} Operator (${tag} Dept A)`;
const operatorB = () => `${tag} Operator (${tag} Dept B)`;

/* Posisi (#219): by the register's id, since a name may hold a comma and two
   departments may each have a position of one name. */
describe("the report list's Posisi", () => {
  const shiftOf = () => `date=on.${DATE}&shift=in.day&pageSize=100`;
  const niksOf = async (kind: string, position: string, cookie = all) =>
    (await list(kind, `${shiftOf()}&position=${position}`, cookie)).rows.map(
      (r) => r.nik
    );

  test("any of and none of, several ids, on each report about people", async () => {
    expect(await niksOf("final-validation", `in.${posComma}`)).toEqual([
      nikBoth,
    ]);
    expect(await niksOf("final-validation", `notin.${posComma}`)).toEqual([
      nikDozerOnly,
      nikPlaced,
      nikTapFail,
      nikTapNoFtw,
    ]);
    expect(await niksOf("operator-no-ftw", `in.${posComma}`)).toEqual([
      nikBoth,
    ]);
    expect(await niksOf("operator-no-ftw", `notin.${posComma}`)).toEqual([
      nikTapFail,
      nikTapNoFtw,
    ]);
    expect(await niksOf("operator-no-finger", `in.${posB}`)).toEqual([
      nikLeftB,
    ]);
    expect(await niksOf("operator-no-finger", `notin.${posB}`)).toEqual([
      nikLeftA,
      nikPlaced,
    ]);
    expect(await niksOf("operator-no-finger", `in.${posA},${posB}`)).toEqual([
      nikLeftA,
      nikLeftB,
      nikPlaced,
    ]);
    expect(await niksOf("operator-no-equipment", `in.${posA}`)).toEqual([
      nikDozerOnly,
    ]);
    expect(await niksOf("operator-no-equipment", `in.${posComma}`)).toEqual([]);

    const induction = await niksOf("induction-operators", `in.${posB}`);
    expect(induction).toContain(nikHeldB);
    expect(induction).not.toContain(nikHeldA);
    const others = await niksOf("induction-operators", `notin.${posB}`);
    expect(others).toContain(nikHeldA);
    expect(others).not.toContain(nikHeldB);
  });

  test("counts and pages what it kept", async () => {
    const body = await list(
      "final-validation",
      `date=on.${DATE}&shift=in.day&position=notin.${posComma}&pageSize=3&page=2`
    );
    expect(body).toMatchObject({ total: 4, page: 2 });
    expect(body.rows.map((r) => r.nik)).toEqual([nikTapNoFtw]);
  });

  test("narrows with the search, and row 5 names both", async () => {
    const query = `position=notin.${posComma}&q=tap`;
    const body = await list("final-validation", `${shiftOf()}&${query}`);
    expect(body.rows.map((r) => r.nik)).toEqual([nikTapFail, nikTapNoFtw]);
    expect(body.positions.map((p) => p.id)).toEqual([posA, posComma]);

    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(
      await (
        await get(
          `/reports/final-validation/export?date=on.${DATE}&shift=in.day&${query}`,
          all
        )
      ).arrayBuffer()
    );
    expect(wb.worksheets[0]!.getCell("C5").value).toBe(
      `Semua · Posisi: semua kecuali ${tag} Operator, HD · Pencarian: "tap"`
    );
  });

  test("keeps the phone's row shape: the id is no column", async () => {
    const body = await list(
      "final-validation",
      `${shiftOf()}&position=in.${posComma}`
    );
    expect(Object.keys(body.rows[0]!).sort()).toEqual([
      "bus",
      "department",
      "fleet",
      "jamIn",
      "location",
      "name",
      "nik",
      "position",
      "unit",
    ]);
  });

  test("reads nothing into an id no position has, or a form it does not take", async () => {
    expect(await niksOf("final-validation", "in.abc")).toEqual([]);
    for (const ignored of ["all", "empty", "notempty", `eq.${posComma}`])
      expect(await niksOf("final-validation", ignored)).toHaveLength(5);
  });

  test("is not on Equipment No Operator", async () => {
    const body = await list(
      "equipment-no-operator",
      `${board()}&position=in.${posA}`
    );
    expect(body).toMatchObject({
      total: 3,
      positions: [],
      chosenPositions: [],
    });
  });

  test("offers the positions the sheet holds, whatever Posisi or a search says", async () => {
    const held = [
      { id: posA, name: operatorA() },
      { id: posComma, name: `${tag} Operator, HD` },
    ];
    for (const narrowing of [
      "",
      `position=in.${posComma}`,
      `position=notin.${posA},${posComma}`,
      `position=in.${posB}`,
      `q=nobody`,
    ])
      expect(
        (await list("final-validation", `${shiftOf()}&${narrowing}`)).positions
      ).toEqual(held);
  });

  test("offers those of the day, shift and department asked", async () => {
    const whole = await list("operator-no-finger", shiftOf());
    expect(whole.positions.map((p) => p.id).sort()).toEqual(
      [posA, posB].sort()
    );
    const ofB = [{ id: posB, name: operatorB() }];
    expect(
      (await list("operator-no-finger", `${shiftOf()}&department=in.${deptB}`))
        .positions
    ).toEqual(ofB);
    expect(
      (await list("operator-no-finger", shiftOf(), deptAdmin)).positions
    ).toEqual([{ id: posA, name: operatorA() }]);
    expect(
      (
        await list(
          "operator-no-finger",
          `date=on.${DATE}&shift=in.night&position=in.${posA}`
        )
      ).positions
    ).toEqual([]);
  });

  /* The web names a carried position the sheet does not hold: its pill stays. */
  test("names the positions asked for, held by the sheet or not", async () => {
    const body = await list(
      "final-validation",
      `${shiftOf()}&position=in.${posB},abc`
    );
    expect(body).toMatchObject({
      total: 0,
      chosenPositions: [{ id: posB, name: operatorB() }],
    });
    expect((await list("final-validation", shiftOf())).chosenPositions).toEqual(
      []
    );
  });

  const exportRow5 = async (query: string, cookie = all) => {
    const res = await get(
      `/reports/final-validation/export?date=on.${DATE}&shift=in.day&${query}`,
      cookie
    );
    expect(res.status).toBe(200);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await res.arrayBuffer());
    return wb.worksheets[0]!.getCell("C5").value;
  };

  /* The other department's twin is still on the sheet, so "all but Operator"
     would be false. */
  test("says which department's position it left out", async () => {
    expect(await exportRow5(`position=notin.${posB}`)).toBe(
      `Semua · Posisi: semua kecuali ${operatorB()}`
    );
  });

  test("carries the company code where two companies share the department", async () => {
    await withTwinOfDeptB(async (twin) => {
      const [position] = await db
        .insert(schema.positions)
        .values({ name: `${tag} Operator`, departmentId: twin.id })
        .returning({ id: schema.positions.id });
      const body = await list(
        "final-validation",
        `${shiftOf()}&position=in.${position!.id}`
      );
      expect(body.chosenPositions).toEqual([
        {
          id: position!.id,
          name: `${tag} Operator (${tag} Dept B (${twin.code}))`,
        },
      ]);
    });
  });

  /* An id is not a way to read the register: a scoped caller is told the names
     of their own department's positions and of those on their sheet. */
  test("names no other department's position to a scoped role", async () => {
    for (const filter of [`in.${posB}`, `notin.${posB}`]) {
      const body = await list(
        "final-validation",
        `${shiftOf()}&position=${filter}`,
        deptAdmin
      );
      expect(body.chosenPositions).toEqual([]);
      expect(await exportRow5(`position=${filter}`, deptAdmin)).toBe(
        `${tag} Dept A`
      );
    }
    /* Their own, held by the sheet or not, is still named. */
    const night = await list(
      "final-validation",
      `date=on.${DATE}&shift=in.night&position=in.${posA}`,
      deptAdmin
    );
    expect(night).toMatchObject({
      positions: [],
      chosenPositions: [{ id: posA, name: operatorA() }],
    });
  });

  /* Somebody of the caller's department may hold another one's position. */
  test("names another department's position when the sheet holds it", async () => {
    const hold = (positionId: string) =>
      db
        .update(schema.employees)
        .set({ positionId })
        .where(eq(schema.employees.nik, nikPlaced));
    await hold(posB);
    try {
      const body = await list(
        "operator-no-finger",
        `${shiftOf()}&position=in.${posB}`,
        deptAdmin
      );
      expect(body.chosenPositions).toEqual([{ id: posB, name: operatorB() }]);
    } finally {
      await hold(posA);
    }
  });

  test("leaves the phone's name-based position as it was", async () => {
    const res = await get(
      `/reports/final-validation?date=${DATE}&shift=day&position=${encodeURIComponent(`${tag} Operator, HD`)}`,
      all
    );
    const body = await read(res);
    expect(body.rows.map((r) => r.nik)).toEqual([nikBoth]);
    expect(body.positions).toEqual([`${tag} Operator`, `${tag} Operator, HD`]);
  });
});
