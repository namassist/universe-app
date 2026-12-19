/**
 * The PLAN board's eligibility contract, driven through the real routes.
 *
 * Position flag, qualification + expiry, department scoping, one unit per
 * operator, and two operators per unit. The Day/Night pair rule was dropped
 * from the PLAN on 2026-09-23, and standby operators and inactive units are
 * admitted to it — the engine, not the plan, is what refuses them a seat. Needs the dev Postgres and Redis:
 *   bun --env-file=.env test src/modules/allocation/test/index.test.ts
 *
 * The test that fakes the clock signs in again after each `setSystemTime`
 * (#138): a session older than the 12-hour cap at the faked time is deleted.
 */

import {
  afterAll,
  beforeAll,
  describe,
  expect,
  setSystemTime,
  test,
} from "bun:test";
import { Elysia } from "elysia";
import { and, eq, inArray } from "drizzle-orm";

import { localDate } from "@utils";
import { deskShift } from "@domain";
import { createSession, SESSION_COOKIE } from "../../auth/service";
import { db, schema } from "../../../db/index";
import { redis } from "../../../libs/redis";
import { normalizeNik } from "../../../libs/nik";
import { fleetAllocationRoutes } from "../index";

const app = new Elysia().use(fleetAllocationRoutes);

const uid = () => crypto.randomUUID().slice(0, 8);
const tag = `ZZ Uji Alloc ${uid()}`;

const made = {
  users: [] as string[],
  roles: [] as string[],
  rosterDocuments: [] as string[],
  employees: [] as string[],
  units: [] as string[],
  positions: [] as string[],
  departments: [] as string[],
  companies: [] as string[],
  simperCodes: [] as string[],
  catalogues: [] as string[],
  ftwReadings: [] as string[],
};

let admin: { id: string; cookie: string };
let viewer: { id: string; cookie: string };

let deptA = "";
let deptB = "";
let skillCode = { id: "", name: "" };
/** A second code opFit holds, which the unit does not ask for. */
let otherCode = { id: "", name: "" };
/** The shift the dialog is about, read the way the route reads it. */
let shiftNow: { date: string; shift: "day" | "night" } | null = null;
/** The date the dialog reads the roster and FTW for. */
let shiftDate = "";

type Person = { id: string; nik: string; name: string };
let opFit: Person; //     dept A, skilled, valid SIMPER
let opNoSkill: Person; // dept A, no qualification
let opExpired: Person; // dept A, skilled, SIMPER expired
let opWrongDept: Person; // dept B, skilled
let clerk: Person; //     dept A, position outside fleet allocation
let opDay: Person; //     roster: D today
let opDay2: Person; //    roster: D today
let opNight: Person; //   roster: N today
let opFree: Person; //    no roster row
let opStandby: Person; // employment status standby
let opStandby2: Person; // ditto, for the inactive unit's card
let opOff: Person; //     employment status nonaktif

type Unit = { id: string; code: string };
let unitReq: Unit; //  global, requires the skill code
let unitDept: Unit; // owned by dept A, no requirement
let unitFree: Unit; // global, no requirement
let unitOff: Unit; //  global, deactivated in the register

/** The formation every fixture unit hauls for — scaffolding, not subject. */
let fleetId: string, fleetLeader: string;

/* ------------------------------------------------------------- fixtures */

async function makeUser(mode: "view" | "manage") {
  const [role] = await db
    .insert(schema.roles)
    .values({ slug: `zz-alloc-${uid()}`, name: tag, scope: "all" })
    .returning({ id: schema.roles.id });
  made.roles.push(role!.id);
  await db
    .insert(schema.rolePermissions)
    .values([{ roleId: role!.id, menuSlug: "fleet-allocation", mode }]);
  const [user] = await db
    .insert(schema.users)
    .values({
      email: `zz-${uid()}@uji.local`,
      name: tag,
      passwordHash: "x",
      roleId: role!.id,
      mustChangePassword: false,
    })
    .returning({ id: schema.users.id });
  made.users.push(user!.id);
  return { id: user!.id, cookie: await cookieFor(user!.id) };
}

/** A web session issued at the clock as it now reads, faked or not. */
async function cookieFor(userId: string) {
  const session = await createSession("user", userId, "cookie");
  return `${SESSION_COOKIE}=${session.id}`;
}

/* A web session dies `SESSION_ABSOLUTE_SECONDS` (12 h) after it was issued,
   checked against the clock. A test that moves the clock signs in again at
   each new time and once more when it puts the clock back, so no session is
   older than the cap where it is used, whatever hour the suite runs at. The
   viewer too: when the whole file runs on a faked clock (the #138 probe),
   putting the clock back to the real one can age every session at once. */
const signInAgain = async () => {
  admin.cookie = await cookieFor(admin.id);
  viewer.cookie = await cookieFor(viewer.id);
};

const send = (method: string, path: string, cookie: string, body?: unknown) =>
  app.handle(
    new Request(`http://localhost${path}`, {
      method,
      headers: body
        ? { cookie, "content-type": "application/json" }
        : { cookie },
      ...(body ? { body: JSON.stringify(body) } : {}),
    })
  );

const pair = (unitCode: string, nik: string) =>
  send("POST", "/fleet-allocation/plan/slots", admin.cookie, {
    unitCode,
    nik,
  });

type Candidate = {
  nik: string;
  eligible: boolean;
  busyAt: string | null;
  rosterShift: "day" | "night" | null;
  sameShift: boolean;
  departmentName: string;
  deptOk: boolean;
  skillOk: boolean;
  expired: boolean;
  standby: boolean;
  simperCodes: string[];
  rosterCode: string | null;
  onShift: boolean;
  ftwCategory: string | null;
};

type CandidateList = {
  shift: { date: string; shift: "day" | "night" } | null;
  candidates: Candidate[];
};

async function candidateListFor(unitCode: string): Promise<CandidateList> {
  const response = await send(
    "GET",
    `/fleet-allocation/plan/candidates?unit=${unitCode}`,
    admin.cookie
  );
  expect(response.status).toBe(200);
  return (await response.json()) as CandidateList;
}

const candidatesFor = async (unitCode: string) =>
  (await candidateListFor(unitCode)).candidates;

const candidateOf = (rows: Candidate[], person: Person) =>
  rows.find((c) => c.nik === person.nik);

beforeAll(async () => {
  // modules/muster/test/scheduler.test.ts disconnects the shared client in its teardown, and bun
  // runs every file in one process.
  if (redis.status === "end") await redis.connect();

  admin = await makeUser("manage");
  viewer = await makeUser("view");

  const [company] = await db
    .insert(schema.companies)
    .values({ name: tag, code: `ZZ${uid()}` })
    .returning({ id: schema.companies.id });
  made.companies.push(company!.id);
  const [a] = await db
    .insert(schema.departments)
    .values({ name: `${tag} A`, companyId: company!.id })
    .returning({ id: schema.departments.id });
  const [b] = await db
    .insert(schema.departments)
    .values({ name: `${tag} B`, companyId: company!.id })
    .returning({ id: schema.departments.id });
  deptA = a!.id;
  deptB = b!.id;
  made.departments.push(deptA, deptB);

  const position = async (departmentId: string, fleetAllocation: boolean) => {
    const [row] = await db
      .insert(schema.positions)
      .values({ name: `${tag} ${uid()}`, departmentId, fleetAllocation })
      .returning({ id: schema.positions.id });
    made.positions.push(row!.id);
    return row!.id;
  };
  const operatorA = await position(deptA, true);
  const operatorB = await position(deptB, true);
  const clerkPos = await position(deptA, false);

  const [sc] = await db
    .insert(schema.simperCodes)
    .values({ name: `${tag} CODE` })
    .returning({ id: schema.simperCodes.id, name: schema.simperCodes.name });
  skillCode = sc!;
  const [oc] = await db
    .insert(schema.simperCodes)
    .values({ name: `${tag} AAA OTHER` })
    .returning({ id: schema.simperCodes.id, name: schema.simperCodes.name });
  otherCode = oc!;
  made.simperCodes.push(sc!.id, oc!.id);

  const employee = async (input: {
    label: string;
    departmentId: string;
    positionId: string;
    skilled?: boolean;
    simperExp?: string | null;
    status?: "aktif" | "standby" | "nonaktif";
  }): Promise<Person> => {
    const nik = `ZZA${uid()}`;
    const [row] = await db
      .insert(schema.employees)
      .values({
        nik,
        name: `${tag} ${input.label}`,
        companyId: company!.id,
        departmentId: input.departmentId,
        positionId: input.positionId,
        simperExp: input.simperExp ?? null,
        ...(input.status ? { status: input.status } : {}),
      })
      .returning({ id: schema.employees.id });
    made.employees.push(row!.id);
    if (input.skilled)
      await db
        .insert(schema.employeeSkills)
        .values({ employeeId: row!.id, simperCodeId: skillCode.id });
    return { id: row!.id, nik, name: `${tag} ${input.label}` };
  };

  opFit = await employee({
    label: "Fit",
    departmentId: deptA,
    positionId: operatorA,
    skilled: true,
    simperExp: "2099-01-01",
  });
  await db
    .insert(schema.employeeSkills)
    .values({ employeeId: opFit.id, simperCodeId: otherCode.id });
  opNoSkill = await employee({
    label: "NoSkill",
    departmentId: deptA,
    positionId: operatorA,
  });
  opExpired = await employee({
    label: "Expired",
    departmentId: deptA,
    positionId: operatorA,
    skilled: true,
    simperExp: "2020-01-01",
  });
  opWrongDept = await employee({
    label: "WrongDept",
    departmentId: deptB,
    positionId: operatorB,
    skilled: true,
  });
  clerk = await employee({
    label: "Clerk",
    departmentId: deptA,
    positionId: clerkPos,
  });
  opDay = await employee({
    label: "Day",
    departmentId: deptA,
    positionId: operatorA,
  });
  opDay2 = await employee({
    label: "DayTwo",
    departmentId: deptA,
    positionId: operatorA,
  });
  opNight = await employee({
    label: "Night",
    departmentId: deptA,
    positionId: operatorA,
  });
  opStandby = await employee({
    label: "Standby",
    departmentId: deptA,
    positionId: operatorA,
    status: "standby",
  });
  opStandby2 = await employee({
    label: "StandbyTwo",
    departmentId: deptA,
    positionId: operatorA,
    status: "standby",
  });
  opOff = await employee({
    label: "Off",
    departmentId: deptA,
    positionId: operatorA,
    status: "nonaktif",
  });
  opFree = await employee({
    label: "Free",
    departmentId: deptA,
    positionId: operatorA,
    // Skilled, so the spare pool has someone whose codes the board must carry.
    skilled: true,
  });

  // Catalogue scaffolding for units.
  const [cls] = await db
    .insert(schema.unitClasses)
    .values({ name: `${tag} CLASS` })
    .returning({ id: schema.unitClasses.id });
  const [typ] = await db
    .insert(schema.unitTypes)
    .values({ name: `${tag} TYPE` })
    .returning({ id: schema.unitTypes.id });
  const [mdl] = await db
    .insert(schema.unitModels)
    .values({ name: `${tag} MODEL` })
    .returning({ id: schema.unitModels.id });
  const [brd] = await db
    .insert(schema.unitBrands)
    .values({ name: `${tag} BRAND` })
    .returning({ id: schema.unitBrands.id });
  made.catalogues.push(cls!.id, typ!.id, mdl!.id, brd!.id);

  /** A bare unit row. The digger needs one without a membership. */
  const unitRow = async (
    extra: Partial<{
      simperCodeId: string;
      departmentId: string;
      breakdown: boolean;
      active: boolean;
    }>
  ) => {
    const [row] = await db
      .insert(schema.units)
      .values({
        code: `ZZAU${uid()}`,
        classId: cls!.id,
        typeId: typ!.id,
        modelId: mdl!.id,
        brandId: brd!.id,
        ...extra,
      })
      .returning({ id: schema.units.id, code: schema.units.code });
    made.units.push(row!.id);
    return { id: row!.id, code: row!.code };
  };

  /* The suite's formation. Its digger is broken down so it never occupies a
     slot of its own; it exists only to give `fleet_units` something to point
     at. (Standby until 2026-09-15, when standby units became allocated.) */
  fleetLeader = (await unitRow({ breakdown: true })).id;
  const [fleet] = await db
    .insert(schema.fleets)
    .values({ leaderUnitId: fleetLeader })
    .returning({ id: schema.fleets.id });
  fleetId = fleet!.id;

  /* The board only carries units that belong to a formation, so a fixture unit
     hauls for that fleet. What scoping leaves *out* is pinned on its own
     below. */
  const unit = async (
    extra: Partial<{
      simperCodeId: string;
      departmentId: string;
      active: boolean;
    }>
  ) => {
    const row = await unitRow(extra);
    await db.insert(schema.fleetUnits).values({ fleetId, unitId: row.id });
    return row;
  };

  unitReq = await unit({ simperCodeId: skillCode.id });
  unitDept = await unit({ departmentId: deptA });
  unitFree = await unit({});
  unitOff = await unit({ active: false });

  // Today's roster for the pair rule: two on Day, one on Night, one absent
  // from the sheet entirely. The dialog reads today's date whatever the hour,
  // so today is the only date that needs rows.
  const today = localDate(new Date());
  shiftNow = deskShift(new Date());
  shiftDate = today;
  const month = `${today.slice(0, 7)}-01`;
  const [doc] = await db
    .insert(schema.rosterDocuments)
    .values({
      departmentId: deptA,
      month,
      fileName: `${tag}.xlsx`,
      uploadedBy: admin.id,
    })
    .returning({ id: schema.rosterDocuments.id });
  made.rosterDocuments.push(doc!.id);
  await db.insert(schema.rosterDays).values([
    { documentId: doc!.id, employeeId: opDay.id, date: today, code: "D" },
    { documentId: doc!.id, employeeId: opDay2.id, date: today, code: "D" },
    { documentId: doc!.id, employeeId: opNight.id, date: today, code: "N" },
  ]);

  // One FTW verdict on the dialog's date; everybody else has none.
  const [ftw] = await db
    .insert(schema.ftwReadings)
    .values({
      nik: normalizeNik(opDay.nik),
      date: shiftDate,
      name: tag,
      sleepMinutes: 300,
      sleepCategory: "Istirahat Minimal 2 Jam",
      ftwDecision: "FTW aman",
    })
    .onConflictDoUpdate({
      target: [schema.ftwReadings.nik, schema.ftwReadings.date],
      set: { sleepCategory: "Istirahat Minimal 2 Jam" },
    })
    .returning({ id: schema.ftwReadings.id });
  made.ftwReadings.push(ftw!.id);
});

afterAll(async () => {
  if (made.ftwReadings.length)
    await db
      .delete(schema.ftwReadings)
      .where(inArray(schema.ftwReadings.id, made.ftwReadings));
  // Before the units: `fleet_plan_history.unit_id` is `restrict`.
  if (made.units.length)
    await db
      .delete(schema.fleetPlanHistory)
      .where(inArray(schema.fleetPlanHistory.unitId, made.units));
  if (made.employees.length) {
    await db
      .delete(schema.fleetPlanSlots)
      .where(inArray(schema.fleetPlanSlots.employeeId, made.employees));
    await db
      .delete(schema.employeeSkills)
      .where(inArray(schema.employeeSkills.employeeId, made.employees));
  }
  if (made.rosterDocuments.length)
    await db
      .delete(schema.rosterDocuments)
      .where(inArray(schema.rosterDocuments.id, made.rosterDocuments));
  if (made.employees.length)
    await db
      .delete(schema.employees)
      .where(inArray(schema.employees.id, made.employees));
  if (fleetId)
    await db.delete(schema.fleets).where(eq(schema.fleets.id, fleetId));
  if (made.units.length) {
    // Before the units: `fleet_units.unit_id` is `restrict`.
    await db
      .delete(schema.fleetUnits)
      .where(inArray(schema.fleetUnits.unitId, made.units));
    await db.delete(schema.units).where(inArray(schema.units.id, made.units));
  }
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
  if (made.simperCodes.length)
    await db
      .delete(schema.simperCodes)
      .where(inArray(schema.simperCodes.id, made.simperCodes));
  await db
    .delete(schema.unitClasses)
    .where(inArray(schema.unitClasses.id, made.catalogues));
  await db
    .delete(schema.unitTypes)
    .where(inArray(schema.unitTypes.id, made.catalogues));
  await db
    .delete(schema.unitModels)
    .where(inArray(schema.unitModels.id, made.catalogues));
  await db
    .delete(schema.unitBrands)
    .where(inArray(schema.unitBrands.id, made.catalogues));
  if (made.users.length)
    await db.delete(schema.users).where(inArray(schema.users.id, made.users));
  if (made.roles.length)
    await db.delete(schema.roles).where(inArray(schema.roles.id, made.roles));
});

/* ------------------------------------------------------------- candidates */

describe("who a unit may be paired with, and why not", () => {
  test("qualification, expiry, and the position flag decide the list", async () => {
    const rows = await candidatesFor(unitReq.code);

    expect(candidateOf(rows, opFit)?.eligible).toBe(true);
    expect(candidateOf(rows, opFit)?.departmentName).toBe(`${tag} A`);
    // No qualification for a unit that requires one — and the row says which
    // rule failed, not just that one did.
    expect(candidateOf(rows, opNoSkill)).toMatchObject({
      eligible: false,
      skillOk: false,
      expired: false,
    });
    // Qualified on paper, expired in fact.
    expect(candidateOf(rows, opExpired)).toMatchObject({
      eligible: false,
      skillOk: true,
      expired: true,
    });
    // The unit is global, so the other department is welcome.
    expect(candidateOf(rows, opWrongDept)).toMatchObject({
      eligible: true,
      deptOk: true,
    });
    // A position outside fleet allocation is not a candidate at all.
    expect(candidateOf(rows, clerk)).toBeUndefined();
  });

  test("each row states its codes, its roster and its FTW for the shift now", async () => {
    const list = await candidateListFor(unitReq.code);
    // The shift is the desk's: today's, split at noon.
    expect(list.shift).toEqual(shiftNow);

    // Every code held, not the permit type; ordering is the screen's job.
    expect(
      [...(candidateOf(list.candidates, opFit)?.simperCodes ?? [])].sort()
    ).toEqual([otherCode.name, skillCode.name].sort());
    expect(candidateOf(list.candidates, opNoSkill)?.simperCodes).toEqual([]);

    const day = candidateOf(list.candidates, opDay);
    const night = candidateOf(list.candidates, opNight);
    const free = candidateOf(list.candidates, opFree);
    expect(day).toMatchObject({
      rosterCode: "D",
      onShift: shiftNow?.shift === "day",
      ftwCategory: "Istirahat Minimal 2 Jam",
    });
    expect(night).toMatchObject({
      rosterCode: "N",
      onShift: shiftNow?.shift === "night",
      // No reading is BELUM on the screen, never a guess.
      ftwCategory: null,
    });
    // Off the sheet is never on shift.
    expect(free).toMatchObject({ rosterCode: null, onShift: false });
  });

  /* The two hours the shift-start stages (04:00 / 16:00) and the clock
     disagree on. The owner chose the clock (2026-10-30): an admin opening the
     dialog at 13:00 is staffing tonight, and at 02:00 the coming day shift,
     both on today's roster. */
  test("the roster shown is today's, morning before noon and night from it", async () => {
    const today = localDate(new Date());
    const at = (hour: number) => {
      const d = new Date();
      d.setHours(hour, 0, 0, 0);
      return d;
    };
    try {
      setSystemTime(at(13));
      await signInAgain();
      const afternoon = await candidateListFor(unitReq.code);
      expect(afternoon.shift).toEqual({ date: today, shift: "night" });
      expect(candidateOf(afternoon.candidates, opNight)?.onShift).toBe(true);
      expect(candidateOf(afternoon.candidates, opDay)?.onShift).toBe(false);

      setSystemTime(at(2));
      await signInAgain();
      const night = await candidateListFor(unitReq.code);
      expect(night.shift).toEqual({ date: today, shift: "day" });
      expect(candidateOf(night.candidates, opDay)).toMatchObject({
        rosterCode: "D",
        onShift: true,
        ftwCategory: "Istirahat Minimal 2 Jam",
      });
      expect(candidateOf(night.candidates, opNight)?.onShift).toBe(false);
    } finally {
      setSystemTime();
      await signInAgain();
    }
  });

  test("a department-owned unit takes only its own people", async () => {
    const rows = await candidatesFor(unitDept.code);
    expect(candidateOf(rows, opFit)?.eligible).toBe(true);
    expect(candidateOf(rows, opWrongDept)).toMatchObject({
      eligible: false,
      deptOk: false,
    });
  });

  test("the refusals name the rule, not a constraint", async () => {
    const message = async (response: Response) =>
      ((await response.json()) as { message: string }).message;

    const flag = await pair(unitFree.code, clerk.nik);
    expect(flag.status).toBe(422);
    expect(await message(flag)).toContain("alokasi fleet");

    const skill = await pair(unitReq.code, opNoSkill.nik);
    expect(skill.status).toBe(422);
    expect(await message(skill)).toContain(skillCode.name);

    const expired = await pair(unitReq.code, opExpired.nik);
    expect(expired.status).toBe(422);
    expect(await message(expired)).toContain("kedaluwarsa");

    const dept = await pair(unitDept.code, opWrongDept.nik);
    expect(dept.status).toBe(422);
    expect(await message(dept)).toContain(`${tag} A`);
  });
});

/* -------------------------------------------------------------- the pair */

describe("a unit holds two operators, whatever their shifts", () => {
  test("a same-shift pair is allowed; the third operator is not", async () => {
    expect((await pair(unitFree.code, opDay.nik)).status).toBe(201);

    /* Two Day operators used to be refused as "a queue, not a pair" (owner,
       2026-09-23: dropped — the plan records an intention, and the engine is
       what decides who drives today). */
    expect((await pair(unitFree.code, opDay2.nik)).status).toBe(201);
    await send(
      "DELETE",
      `/fleet-allocation/plan/slots/${unitFree.code}/${opDay2.nik}`,
      admin.cookie
    );

    expect((await pair(unitFree.code, opNight.nik)).status).toBe(201);

    // Full at two, whoever asks.
    const full = await pair(unitFree.code, opFree.nik);
    expect(full.status).toBe(409);
    expect(await full.json()).toMatchObject({ code: "unit_full" });
  });

  test("a standby operator may be planned; a nonaktif one may not", async () => {
    /* The plan is a plan (owner, 2026-09-23): somebody on light duty keeps
       their machine on paper. The engine still refuses them a seat, so the
       unit reads vacant on the day. */
    expect((await pair(unitDept.code, opStandby.nik)).status).toBe(201);
    const candidate = candidateOf(
      await candidatesFor(unitDept.code),
      opStandby
    );
    expect(candidate).toMatchObject({ standby: true });

    const refused = await pair(unitReq.code, opOff.nik);
    expect(refused.status).toBe(422);
    expect(((await refused.json()) as { message: string }).message).toContain(
      "nonaktif"
    );
  });

  test("an inactive unit may be planned too", async () => {
    // A machine out of service is still a machine somebody will crew when it
    // returns; the board shows the pairing, marked, rather than hiding it.
    expect((await pair(unitOff.code, opFree.nik)).status).toBe(201);
    await send(
      "DELETE",
      `/fleet-allocation/plan/slots/${unitOff.code}/${opFree.nik}`,
      admin.cookie
    );
  });

  test("an operator pairs with one unit, and the second asks says which", async () => {
    expect((await pair(unitReq.code, opFit.nik)).status).toBe(201);

    const rows = await candidatesFor(unitDept.code);
    expect(candidateOf(rows, opFit)).toMatchObject({
      eligible: false,
      busyAt: unitReq.code,
    });

    const again = await pair(unitDept.code, opFit.nik);
    expect(again.status).toBe(409);
    expect(await again.json()).toMatchObject({ code: "operator_busy" });
  });

  test("view may look and not pair", async () => {
    const response = await send(
      "POST",
      "/fleet-allocation/plan/slots",
      viewer.cookie,
      { unitCode: unitFree.code, nik: opFree.nik }
    );
    expect(response.status).toBe(403);
  });
});

/* -------------------------------------------------------------- the board */

describe("the board composes what the screen renders", () => {
  test("slots, shifts, and spares in one document", async () => {
    const response = await send("GET", "/fleet-allocation/plan", viewer.cookie);
    expect(response.status).toBe(200);
    const board = (await response.json()) as {
      units: {
        code: string;
        slots: { nik: string; rosterShift: string | null }[];
      }[];
      spares: { nik: string }[];
    };

    const free = board.units.find((u) => u.code === unitFree.code);
    expect(free?.slots.map((s) => s.nik).sort()).toEqual(
      [opDay.nik, opNight.nik].sort()
    );
    expect(free?.slots.find((s) => s.nik === opDay.nik)?.rosterShift).toBe(
      "day"
    );

    const spares = board.spares.map((s) => s.nik);
    // Paired operators left the pool; unpaired ones remain; a position
    // outside fleet allocation was never in it.
    expect(spares).not.toContain(opFit.nik);
    expect(spares).toContain(opFree.nik);
    expect(spares).not.toContain(clerk.nik);
  });

  test("a planned standby operator, and an inactive unit that holds one", async () => {
    /* Both are admitted to the plan and both are outside allocation, so the
       board has to say so: the screen reads the unit as vacant from these
       two flags rather than from the roster alone. */
    expect((await pair(unitOff.code, opStandby2.nik)).status).toBe(201);
    const board = (await (
      await send("GET", "/fleet-allocation/plan", viewer.cookie)
    ).json()) as {
      units: {
        code: string;
        active: boolean;
        slots: { nik: string; standby: boolean }[];
      }[];
    };

    const dept = board.units.find((u) => u.code === unitDept.code);
    expect(dept?.active).toBe(true);
    expect(dept?.slots.find((s) => s.nik === opStandby.nik)?.standby).toBe(
      true
    );

    // An inactive unit reaches the board only because the plan holds someone.
    const off = board.units.find((u) => u.code === unitOff.code);
    expect(off?.active).toBe(false);
    expect(off?.slots.map((s) => s.nik)).toEqual([opStandby2.nik]);
  });

  test("a spare carries the SIMPER codes they hold", async () => {
    /* The pool is browsed by someone deciding who can drive a given unit, and
       that is exactly what a code answers. Sending it with the board rather
       than making the screen ask per operator is what keeps a pool of several
       hundred to one request. */
    const board = (await (
      await send("GET", "/fleet-allocation/plan", viewer.cookie)
    ).json()) as { spares: { nik: string; skills: string[] }[] };

    const free = board.spares.find((s) => s.nik === opFree.nik);
    expect(free?.skills).toEqual([skillCode.name]);

    // And an operator with none of them says so with an empty list, not by
    // omitting the field — the screen renders no badges either way, but only
    // one of those shapes survives a client that reads `.length`.
    const bare = board.spares.find((s) => s.nik === opNoSkill.nik);
    expect(bare?.skills).toEqual([]);
  });

  /* The crew list under the board is one table over both halves of the
     workforce, so a paired operator has to arrive as completely as a spare:
     the same roster, the same permits, the same department. Half of them
     described would make the table describe two different things. */
  test("a paired operator carries what a spare carries", async () => {
    const board = (await (
      await send("GET", "/fleet-allocation/plan", viewer.cookie)
    ).json()) as {
      date: string;
      units: {
        code: string;
        slots: {
          nik: string;
          rosterCode: string | null;
          departmentName: string;
          skills: string[];
        }[];
      }[];
      spares: { nik: string; rosterCode: string | null }[];
    };

    const free = board.units.find((u) => u.code === unitFree.code);
    const day = free?.slots.find((s) => s.nik === opDay.nik);
    expect(day?.rosterCode).toBe("D");
    expect(day?.departmentName).toBe(`${tag} A`);
    expect(day?.skills).toEqual([]);

    const night = free?.slots.find((s) => s.nik === opNight.nik);
    expect(night?.rosterCode).toBe("N");

    // A spare the roster does not know reads null rather than going missing.
    expect(
      board.spares.find((s) => s.nik === opFree.nik)?.rosterCode
    ).toBeNull();
    expect(board.spares.find((s) => s.nik === opFit.nik)).toBeUndefined();

    // Stated, because the roster column it describes changes at midnight.
    expect(board.date).toBe(localDate(new Date()));
  });

  test("releasing frees the slot and the spare returns", async () => {
    const release = await send(
      "DELETE",
      `/fleet-allocation/plan/slots/${unitFree.code}/${opDay.nik}`,
      admin.cookie
    );
    expect(release.status).toBe(200);

    const again = await send(
      "DELETE",
      `/fleet-allocation/plan/slots/${unitFree.code}/${opDay.nik}`,
      admin.cookie
    );
    expect(again.status).toBe(404);

    const board = (await (
      await send("GET", "/fleet-allocation/plan", admin.cookie)
    ).json()) as {
      units: { code: string; slots: { nik: string }[] }[];
      spares: { nik: string }[];
    };
    const free = board.units.find((u) => u.code === unitFree.code);
    expect(free?.slots.map((s) => s.nik)).toEqual([opNight.nik]);
    expect(board.spares.map((s) => s.nik)).toContain(opDay.nik);
  });

  test("the operator, if they have an account, is told each change once it is made", async () => {
    const [account] = await db
      .insert(schema.users)
      .values({
        nik: opDay.nik,
        name: tag,
        passwordHash: "x",
        roleId: made.roles[0]!,
        mustChangePassword: false,
      })
      .returning({ id: schema.users.id });
    made.users.push(account!.id);

    expect((await pair(unitFree.code, opDay.nik)).status).toBe(201);
    expect(
      (
        await send(
          "DELETE",
          `/fleet-allocation/plan/slots/${unitFree.code}/${opDay.nik}`,
          admin.cookie
        )
      ).status
    ).toBe(200);

    const notices = await db
      .select({ params: schema.personNotifications.params })
      .from(schema.personNotifications)
      .where(
        and(
          eq(schema.personNotifications.employeeId, opDay.id),
          eq(schema.personNotifications.kind, "plan-changed")
        )
      )
      .orderBy(schema.personNotifications.createdAt);
    expect(notices.map((n) => n.params)).toEqual([
      { assigned: [unitFree.code], released: [], source: "board" },
      { assigned: [], released: [unitFree.code], source: "board" },
    ]);
  });
});

/**
 * What the board leaves out.
 *
 * The sharp edge of scoping, pinned on its own: a unit nobody configured does
 * not appear as a vacancy, so it goes quiet rather than loudly empty. That was
 * accepted deliberately (owner, 2026-08-31) — unscoped, the board covered the
 * whole register and every forklift and ambulance stood as an idle card nobody
 * would ever fill — but it has to stay a fact the suite states out loud rather
 * than one a future reader discovers.
 */
describe("PLAN carries the whole register, the engine does not", () => {
  test("a unit in no formation is on the PLAN board, with no fleet", async () => {
    /* The two scopes differ on purpose. A standing pairing is a fact about a
       person and a machine — true whether or not the machine is in a formation
       today — so PLAN has to be able to show it. Automatic allocation is a
       different question, and `allocation.test.ts` pins that it answers only
       about formations. */
    const board = (await (
      await send("GET", "/fleet-allocation/plan", admin.cookie)
    ).json()) as { units: { code: string; fleet: unknown }[] };

    const listed = board.units.find((u) => u.code === unitFree.code);
    expect(listed).toBeDefined();
    expect(listed!.fleet).not.toBeNull();

    // Take it out of its formation: it stays on the board and loses its fleet,
    // which is what puts it under the filter's no-fleet entry.
    await db
      .delete(schema.fleetUnits)
      .where(eq(schema.fleetUnits.unitId, unitFree.id));
    const after = (await (
      await send("GET", "/fleet-allocation/plan", admin.cookie)
    ).json()) as { units: { code: string; fleet: unknown }[] };
    const loose = after.units.find((u) => u.code === unitFree.code);
    expect(loose).toBeDefined();
    expect(loose!.fleet).toBeNull();

    // Put it back for the suites that follow.
    await db.insert(schema.fleetUnits).values({ fleetId, unitId: unitFree.id });
  });
});
