/**
 * The engine, over a fixture site built row by row.
 *
 * Every assertion here is about a decision that costs something in the yard:
 * a unit left without an operator, a spare who should have filled it and did
 * not, or one placed on a machine they may not drive. The pass rule itself is
 * pinned in `readiness.test.ts`; what this file tests is what the engine does
 * with the verdict.
 *
 *   bun --env-file=.env test src/modules/allocation/test/allocation.test.ts
 */

import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  test,
} from "bun:test";
import { and, eq, inArray } from "drizzle-orm";

import type { EmployeeStatus } from "@universe/contracts";

import { buildBoard, storeBoard } from "../allocation";
import { deriveDate } from "../../readiness/service";
import { pairingRefusal } from "../lookups";
import { db, schema } from "../../../db/index";
import { redis } from "../../../libs/redis";

const uid = () => crypto.randomUUID().slice(0, 8);
const tag = `ZZ Alokasi ${uid()}`;
const FTW_CLOSE = "04:45:00";
const DEADLINE = "05:15:00";

/**
 * A date per test, not one shared by all of them.
 *
 * The engine reads the whole site: every candidate rostered to the shift is in
 * the pool, including the ones an earlier test created. Sharing a date made
 * three tests pass or fail on the order they happened to run in — a spare left
 * behind by an earlier case took the vacancy this one was about. Isolation
 * here is a date, because a date is what the engine keys on.
 */
const dates: string[] = [];
/** One unused day per test, counted forward from a date no real data uses. */
const DAY_ONE = Date.UTC(1999, 2, 1);
function nextDate(): string {
  // Counted rather than formatted by hand: the suite outgrew March, and
  // "1999-03-32" reaches Postgres as a date error, not as a clear failure.
  const date = new Date(DAY_ONE + dates.length * 86_400_000)
    .toISOString()
    .slice(0, 10);
  dates.push(date);
  return date;
}

const made = {
  employees: [] as string[],
  units: [] as string[],
  docs: [] as string[],
  positions: [] as string[],
  departments: [] as string[],
  companies: [] as string[],
  simperCodes: [] as string[],
  catalogues: [] as string[],
};

/** unit_class / type / model / brand — required, and uninteresting here. */
let cls: string, typ: string, mdl: string, brd: string;

/**
 * One formation every fixture unit hauls for.
 *
 * Allocation is scoped to units that belong to a formation, so a unit created
 * outside one is invisible to the engine — correctly, and unhelpfully for a
 * test about the engine. The digger and the area live for the whole suite
 * because they are scaffolding rather than subject matter; the haulers come
 * and go with each test.
 */
let fleetId: string, fleetLeader: string;

let deptA: string, deptB: string, posAlloc: string, posOther: string;
let codeA: string;

/** NIKs are the join key to the snapshots; keep them digits-only and unique. */
let nextNik = 990000001;
const newNik = () => String(nextNik++);

/** Documentation range — never a booth on site. */
const liveIp = "203.0.113.180";

async function addEmployee(input: {
  nik: string;
  departmentId?: string;
  positionId?: string;
  simperExp?: string | null;
  status?: EmployeeStatus;
}) {
  const [row] = await db
    .insert(schema.employees)
    .values({
      nik: input.nik,
      name: `${tag} ${input.nik}`,
      companyId: made.companies[0]!,
      departmentId: input.departmentId ?? deptA,
      positionId: input.positionId ?? posAlloc,
      simperExp: input.simperExp ?? null,
      status: input.status ?? "aktif",
    })
    .returning({ id: schema.employees.id });
  made.employees.push(row!.id);
  return row!.id;
}

async function addUnit(input: {
  code: string;
  ftw?: boolean;
  departmentId?: string | null;
  simperCodeId?: string | null;
  breakdown?: boolean;
  standby?: boolean;
  /** Keyed on by Prioritas Alokasi; blank unless a test is about the order. */
  description?: string;
  /** The suite's one type unless a test is about comparing across types. */
  typeId?: string;
  active?: boolean;
}) {
  const [row] = await db
    .insert(schema.units)
    .values({
      code: input.code,
      classId: cls,
      typeId: input.typeId ?? typ,
      active: input.active ?? true,
      modelId: mdl,
      brandId: brd,
      ftw: input.ftw ?? false,
      departmentId: input.departmentId ?? null,
      simperCodeId: input.simperCodeId ?? null,
      breakdown: input.breakdown ?? false,
      standby: input.standby ?? false,
      ...(input.description ? { description: input.description } : {}),
    })
    .returning({ id: schema.units.id });
  made.units.push(row!.id);
  /* Allocation is scoped to formations, so a fixture unit hauls for the
     suite's fleet. Without this it is simply not on any board and every
     assertion below would be about an empty list. Scoping itself is pinned
     separately. */
  await db.insert(schema.fleetUnits).values({ fleetId, unitId: row!.id });
  /* Members carry their formation's area, because the area lives on the unit
     since 2026-09-04 and a formation's is its leader's. */
  await db
    .update(schema.units)
    .set({ workArea: `${tag} Pit` })
    .where(eq(schema.units.id, row!.id));
  return row!.id;
}

/**
 * A unit that belongs to no formation — Fleet Setting's no-fleet entry.
 *
 * Deliberately not a hauler: what these tests pin is that such a unit gets no
 * slot of its own, while the operator who holds it standing is still useful.
 */
async function addLooseUnit(code: string) {
  const [row] = await db
    .insert(schema.units)
    .values({ code, classId: cls, typeId: typ, modelId: mdl, brandId: brd })
    .returning({ id: schema.units.id });
  made.units.push(row!.id);
  return row!.id;
}

const roster = (date: string, employeeId: string, code: "D" | "N") =>
  db
    .insert(schema.rosterDays)
    .values({ documentId: rosterDoc, employeeId, date, code });

/**
 * The same day, filed under a document that is no longer in force.
 *
 * Its own document rather than a flag on the row: that is how the real thing
 * looks — a re-upload, or the unggul_att mirror taking a month over, archives
 * the old document whole and leaves every row it held exactly where it was.
 */
async function archivedRoster(
  date: string,
  employeeId: string,
  code: "D" | "N"
) {
  const [doc] = await db
    .insert(schema.rosterDocuments)
    .values({
      departmentId: deptA,
      month: "1999-04-01",
      fileName: `${tag}-arsip-${uid()}.xlsx`,
      uploadedBy: rosterDocUser,
      status: "arsip",
    })
    .returning({ id: schema.rosterDocuments.id });
  extraDocs.push(doc!.id);
  await db
    .insert(schema.rosterDays)
    .values({ documentId: doc!.id, employeeId, date, code });
}

const plan = (unitId: string, employeeId: string) =>
  db.insert(schema.fleetPlanSlots).values({ unitId, employeeId });

const tapAt = (date: string, nik: string, time: string | null) =>
  db
    .insert(schema.fingerReadings)
    .values({ nik, date, firstInAt: time ? `${date} ${time}` : null });

const ftwOk = (date: string, nik: string) =>
  db.insert(schema.ftwReadings).values({
    nik,
    date,
    name: tag,
    sleepMinutes: 400,
    sleepCategory: "Dapat Bekerja",
    ftwDecision: "FTW aman",
  });

let rosterDoc: string;
/** Extra documents a test makes, torn down whether or not the test passed. */
const extraDocs: string[] = [];
let rosterDocUser: string;

beforeAll(async () => {
  if (redis.status === "end") await redis.connect();

  const [company] = await db
    .insert(schema.companies)
    .values({ name: `${tag} PT`, code: `ZZ${uid()}` })
    .returning({ id: schema.companies.id });
  made.companies.push(company!.id);

  const depts = await db
    .insert(schema.departments)
    .values([
      { name: `${tag} Dept A`, companyId: company!.id },
      { name: `${tag} Dept B`, companyId: company!.id },
    ])
    .returning({ id: schema.departments.id });
  [deptA, deptB] = depts.map((d) => d.id) as [string, string];
  made.departments.push(deptA, deptB);

  const positions = await db
    .insert(schema.positions)
    .values([
      { name: `${tag} Operator`, departmentId: deptA, fleetAllocation: true },
      { name: `${tag} Admin`, departmentId: deptA, fleetAllocation: false },
    ])
    .returning({ id: schema.positions.id });
  [posAlloc, posOther] = positions.map((p) => p.id) as [string, string];
  made.positions.push(posAlloc, posOther);

  const [c] = await db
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
  cls = c!.id;
  typ = ty!.id;
  mdl = mo!.id;
  brd = br!.id;

  const [code] = await db
    .insert(schema.simperCodes)
    .values({ name: `${tag} A2B` })
    .returning({ id: schema.simperCodes.id });
  codeA = code!.id;
  made.simperCodes.push(codeA);

  const [user] = await db
    .insert(schema.users)
    .values({
      email: `zz-alok-${uid()}@uji.local`,
      name: tag,
      passwordHash: "x",
      roleId: (
        await db.select({ id: schema.roles.id }).from(schema.roles).limit(1)
      )[0]!.id,
      mustChangePassword: false,
    })
    .returning({ id: schema.users.id });
  rosterDocUser = user!.id;

  const [doc] = await db
    .insert(schema.rosterDocuments)
    .values({
      departmentId: deptA,
      month: "1999-03-01",
      fileName: `${tag}.xlsx`,
      uploadedBy: rosterDocUser,
    })
    .returning({ id: schema.rosterDocuments.id });
  rosterDoc = doc!.id;

  /* The suite's formation. Its digger is a unit like any other, but it is not
     in `made.units` — that list is emptied after every test, and the fleet
     that references the digger would block its deletion. */
  const [digger] = await db
    .insert(schema.units)
    .values({
      code: `${tag}-EX`,
      classId: cls,
      typeId: typ,
      modelId: mdl,
      brandId: brd,
      /* Broken down, so the scaffolding never becomes a competitor: the
         engine skips broken units, and without this the digger is an unplanned
         vacancy that sorts ahead of `-U1` by code and takes the spare the test
         is actually about. (It was standby until 2026-09-15, when standby
         units started being allocated.) */
      breakdown: true,
    })
    .returning({ id: schema.units.id });
  fleetLeader = digger!.id;
  const [fleet] = await db
    .insert(schema.fleets)
    .values({ leaderUnitId: fleetLeader })
    .returning({ id: schema.fleets.id });
  fleetId = fleet!.id;
  await db
    .update(schema.units)
    .set({ workArea: `${tag} Pit` })
    .where(eq(schema.units.id, fleetLeader));
});

afterAll(async () => {
  /* The formation first: the fleet references the digger with `restrict`, and
     the digger references the catalogues this block goes on to delete. */
  if (fleetId)
    await db.delete(schema.fleets).where(eq(schema.fleets.id, fleetId));
  if (fleetLeader) {
    await db
      .delete(schema.fleetActualSlots)
      .where(eq(schema.fleetActualSlots.unitId, fleetLeader));
    await db.delete(schema.units).where(eq(schema.units.id, fleetLeader));
  }

  for (const id of made.docs)
    await db
      .delete(schema.fleetActualDocuments)
      .where(eq(schema.fleetActualDocuments.id, id));
  if (dates.length)
    await db
      .delete(schema.fleetActualDocuments)
      .where(inArray(schema.fleetActualDocuments.date, dates));
  if (made.employees.length) {
    await db
      .delete(schema.fleetPlanSlots)
      .where(inArray(schema.fleetPlanSlots.employeeId, made.employees));
    await db
      .delete(schema.rosterDays)
      .where(inArray(schema.rosterDays.employeeId, made.employees));
  }
  await db
    .delete(schema.deviceLiveEvents)
    .where(eq(schema.deviceLiveEvents.ip, liveIp));
  await db.delete(schema.deviceTaps).where(eq(schema.deviceTaps.ip, liveIp));
  if (dates.length) {
    await db
      .delete(schema.ftwReadings)
      .where(inArray(schema.ftwReadings.date, dates));
    await db
      .delete(schema.fingerReadings)
      .where(inArray(schema.fingerReadings.date, dates));
  }
  const docs = [rosterDoc, ...extraDocs].filter(Boolean);
  if (docs.length) {
    await db
      .delete(schema.rosterDays)
      .where(inArray(schema.rosterDays.documentId, docs));
    await db
      .delete(schema.rosterDocuments)
      .where(inArray(schema.rosterDocuments.id, docs));
  }
  if (rosterDocUser)
    await db.delete(schema.users).where(eq(schema.users.id, rosterDocUser));
  if (made.employees.length)
    await db
      .delete(schema.employees)
      .where(inArray(schema.employees.id, made.employees));
  if (made.simperCodes.length)
    await db
      .delete(schema.simperCodes)
      .where(inArray(schema.simperCodes.id, made.simperCodes));
  if (cls)
    await db.delete(schema.unitClasses).where(eq(schema.unitClasses.id, cls));
  if (typ)
    await db.delete(schema.unitTypes).where(eq(schema.unitTypes.id, typ));
  if (mdl)
    await db.delete(schema.unitModels).where(eq(schema.unitModels.id, mdl));
  if (brd)
    await db.delete(schema.unitBrands).where(eq(schema.unitBrands.id, brd));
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
});

/**
 * Each test's units and plan slots, torn down after it.
 *
 * `fleet_plan_slots` carries no date — the plan is *standing*, so every unit in
 * it appears on every board, on every date. Giving each test its own date
 * therefore isolates the people but not the units: a vacancy left by an earlier
 * test sorts ahead by unit code and takes the spare this test is about. That is
 * the engine behaving correctly; it is the fixture that has to clean up.
 */
afterEach(async () => {
  if (!made.units.length) return;
  await db
    .delete(schema.fleetActualSlots)
    .where(inArray(schema.fleetActualSlots.unitId, made.units));
  await db
    .delete(schema.fleetPlanSlots)
    .where(inArray(schema.fleetPlanSlots.unitId, made.units));
  // Before the units: `fleet_units.unit_id` is `restrict`.
  await db
    .delete(schema.fleetUnits)
    .where(inArray(schema.fleetUnits.unitId, made.units));
  await db.delete(schema.units).where(inArray(schema.units.id, made.units));
  made.units.length = 0;
});

/** Only the units this test built — the dev database holds a real fleet too. */
const mine = async (date: string, shift: "day" | "night" = "day") => {
  const board = await buildBoard(date, shift, DEADLINE, FTW_CLOSE);
  return board.slots.filter((s) => made.units.includes(s.unitId));
};

/**
 * Where the board's arrivals actually come from.
 *
 * Every other test in this file writes `finger_readings` directly, which is
 * the right shortcut for testing the engine — but it hides the step that
 * produces those rows, and that step is the one a whole-muster simulation
 * found missing on 2026-09-14.
 *
 * Two readers hear a tap: the periodic pull, which also carries the direction
 * the machine recorded, and the live session, which hears it in about a second
 * and is told only who and when. Neither reaches the board on its own.
 * `deriveDate` is what turns either into the one-arrival-a-person reading the
 * board judges, and until it has run the board has nothing to seat anybody on.
 *
 * These tests pin that: the reduction is the step, and it is fed by both ears.
 */
describe("what the board counts as an arrival", () => {
  test("a tap nobody has reduced yet seats nobody", async () => {
    const date = nextDate();
    const nik = newNik();
    const person = await addEmployee({ nik });
    const unit = await addUnit({ code: `${tag}-LIVE1` });
    await roster(date, person, "D");
    await plan(unit, person);
    await ftwOk(date, nik);
    /* Heard, ticketed, and still not an arrival as far as the board knows. */
    await db
      .insert(schema.deviceLiveEvents)
      .values({ ip: liveIp, nik, at: `${date} 05:01:00` });

    const slot = (await mine(date)).find((s) => s.unitId === unit);
    expect(slot?.employeeId).toBeNull();
    expect(slot?.readiness?.finger).toBe("missing");
  });

  /*
   * And the pull can be dead for this to work. Before 2026-09-14 the reduction
   * read only `device_taps`, so a morning where the pull was down printed
   * tickets, filled the live log, and produced a board that seated nobody.
   */
  test("the live session alone is enough once the reading is rebuilt", async () => {
    const date = nextDate();
    const nik = newNik();
    const person = await addEmployee({ nik });
    const unit = await addUnit({ code: `${tag}-LIVE2` });
    await roster(date, person, "D");
    await plan(unit, person);
    await ftwOk(date, nik);
    await db
      .insert(schema.deviceLiveEvents)
      .values({ ip: liveIp, nik, at: `${date} 05:01:00` });
    await deriveDate(date);

    const slot = (await mine(date)).find((s) => s.unitId === unit);
    expect(slot?.employeeId).toBe(person);
    expect(slot?.source).toBe("plan");
    expect(slot?.tappedAt).toBe("05:01:00");
  });

  /* The ordinary path, for completeness: the pull's own tap reduces the same. */
  test("the pull alone is enough too", async () => {
    const date = nextDate();
    const nik = newNik();
    const person = await addEmployee({ nik });
    const unit = await addUnit({ code: `${tag}-LIVE3` });
    await roster(date, person, "D");
    await plan(unit, person);
    await ftwOk(date, nik);
    await db
      .insert(schema.deviceTaps)
      .values({ ip: liveIp, nik, at: `${date} 05:02:00`, direction: "in" });
    await deriveDate(date);

    const slot = (await mine(date)).find((s) => s.unitId === unit);
    expect(slot?.employeeId).toBe(person);
    expect(slot?.tappedAt).toBe("05:02:00");
  });
});

describe("the planned operator", () => {
  test("keeps the unit when they pass", async () => {
    const date = nextDate();
    const nik = newNik();
    const person = await addEmployee({ nik });
    const unit = await addUnit({ code: `${tag}-U1` });
    await roster(date, person, "D");
    await plan(unit, person);
    await tapAt(date, nik, "05:01:00");

    const slot = (await mine(date)).find((s) => s.unitId === unit);
    expect(slot?.employeeId).toBe(person);
    expect(slot?.source).toBe("plan");
    expect(slot?.tappedAt).toBe("05:01:00");
  });

  test("loses it when they tap after the deadline, and the unit stands empty", async () => {
    const date = nextDate();
    const nik = newNik();
    const person = await addEmployee({ nik });
    const unit = await addUnit({ code: `${tag}-U2` });
    await roster(date, person, "D");
    await plan(unit, person);
    await tapAt(date, nik, "05:40:00");

    const slot = (await mine(date)).find((s) => s.unitId === unit);
    expect(slot?.employeeId).toBeNull();
    expect(slot?.readiness?.finger).toBe("late");
  });

  test("is not considered when the roster puts them on the other shift", async () => {
    const date = nextDate();
    const nik = newNik();
    const person = await addEmployee({ nik });
    const unit = await addUnit({ code: `${tag}-U3` });
    await roster(date, person, "N");
    await plan(unit, person);
    await tapAt(date, nik, "05:01:00");

    const slot = (await mine(date, "day")).find((s) => s.unitId === unit);
    expect(slot?.employeeId).toBeNull();
  });
});

/*
 * PLAN pairs a unit with one Day operator and one Night one, and checks that
 * against the roster on the day the pair is *made*. Nothing rechecks it, so a
 * shift swap or a late roster upload can put both partners on one shift. The
 * plan rows are inserted partner-first in these tests precisely because the
 * join used to hand back that order and the board took the first row it saw.
 */
describe("two standing operators on one shift", () => {
  test("the unit goes to whichever of them tapped first", async () => {
    const date = nextDate();
    const lateNik = newNik();
    const earlyNik = newNik();
    const late = await addEmployee({ nik: lateNik });
    const early = await addEmployee({ nik: earlyNik });
    const unit = await addUnit({ code: `${tag}-P1` });
    await roster(date, late, "D");
    await roster(date, early, "D");
    // Paired first, so the old code seated this one on insertion order alone.
    await plan(unit, late);
    await plan(unit, early);
    await tapAt(date, lateNik, "05:01:00");
    await tapAt(date, earlyNik, "05:00:00");

    const slot = (await mine(date)).find((s) => s.unitId === unit);
    expect(slot?.employeeId).toBe(early);
    expect(slot?.source).toBe("plan");
    expect(slot?.tappedAt).toBe("05:00:00");
  });

  test("the other one is a spare, not a man written off the board", async () => {
    const date = nextDate();
    const lateNik = newNik();
    const earlyNik = newNik();
    const late = await addEmployee({ nik: lateNik });
    const early = await addEmployee({ nik: earlyNik });
    const shared = await addUnit({ code: `${tag}-P2` });
    const vacant = await addUnit({ code: `${tag}-P3` });
    await roster(date, late, "D");
    await roster(date, early, "D");
    await plan(shared, late);
    await plan(shared, early);
    await tapAt(date, lateNik, "05:01:00");
    await tapAt(date, earlyNik, "05:00:00");

    const slots = await mine(date);
    expect(slots.find((s) => s.unitId === shared)?.employeeId).toBe(early);
    /* He passed and he tapped in; losing the race for his own unit is no
       reason to keep him off every other one. Until 2026-09-05 he was struck
       from the spare pool because PLAN named him, and this vacancy stood
       empty beside him. */
    const filled = slots.find((s) => s.unitId === vacant);
    expect(filled?.employeeId).toBe(late);
    expect(filled?.source).toBe("spare");
  });

  test("a partner who failed does not take the unit down with them", async () => {
    const date = nextDate();
    const failedNik = newNik();
    const readyNik = newNik();
    const failed = await addEmployee({ nik: failedNik });
    const ready = await addEmployee({ nik: readyNik });
    const unit = await addUnit({ code: `${tag}-P4`, ftw: true });
    await roster(date, failed, "D");
    await roster(date, ready, "D");
    // First in, and the earlier tap of the two — but no FTW reading, which
    // this unit asks for. Being early is not the same as being able to drive.
    await plan(unit, failed);
    await plan(unit, ready);
    await tapAt(date, failedNik, "05:00:00");
    await tapAt(date, readyNik, "05:05:00");
    await ftwOk(date, readyNik);

    const slot = (await mine(date)).find((s) => s.unitId === unit);
    expect(slot?.employeeId).toBe(ready);
    expect(slot?.source).toBe("plan");
  });
});

/*
 * A month can hold several documents: a re-upload archives its predecessor
 * rather than deleting it, and the unggul_att mirror stands a spreadsheet
 * document down the same way when it takes a month over. Both keep every row
 * they held, so a query that joins `roster_days` on a date alone reads every
 * version of that day at once.
 */
describe("only the document in force is read", () => {
  test("a day that lives only in an archived document rosters nobody", async () => {
    const date = nextDate();
    const nik = newNik();
    const person = await addEmployee({ nik });
    const unit = await addUnit({ code: `${tag}-A1` });
    await plan(unit, person);
    await tapAt(date, nik, "05:00:00");

    await archivedRoster(date, person, "D");

    const slot = (await mine(date)).find((s) => s.unitId === unit);
    expect(slot?.employeeId).toBeNull();
  });

  /* The pool is keyed by employee, so a doubled row never doubled a person —
     it doubled every count read straight off the join instead. Asserted here
     anyway: the day this stops being a Map, the symptom should be a red test
     and not a board that seats one man on two units. */
  test("the same day in two documents still seats one operator", async () => {
    const date = nextDate();
    const nik = newNik();
    const person = await addEmployee({ nik });
    const unit = await addUnit({ code: `${tag}-A2` });
    await roster(date, person, "D");
    await plan(unit, person);
    await tapAt(date, nik, "05:00:00");

    await archivedRoster(date, person, "D");

    const seated = (await mine(date)).filter((s) => s.employeeId === person);
    expect(seated).toHaveLength(1);
    expect(seated[0]?.unitId).toBe(unit);
  });
});

describe("employment status is the first gate", () => {
  /*
   * Only `aktif` is allocatable (owner, 2026-09-03). `standby` is on the
   * payroll but not to be given a unit, and the roster does not know that —
   * these two pin that a full day's evidence (rostered, tapped in time, FTW
   * filed) still does not put such a person on a machine.
   */
  for (const status of ["standby", "nonaktif"] as const) {
    test(`a ${status} operator loses their own unit, however well they tapped`, async () => {
      const date = nextDate();
      const nik = newNik();
      const person = await addEmployee({ nik, status });
      const unit = await addUnit({ code: `${tag}-S${status[0]!}1` });
      await roster(date, person, "D");
      await plan(unit, person);
      await tapAt(date, nik, "05:01:00");

      const slot = (await mine(date)).find((s) => s.unitId === unit);
      expect(slot?.employeeId).toBeNull();
      // Not "late", not "missing" — they were never judged. The status gate
      // runs before readiness, so there is no readiness to report.
      expect(slot?.readiness).toBeNull();
    });

    test(`nor can a ${status} operator fill a vacancy as a spare`, async () => {
      const date = nextDate();
      const unit = await addUnit({ code: `${tag}-S${status[0]!}2` });

      const nik = newNik();
      const person = await addEmployee({ nik, status });
      await roster(date, person, "D");
      await tapAt(date, nik, "04:00:00");

      expect(
        (await mine(date)).find((s) => s.unitId === unit)?.employeeId
      ).toBeNull();
    });
  }

  test("a standby operator is refused by name when assigned by hand", async () => {
    const person = {
      id: "x",
      nik: "1",
      name: "x",
      statusValue: "standby" as const,
      departmentId: deptA,
      simperExp: null,
      positionName: "Driver OHT",
      fleetAllocation: true,
    };
    const refusal = pairingRefusal(
      {
        id: "u",
        code: "U",
        departmentId: null,
        departmentName: null,
        simperCodeId: null,
        simperCodeName: null,
      },
      person,
      { holdsCode: false, today: "2026-09-03" }
    );
    // The message names the status: "standby" and "nonaktif" call for
    // different follow-ups, and "sudah tidak aktif" would misreport the first.
    expect(refusal).toContain("standby");
  });
});

describe("a unit the plan says nothing about", () => {
  test("is on the board as a vacancy — PLAN says who usually drives a unit, not which units exist", async () => {
    const date = nextDate();
    // No plan slot at all. Building the board from `fleet_plan_slots` hid
    // exactly these units, and they are the ones most in need of a spare: a
    // unit with no standing operator is idle by default, not by accident.
    const unit = await addUnit({ code: `${tag}-U14` });

    const slot = (await mine(date)).find((s) => s.unitId === unit);
    expect(slot).toBeDefined();
    expect(slot!.employeeId).toBeNull();
  });

  test("is crewed from the spare pool like any other vacancy", async () => {
    const date = nextDate();
    const unit = await addUnit({ code: `${tag}-U15` });
    const nik = newNik();
    const spare = await addEmployee({ nik });
    await roster(date, spare, "D");
    await tapAt(date, nik, "04:20:00");

    const slot = (await mine(date)).find((s) => s.unitId === unit);
    expect(slot?.employeeId).toBe(spare);
    expect(slot?.source).toBe("spare");
  });
});

describe("units that need no operator", () => {
  test("a unit in breakdown is not on the board at all", async () => {
    const date = nextDate();
    const nik = newNik();
    const person = await addEmployee({ nik });
    const unit = await addUnit({ code: `${tag}-U4`, breakdown: true });
    await roster(date, person, "D");
    await plan(unit, person);
    await tapAt(date, nik, "05:01:00");

    expect((await mine(date)).find((s) => s.unitId === unit)).toBeUndefined();
  });
});

/*
 * Standby marks a unit, it does not stand it down (owner, 2026-09-15). The
 * board skipped standby units until then, and their operators went looking
 * for a spare seat while the unit sat in its formation uncrewed.
 */
describe("a unit on standby", () => {
  test("is on the board and seats its own operator", async () => {
    const date = nextDate();
    const nik = newNik();
    const person = await addEmployee({ nik });
    const unit = await addUnit({ code: `${tag}-U5`, standby: true });
    await roster(date, person, "D");
    await plan(unit, person);
    await tapAt(date, nik, "05:01:00");

    const slot = (await mine(date)).find((s) => s.unitId === unit);
    expect(slot?.employeeId).toBe(person);
    expect(slot?.source).toBe("plan");
  });
});

describe("FTW, where the unit asks for it", () => {
  test("a unit requiring FTW refuses an operator with no FTW row", async () => {
    const date = nextDate();
    const nik = newNik();
    const person = await addEmployee({ nik });
    const unit = await addUnit({ code: `${tag}-U6`, ftw: true });
    await roster(date, person, "D");
    await plan(unit, person);
    await tapAt(date, nik, "05:01:00");

    const slot = (await mine(date)).find((s) => s.unitId === unit);
    expect(slot?.employeeId).toBeNull();
    expect(slot?.readiness?.ftw).toBe("missing");
  });

  test("and accepts them once it is there", async () => {
    const date = nextDate();
    const nik = newNik();
    const person = await addEmployee({ nik });
    const unit = await addUnit({ code: `${tag}-U7`, ftw: true });
    await roster(date, person, "D");
    await plan(unit, person);
    await tapAt(date, nik, "05:01:00");
    await ftwOk(date, nik);

    expect((await mine(date)).find((s) => s.unitId === unit)?.employeeId).toBe(
      person
    );
  });

  test("a unit not requiring FTW takes the same person without one", async () => {
    const date = nextDate();
    const nik = newNik();
    const person = await addEmployee({ nik });
    const unit = await addUnit({ code: `${tag}-U8`, ftw: false });
    await roster(date, person, "D");
    await plan(unit, person);
    await tapAt(date, nik, "05:01:00");

    expect((await mine(date)).find((s) => s.unitId === unit)?.employeeId).toBe(
      person
    );
  });
});

describe("the spare pool", () => {
  test("fills a vacancy, first come first served", async () => {
    const date = nextDate();
    const absentNik = newNik();
    const absent = await addEmployee({ nik: absentNik });
    const unit = await addUnit({ code: `${tag}-U9` });
    await roster(date, absent, "D");
    await plan(unit, absent);
    await tapAt(date, absentNik, null);

    // Two spares, the later tap first in the table — order must come from the
    // tap, not from whatever the database hands back.
    const lateNik = newNik();
    const late = await addEmployee({ nik: lateNik });
    await roster(date, late, "D");
    await tapAt(date, lateNik, "05:10:00");

    const earlyNik = newNik();
    const early = await addEmployee({ nik: earlyNik });
    await roster(date, early, "D");
    await tapAt(date, earlyNik, "04:30:00");

    const slot = (await mine(date)).find((s) => s.unitId === unit);
    expect(slot?.employeeId).toBe(early);
    expect(slot?.source).toBe("spare");
    expect(slot?.tappedAt).toBe("04:30:00");
  });

  test("a spare without the unit's SIMPER code is passed over for one with it", async () => {
    const date = nextDate();
    const absentNik = newNik();
    const absent = await addEmployee({ nik: absentNik });
    const unit = await addUnit({ code: `${tag}-U10`, simperCodeId: codeA });
    await roster(date, absent, "D");
    await plan(unit, absent);
    await tapAt(date, absentNik, null);

    const unskilledNik = newNik();
    const unskilled = await addEmployee({ nik: unskilledNik });
    await roster(date, unskilled, "D");
    await tapAt(date, unskilledNik, "04:00:00");

    const skilledNik = newNik();
    const skilled = await addEmployee({ nik: skilledNik });
    await db
      .insert(schema.employeeSkills)
      .values({ employeeId: skilled, simperCodeId: codeA });
    await roster(date, skilled, "D");
    await tapAt(date, skilledNik, "04:50:00");

    // The unskilled spare tapped first and still does not get it.
    expect((await mine(date)).find((s) => s.unitId === unit)?.employeeId).toBe(
      skilled
    );
  });

  test("of two units a spare could take, the higher priority one gets them", async () => {
    /*
     * The whole point of Prioritas Alokasi. Both units are vacant, both are
     * within this spare's competence, and only one can have them.
     *
     * `-U31` sorts before `-U32` by code, which is what the engine used to go
     * by — and at this site that order is systematically wrong, because
     * excavator codes run smallest-first. So the test ranks the *later* code
     * first: if priority is ignored, `-U31` wins and this fails.
     */
    const date = nextDate();

    const small = await addUnit({
      code: `${tag}-U31`,
      description: `${tag} KECIL`,
    });
    const big = await addUnit({
      code: `${tag}-U32`,
      description: `${tag} BESAR`,
    });

    await db.insert(schema.allocationPriorities).values([
      { description: `${tag} BESAR`, rank: 1 },
      { description: `${tag} KECIL`, rank: 2 },
    ]);

    const nik = newNik();
    const spare = await addEmployee({ nik });
    await roster(date, spare, "D");
    await tapAt(date, nik, "04:20:00");

    const slots = await mine(date);
    expect(slots.find((s) => s.unitId === big)?.employeeId).toBe(spare);
    expect(slots.find((s) => s.unitId === small)?.employeeId).toBeNull();

    await db.delete(schema.allocationPriorities);
  });

  test("an unranked description waits behind every ranked one", async () => {
    /* A machine imported this morning must not take a seat from one somebody
       deliberately placed. Only `-U34` is ranked; `-U33` sorts earlier by code
       *and* is unranked, so nothing here can pass by accident. */
    const date = nextDate();

    const ranked = await addUnit({
      code: `${tag}-U34`,
      description: `${tag} DIURUT`,
    });
    const unranked = await addUnit({
      code: `${tag}-U33`,
      description: `${tag} BELUM`,
    });

    await db
      .insert(schema.allocationPriorities)
      .values({ description: `${tag} DIURUT`, rank: 1 });

    const nik = newNik();
    const spare = await addEmployee({ nik });
    await roster(date, spare, "D");
    await tapAt(date, nik, "04:20:00");

    const slots = await mine(date);
    expect(slots.find((s) => s.unitId === ranked)?.employeeId).toBe(spare);
    expect(slots.find((s) => s.unitId === unranked)?.employeeId).toBeNull();

    await db.delete(schema.allocationPriorities);
  });

  test("a spare from another department cannot take a departmental unit", async () => {
    const date = nextDate();
    const absentNik = newNik();
    const absent = await addEmployee({ nik: absentNik });
    const unit = await addUnit({ code: `${tag}-U11`, departmentId: deptB });
    await roster(date, absent, "D");
    await plan(unit, absent);
    await tapAt(date, absentNik, null);

    const outsiderNik = newNik();
    const outsider = await addEmployee({
      nik: outsiderNik,
      departmentId: deptA,
    });
    await roster(date, outsider, "D");
    await tapAt(date, outsiderNik, "04:00:00");

    expect(
      (await mine(date)).find((s) => s.unitId === unit)?.employeeId
    ).toBeNull();
  });

  test("someone whose position is outside fleet allocation is never a spare", async () => {
    const date = nextDate();
    const absentNik = newNik();
    const absent = await addEmployee({ nik: absentNik });
    const unit = await addUnit({ code: `${tag}-U12` });
    await roster(date, absent, "D");
    await plan(unit, absent);
    await tapAt(date, absentNik, null);

    const clerkNik = newNik();
    const clerk = await addEmployee({ nik: clerkNik, positionId: posOther });
    await roster(date, clerk, "D");
    await tapAt(date, clerkNik, "04:00:00");

    expect(
      (await mine(date)).find((s) => s.unitId === unit)?.employeeId
    ).toBeNull();
  });

  test("one spare fills one unit, not two", async () => {
    const date = nextDate();
    const a = await addUnit({ code: `${tag}-U13a` });
    const b = await addUnit({ code: `${tag}-U13b` });
    for (const unit of [a, b]) {
      const nik = newNik();
      const absent = await addEmployee({ nik });
      await roster(date, absent, "D");
      await plan(unit, absent);
      await tapAt(date, nik, null);
    }
    const spareNik = newNik();
    const spare = await addEmployee({ nik: spareNik });
    await roster(date, spare, "D");
    await tapAt(date, spareNik, "04:05:00");

    const slots = (await mine(date)).filter(
      (s) => s.unitId === a || s.unitId === b
    );
    expect(slots.filter((s) => s.employeeId === spare)).toHaveLength(1);
    expect(slots.filter((s) => s.employeeId === null)).toHaveLength(1);
  });
});

describe("an unattached spare outranks a standing operator", () => {
  test("even when the standing operator tapped first", async () => {
    /* Owner, 2026-09-01. Both are unattached today, but not for the same
       reason: A holds 4090 (broken down), B holds nothing anywhere. Seating A
       on someone else's unit is the expensive placement — when 4090 comes
       back, taking it means pulling A off a seat and opening a fresh vacancy
       mid-shift, which nothing here handles. So B goes first, despite tapping
       22 minutes later. */
    const date = nextDate();

    const nikA = newNik();
    const opA = await addEmployee({ nik: nikA });
    const broken = await addUnit({ code: `${tag}-B90`, breakdown: true });
    await plan(broken, opA);
    await roster(date, opA, "D");
    await tapAt(date, nikA, "04:48:00");

    const nikB = newNik();
    const opB = await addEmployee({ nik: nikB });
    await roster(date, opB, "D");
    await tapAt(date, nikB, "05:10:00");

    const onLeave = await addEmployee({ nik: newNik() });
    const vacant = await addUnit({ code: `${tag}-B28` });
    await plan(vacant, onLeave);

    const slots = await mine(date);
    // The broken unit is not a slot at all: it needs no operator, so it is not
    // a vacancy either — which is exactly why its holder is loose.
    expect(slots.find((s) => s.unitId === broken)).toBeUndefined();

    const seat = slots.find((s) => s.unitId === vacant);
    expect(seat?.employeeId).toBe(opB);
    expect(seat?.source).toBe("spare");
  });

  test("but a standing operator still takes a seat nobody else can", async () => {
    /* Ordering, never filtering. The unattached spare here lacks the SIMPER
       the unit demands, so the seat falls to the standing operator rather than
       standing empty — which would cost far more than the reshuffle the rule
       is avoiding. */
    const date = nextDate();
    const [code] = await db
      .insert(schema.simperCodes)
      .values({ name: `${tag} SKILL` })
      .returning({ id: schema.simperCodes.id });
    made.simperCodes.push(code!.id);

    const nikA = newNik();
    const opA = await addEmployee({ nik: nikA });
    await db
      .insert(schema.employeeSkills)
      .values({ employeeId: opA, simperCodeId: code!.id });
    const broken = await addUnit({ code: `${tag}-B91`, breakdown: true });
    await plan(broken, opA);
    await roster(date, opA, "D");
    await tapAt(date, nikA, "04:48:00");

    // Unattached, earlier tap, and still not a candidate: no such skill.
    const nikB = newNik();
    const opB = await addEmployee({ nik: nikB });
    await roster(date, opB, "D");
    await tapAt(date, nikB, "04:10:00");

    const onLeave = await addEmployee({ nik: newNik() });
    const vacant = await addUnit({
      code: `${tag}-B29`,
      simperCodeId: code!.id,
    });
    await plan(vacant, onLeave);

    const seat = (await mine(date)).find((s) => s.unitId === vacant);
    expect(seat?.employeeId).toBe(opA);
  });
});

/*
 * Owner, 2026-11-05. On the 2026-11-04 day board EX4011 (40T) went to the
 * spare who tapped first and held nothing above EXC 470, while two who tapped
 * later held codes up to the 200T and 250T diggers. Inside each tier, the
 * spare holding the highest SIMPER class now goes first; the tap only breaks
 * a tie. A class is the best Prioritas Alokasi rank among the active units
 * whose SIMPER code they hold — counted in the vacancy's own unit type,
 * because the ranks run across types and a dump-truck code says nothing about
 * driving an excavator.
 */
describe("spares are ranked by the highest SIMPER class they hold", () => {
  let otherType: string;
  const code: Record<"top" | "mid" | "low" | "other", string> = {
    top: "",
    mid: "",
    low: "",
    other: "",
  };
  const ticketNiks: string[] = [];
  const desc = {
    other: `${tag} KELAS LAIN`,
    top: `${tag} KELAS ATAS`,
    mid: `${tag} KELAS TENGAH`,
    low: `${tag} KELAS BAWAH`,
  };

  beforeAll(async () => {
    for (const key of Object.keys(code) as (keyof typeof code)[]) {
      const [row] = await db
        .insert(schema.simperCodes)
        .values({ name: `${tag} KELAS ${key}` })
        .returning({ id: schema.simperCodes.id });
      code[key] = row!.id;
      made.simperCodes.push(row!.id);
    }
    const [type] = await db
      .insert(schema.unitTypes)
      .values({ name: `${tag} T2` })
      .returning({ id: schema.unitTypes.id });
    otherType = type!.id;
  });

  /* The ladder each test climbs. Another type sits at the very top, as the
     site's excavators sit above its trucks. */
  const ladder = () =>
    db.insert(schema.allocationPriorities).values([
      { description: desc.other, rank: 1 },
      { description: desc.top, rank: 2 },
      { description: desc.mid, rank: 3 },
      { description: desc.low, rank: 4 },
    ]);

  afterEach(async () => {
    await db
      .delete(schema.allocationPriorities)
      .where(
        inArray(schema.allocationPriorities.description, Object.values(desc))
      );
    if (ticketNiks.length)
      await db
        .delete(schema.tickets)
        .where(inArray(schema.tickets.nik, ticketNiks));
  });

  afterAll(async () => {
    if (otherType)
      await db
        .delete(schema.unitTypes)
        .where(eq(schema.unitTypes.id, otherType));
  });

  /** A machine that only gives its SIMPER code a class — broken down, so
      never a vacancy of its own. */
  const classSource = (
    simperCodeId: string,
    description: string,
    over: { typeId?: string; active?: boolean } = {}
  ) =>
    addUnit({
      code: `${tag}-K${uid()}`,
      simperCodeId,
      description,
      breakdown: true,
      ...over,
    });

  const vacancy = (key: "mid" | "low") =>
    addUnit({
      code: `${tag}-V${key}${uid()}`,
      simperCodeId: code[key],
      description: desc[key],
    });

  async function spare(date: string, tap: string, held: string[]) {
    const nik = newNik();
    const id = await addEmployee({ nik });
    if (held.length)
      await db
        .insert(schema.employeeSkills)
        .values(held.map((simperCodeId) => ({ employeeId: id, simperCodeId })));
    await roster(date, id, "D");
    await tapAt(date, nik, tap);
    return { id, nik };
  }

  test("a later tap holding a higher class takes the bigger unit (the 2026-11-04 case)", async () => {
    const date = nextDate();
    await ladder();
    await classSource(code.top, desc.top);
    const mid = await vacancy("mid");
    const low = await vacancy("low");

    const early = await spare(date, "05:06:34", [code.mid, code.low]);
    const late = await spare(date, "05:12:11", [code.top, code.mid, code.low]);

    const slots = await mine(date);
    expect(slots.find((s) => s.unitId === mid)?.employeeId).toBe(late.id);
    expect(slots.find((s) => s.unitId === low)?.employeeId).toBe(early.id);
  });

  test("of two spares in the same class, the earlier tap", async () => {
    const date = nextDate();
    await ladder();
    await classSource(code.top, desc.top);
    const mid = await vacancy("mid");

    const early = await spare(date, "05:00:00", [code.top, code.mid]);
    await spare(date, "05:10:00", [code.top, code.mid]);

    const slot = (await mine(date)).find((s) => s.unitId === mid);
    expect(slot?.employeeId).toBe(early.id);
  });

  test("a class held in another unit type does not count", async () => {
    const date = nextDate();
    await ladder();
    await classSource(code.other, desc.other, { typeId: otherType });
    const low = await vacancy("low");

    const early = await spare(date, "05:00:00", [code.low]);
    await spare(date, "05:10:00", [code.other, code.low]);

    const slot = (await mine(date)).find((s) => s.unitId === low);
    expect(slot?.employeeId).toBe(early.id);
  });

  test("a code found only on an inactive unit gives no class", async () => {
    const date = nextDate();
    await ladder();
    await classSource(code.top, desc.top, { active: false });
    const low = await vacancy("low");

    const early = await spare(date, "05:00:00", [code.low]);
    await spare(date, "05:10:00", [code.top, code.low]);

    const slot = (await mine(date)).find((s) => s.unitId === low);
    expect(slot?.employeeId).toBe(early.id);
  });

  test("a code found only on an unranked description gives no class", async () => {
    const date = nextDate();
    await ladder();
    await classSource(code.top, `${tag} KELAS TANPA URUTAN`);
    const low = await vacancy("low");

    const early = await spare(date, "05:00:00", [code.low]);
    await spare(date, "05:10:00", [code.top, code.low]);

    const slot = (await mine(date)).find((s) => s.unitId === low);
    expect(slot?.employeeId).toBe(early.id);
  });

  test("an unattached spare still goes before a standing holder of a higher class", async () => {
    const date = nextDate();
    await ladder();
    await classSource(code.top, desc.top);
    const low = await vacancy("low");

    const standing = await spare(date, "04:48:00", [code.top, code.low]);
    const broken = await addUnit({
      code: `${tag}-KB${uid()}`,
      breakdown: true,
    });
    await plan(broken, standing.id);
    const unattached = await spare(date, "05:10:00", [code.low]);

    const slot = (await mine(date)).find((s) => s.unitId === low);
    expect(slot?.employeeId).toBe(unattached.id);
  });

  test("a spare holding a slip for the unit keeps it against a higher class", async () => {
    const date = nextDate();
    await ladder();
    await classSource(code.top, desc.top);
    const unitCode = `${tag}-VS${uid()}`;
    const low = await addUnit({
      code: unitCode,
      simperCodeId: code.low,
      description: desc.low,
    });

    await spare(date, "05:01:00", [code.top, code.low]);
    const slip = await spare(date, "05:05:00", [code.low]);
    await db.insert(schema.tickets).values({
      nik: slip.nik,
      date,
      shift: "day",
      ip: liveIp,
      status: "printed",
      contentHash: uid(),
      preview: "x",
      fields: { at: `${date} 05:05:00`, seat: { unit: unitCode } },
    });
    ticketNiks.push(slip.nik);

    const slot = (await mine(date)).find((s) => s.unitId === low);
    expect(slot?.employeeId).toBe(slip.id);
  });
});

describe("a unit outside every formation", () => {
  test("gets no slot of its own", async () => {
    const date = nextDate();
    const nik = newNik();
    const person = await addEmployee({ nik });
    const loose = await addLooseUnit(`${tag}-NF1`);
    await roster(date, person, "D");
    await plan(loose, person);
    await tapAt(date, nik, "04:05:00");

    // The engine allocates formations. A machine in none of them is not on
    // the board at all — not as a filled slot, and not as an idle one.
    expect((await mine(date)).find((s) => s.unitId === loose)).toBeUndefined();
  });

  test("leaves its standing operator free to fill a formation's vacancy", async () => {
    /* The reason the two scopes differ. A standing pairing on a unit with no
       formation is still a real fact, but it holds nobody back: the operator
       is a spare, and a spare is exactly what an empty seat in a fleet
       needs. */
    const date = nextDate();
    const looseNik = newNik();
    const looseOp = await addEmployee({ nik: looseNik });
    const loose = await addLooseUnit(`${tag}-NF2`);
    await roster(date, looseOp, "D");
    await plan(loose, looseOp);
    await tapAt(date, looseNik, "04:02:00");

    // A fleet unit whose own planned operator never turned up.
    const absentNik = newNik();
    const absent = await addEmployee({ nik: absentNik });
    const inFleet = await addUnit({ code: `${tag}-NF3` });
    await roster(date, absent, "D");
    await plan(inFleet, absent);
    await tapAt(date, absentNik, null);

    const slot = (await mine(date)).find((s) => s.unitId === inFleet);
    expect(slot?.employeeId).toBe(looseOp);
    expect(slot?.source).toBe("spare");
  });

  test("its operator still has to be on the roster", async () => {
    // Being a spare is not a way around the roster: someone not rostered to
    // this shift is not a candidate at all, however free their unit leaves
    // them.
    const date = nextDate();
    const offNik = newNik();
    const offToday = await addEmployee({ nik: offNik });
    const loose = await addLooseUnit(`${tag}-NF4`);
    await plan(loose, offToday);
    await tapAt(date, offNik, "04:01:00");

    const absentNik = newNik();
    const absent = await addEmployee({ nik: absentNik });
    const inFleet = await addUnit({ code: `${tag}-NF5` });
    await roster(date, absent, "D");
    await plan(inFleet, absent);
    await tapAt(date, absentNik, null);

    const slot = (await mine(date)).find((s) => s.unitId === inFleet);
    expect(slot?.employeeId).toBeNull();
  });

  test("a formation's own operator is served before any spare", async () => {
    const date = nextDate();
    const looseNik = newNik();
    const looseOp = await addEmployee({ nik: looseNik });
    const loose = await addLooseUnit(`${tag}-NF6`);
    await roster(date, looseOp, "D");
    await plan(loose, looseOp);
    // Tapped first, so first-come-first-served would hand them the unit if
    // the planned holder were not privileged over spares.
    await tapAt(date, looseNik, "04:00:00");

    const heldNik = newNik();
    const holder = await addEmployee({ nik: heldNik });
    const inFleet = await addUnit({ code: `${tag}-NF7` });
    await roster(date, holder, "D");
    await plan(inFleet, holder);
    await tapAt(date, heldNik, "04:30:00");

    const slot = (await mine(date)).find((s) => s.unitId === inFleet);
    expect(slot?.employeeId).toBe(holder);
    expect(slot?.source).toBe("plan");
  });
});

describe("storing it", () => {
  test("writes the board and replaces it on a regeneration", async () => {
    const date = nextDate();
    const board = await buildBoard(date, "day", DEADLINE, FTW_CLOSE);
    const first = await storeBoard(board);
    made.docs.push(first);
    const second = await storeBoard(
      await buildBoard(date, "day", DEADLINE, FTW_CLOSE)
    );
    made.docs.push(second);

    const docs = await db
      .select({ id: schema.fleetActualDocuments.id })
      .from(schema.fleetActualDocuments)
      .where(eq(schema.fleetActualDocuments.date, date));
    // One document per date × shift: regenerating re-answers the same morning
    // rather than filing a second opinion about it.
    expect(docs).toHaveLength(1);
    expect(docs[0]!.id).toBe(second);

    const stored = await db
      .select()
      .from(schema.fleetActualSlots)
      .where(eq(schema.fleetActualSlots.documentId, second));
    expect(stored.length).toBe(board.slots.length);
  });

  /**
   * A board records a shift that has already happened; Fleet Setting records
   * today. Reading the second through the first is what let an evening
   * reshuffle erase the morning board from the wall and relabel it with an
   * evening work area — a board that reads as correct and is not.
   */
  test("copies the formation onto the board rather than referencing it", async () => {
    const date = nextDate();
    await addUnit({ code: `${tag}-S1` });
    const doc = await storeBoard(
      await buildBoard(date, "day", DEADLINE, FTW_CLOSE)
    );
    made.docs.push(doc);

    const [snap] = await db
      .select()
      .from(schema.fleetActualFleets)
      .where(
        and(
          eq(schema.fleetActualFleets.documentId, doc),
          eq(schema.fleetActualFleets.leaderCode, `${tag}-EX`)
        )
      );
    // The words, not a pointer to where the words currently live.
    expect(snap?.workArea).toBe(`${tag} Pit`);
    expect(snap?.sourceFleetId).toBe(fleetId);

    const stored = await db
      .select()
      .from(schema.fleetActualSlots)
      .where(eq(schema.fleetActualSlots.documentId, doc));
    const mineOnly = stored.filter((r) => made.units.includes(r.unitId));
    expect(mineOnly.length).toBeGreaterThan(0);
    // Every unit on the board is filed under a formation of *this* board.
    for (const row of mineOnly) expect(row.boardFleetId).toBe(snap!.id);
  });

  test("keeps the formation after Fleet Setting disbands it", async () => {
    const date = nextDate();
    /* A formation of its own, disbanded mid-test — the admin who sets up five
       fleets in the morning and three different ones at night. */
    const [digger] = await db
      .insert(schema.units)
      .values({
        code: `${tag}-EVE`,
        classId: cls,
        typeId: typ,
        modelId: mdl,
        brandId: brd,
      })
      .returning({ id: schema.units.id });
    made.units.push(digger!.id);
    await db
      .update(schema.units)
      .set({ workArea: `${tag} Panel Malam` })
      .where(eq(schema.units.id, digger!.id));
    const [evening] = await db
      .insert(schema.fleets)
      .values({ leaderUnitId: digger!.id })
      .returning({ id: schema.fleets.id });

    const doc = await storeBoard(
      await buildBoard(date, "day", DEADLINE, FTW_CLOSE)
    );
    made.docs.push(doc);
    await db.delete(schema.fleets).where(eq(schema.fleets.id, evening!.id));

    const [snap] = await db
      .select()
      .from(schema.fleetActualFleets)
      .where(
        and(
          eq(schema.fleetActualFleets.documentId, doc),
          eq(schema.fleetActualFleets.leaderCode, `${tag}-EVE`)
        )
      );
    /* The formation is gone from Fleet Setting and the board still knows where
       that unit worked. `source_fleet_id` is `set null`, so the breadcrumb
       goes and the record does not. */
    expect(snap).toBeDefined();
    expect(snap!.workArea).toBe(`${tag} Panel Malam`);
    expect(snap!.sourceFleetId).toBeNull();

    const [slot] = await db
      .select()
      .from(schema.fleetActualSlots)
      .where(
        and(
          eq(schema.fleetActualSlots.documentId, doc),
          eq(schema.fleetActualSlots.unitId, digger!.id)
        )
      );
    expect(slot?.boardFleetId).toBe(snap!.id);
  });

  test("a regenerated board is identical — placement is deterministic", async () => {
    const date = nextDate();
    const a = await buildBoard(date, "day", DEADLINE, FTW_CLOSE);
    const b = await buildBoard(date, "day", DEADLINE, FTW_CLOSE);
    expect(b.slots.map((s) => [s.unitId, s.employeeId])).toEqual(
      a.slots.map((s) => [s.unitId, s.employeeId])
    );
  });
});

/*
 * Two standing partners, and the slip one of them already holds (2026-09-15).
 *
 * The earlier tap no longer wins on its own: a partner whose first-finger
 * slip named the unit keeps it against one who tapped first but was ready
 * only later.
 */
describe("a partner already holding a slip for the unit", () => {
  const ticketNiks: string[] = [];

  afterAll(async () => {
    if (ticketNiks.length)
      await db
        .delete(schema.tickets)
        .where(inArray(schema.tickets.nik, ticketNiks));
  });

  test("keeps the unit against an earlier tap", async () => {
    const date = nextDate();
    const earlyNik = newNik();
    const slipNik = newNik();
    const early = await addEmployee({ nik: earlyNik });
    const slip = await addEmployee({ nik: slipNik });
    const code = `${tag}-TK1`;
    const unit = await addUnit({ code });
    await roster(date, early, "D");
    await roster(date, slip, "D");
    await plan(unit, early);
    await plan(unit, slip);
    await tapAt(date, earlyNik, "05:01:00");
    await tapAt(date, slipNik, "05:05:00");

    await db.insert(schema.tickets).values({
      nik: slipNik,
      date,
      shift: "day",
      ip: liveIp,
      status: "printed",
      contentHash: uid(),
      preview: "x",
      fields: { at: `${date} 05:05:00`, seat: { unit: code } },
    });
    ticketNiks.push(slipNik);

    const slot = (await mine(date)).find((s) => s.unitId === unit);
    expect(slot?.employeeId).toBe(slip);
  });

  test("without a slip, the earlier tap still wins", async () => {
    const date = nextDate();
    const earlyNik = newNik();
    const lateNik = newNik();
    const early = await addEmployee({ nik: earlyNik });
    const late = await addEmployee({ nik: lateNik });
    const unit = await addUnit({ code: `${tag}-TK2` });
    await roster(date, early, "D");
    await roster(date, late, "D");
    await plan(unit, early);
    await plan(unit, late);
    await tapAt(date, earlyNik, "05:01:00");
    await tapAt(date, lateNik, "05:05:00");

    const slot = (await mine(date)).find((s) => s.unitId === unit);
    expect(slot?.employeeId).toBe(early);
  });
});

/*
 * A board regenerated after the second finger (2026-09-15). The spare already
 * holding a slip for a vacancy keeps it, instead of the tap order handing it
 * to somebody else while his paper still names it.
 */
describe("a spare already holding a slip for a vacancy", () => {
  const ticketNiks: string[] = [];

  afterAll(async () => {
    if (ticketNiks.length)
      await db
        .delete(schema.tickets)
        .where(inArray(schema.tickets.nik, ticketNiks));
  });

  test("keeps it against a spare who tapped earlier", async () => {
    const date = nextDate();
    const earlyNik = newNik();
    const slipNik = newNik();
    const early = await addEmployee({ nik: earlyNik });
    const slip = await addEmployee({ nik: slipNik });
    const code = `${tag}-SS1`;
    const unit = await addUnit({ code });
    await roster(date, early, "D");
    await roster(date, slip, "D");
    await tapAt(date, earlyNik, "05:01:00");
    await tapAt(date, slipNik, "05:05:00");

    await db.insert(schema.tickets).values({
      nik: slipNik,
      date,
      shift: "day",
      ip: liveIp,
      status: "printed",
      contentHash: uid(),
      preview: "x",
      fields: { at: `${date} 05:05:00`, seat: { unit: code } },
    });
    ticketNiks.push(slipNik);

    const slot = (await mine(date)).find((s) => s.unitId === unit);
    expect(slot?.employeeId).toBe(slip);
    expect(slot?.source).toBe("spare");
  });
});

/*
 * The spare pool's ride, copied onto the board when it is stored
 * (2026-09-15), so a Fleet Setting import for the next shift cannot change
 * what this shift's slips and wall say.
 */
describe("storing a board copies the spare bus", () => {
  let saved: (typeof schema.fleetSpareTransports.$inferSelect)[] = [];
  const docs: string[] = [];

  afterAll(async () => {
    await db.delete(schema.fleetSpareTransports);
    if (saved.length)
      await db.insert(schema.fleetSpareTransports).values(saved);
    if (docs.length)
      await db
        .delete(schema.fleetActualDocuments)
        .where(inArray(schema.fleetActualDocuments.id, docs));
  });

  test("the buses in order, and their area", async () => {
    saved = await db.select().from(schema.fleetSpareTransports);
    await db.delete(schema.fleetSpareTransports);
    const first = await addLooseUnit(`${tag}-SB1`);
    const second = await addLooseUnit(`${tag}-SB2`);
    await db.insert(schema.fleetSpareTransports).values([
      { transportUnitId: second, workArea: "PARKIRAN UJI", position: 1 },
      { transportUnitId: first, workArea: "PARKIRAN UJI", position: 0 },
    ]);

    const date = nextDate();
    const id = await storeBoard({ date, shift: "day", fleets: [], slots: [] });
    docs.push(id);
    /* Cleared before the fixture units go, so their deletion is not blocked. */
    await db.delete(schema.fleetSpareTransports);

    const [doc] = await db
      .select({
        area: schema.fleetActualDocuments.spareArea,
        buses: schema.fleetActualDocuments.spareBusCodes,
      })
      .from(schema.fleetActualDocuments)
      .where(eq(schema.fleetActualDocuments.id, id));
    expect(doc).toEqual({
      area: "PARKIRAN UJI",
      buses: [`${tag}-SB1`, `${tag}-SB2`],
    });
  });
});
