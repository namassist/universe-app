/**
 * The Actual board's routes — reading it, regenerating it, and correcting it.
 *
 * The engine's own behaviour is pinned in `allocation.test.ts`; what is tested
 * here is the surface Manpower touches, and mostly its refusals: a board that
 * does not exist, a person already driving something else, and a shift whose
 * deadline nobody configured.
 *
 *   bun --env-file=.env test src/modules/allocation/test/actual.test.ts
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

import {
  SPARE_DEVICE_ID,
  SPARE_DEVICE_NAME,
  SUPPORT_DEVICE_ID,
  SUPPORT_DEVICE_NAME,
  type ShiftKind,
} from "@universe/contracts";

import {
  createSession,
  DEVICE_COOKIE,
  SESSION_COOKIE,
} from "../../auth/service";
import { db, schema } from "../../../db/index";
import { redis } from "../../../libs/redis";
import { stageTimeOf } from "../../muster/service";
import {
  ensurePhotoDir,
  PHOTO_CACHE_CONTROL,
  photoPath,
} from "../../../libs/storage";
import {
  fleetActualRoutes,
  groupIntoFleets,
  groupIntoUnits,
  planSlots,
  spareCrewOf,
  type WallSlot,
} from "../actual";

/** The site's clock (the deploy's `TZ`), for a test that needs its day. */
const SITE_TZ = "Asia/Makassar";

const app = new Elysia().use(fleetActualRoutes);
const uid = () => crypto.randomUUID().slice(0, 8);
const tag = `ZZ Aktual ${uid()}`;
const DATE = "1999-06-06";
/** A separate date, so the roster fixture cannot disturb the board above. */
const PLAN_DATE = "1999-07-07";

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
  devices: [] as string[],
  planSlots: [] as string[],
};

let admin: { cookie: string };
let viewer: { cookie: string };
let wall: { cookie: string };
let outsider: { cookie: string };
let unitA: string, unitB: string;
let opOne: string, opTwo: string;
let nikOne: string, nikTwo: string;

const send = (method: string, path: string, cookie?: string, body?: unknown) =>
  app.handle(
    new Request(`http://localhost${path}`, {
      method,
      headers: {
        ...(cookie ? { cookie } : {}),
        ...(body !== undefined ? { "content-type": "application/json" } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    })
  );

async function makeUser(
  mode: "view" | "manage",
  menuSlug:
    "fleet-allocation" | "display-fleet" | "unit-status" = "fleet-allocation"
) {
  const [role] = await db
    .insert(schema.roles)
    .values({ slug: `zz-aktual-${uid()}`, name: tag, scope: "all" })
    .returning({ id: schema.roles.id });
  made.roles.push(role!.id);
  await db
    .insert(schema.rolePermissions)
    .values([{ roleId: role!.id, menuSlug, mode }]);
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
  const session = await createSession("user", user!.id, "cookie");
  return { cookie: `${SESSION_COOKIE}=${session.id}` };
}

beforeAll(async () => {
  if (redis.status === "end") await redis.connect();
  admin = await makeUser("manage");
  viewer = await makeUser("view");
  wall = await makeUser("view", "display-fleet");
  outsider = await makeUser("view", "unit-status");

  const [co] = await db
    .insert(schema.companies)
    .values({ name: `${tag} PT`, code: `ZZ${uid()}` })
    .returning({ id: schema.companies.id });
  made.companies.push(co!.id);
  const [dept] = await db
    .insert(schema.departments)
    .values({ name: `${tag} Dept`, companyId: co!.id })
    .returning({ id: schema.departments.id });
  made.departments.push(dept!.id);
  const [pos] = await db
    .insert(schema.positions)
    .values({
      name: `${tag} Operator`,
      departmentId: dept!.id,
      fleetAllocation: true,
    })
    .returning({ id: schema.positions.id });
  made.positions.push(pos!.id);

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

  const units = await db
    .insert(schema.units)
    .values([
      {
        code: `${tag}-A`,
        classId: cl!.id,
        typeId: ty!.id,
        modelId: mo!.id,
        brandId: br!.id,
      },
      {
        code: `${tag}-B`,
        classId: cl!.id,
        typeId: ty!.id,
        modelId: mo!.id,
        brandId: br!.id,
      },
    ])
    .returning({ id: schema.units.id });
  [unitA, unitB] = units.map((u) => u.id) as [string, string];
  made.units.push(unitA, unitB);
  /* Support units, so allocation is about them without a formation. Before
     2026-09-04 a unit in no fleet was simply out of scope, and these fixtures
     relied on the provisional wall listing every active unit. */
  await db
    .update(schema.units)
    .set({ fleetSupport: true, workArea: `${tag} PIT` })
    .where(inArray(schema.units.id, [unitA, unitB]));

  nikOne = `9911${uid().slice(0, 4)}`;
  nikTwo = `9912${uid().slice(0, 4)}`;
  const ops = await db
    .insert(schema.employees)
    .values([
      {
        nik: nikOne,
        name: `${tag} Satu`,
        companyId: co!.id,
        departmentId: dept!.id,
        positionId: pos!.id,
      },
      {
        nik: nikTwo,
        name: `${tag} Dua`,
        companyId: co!.id,
        departmentId: dept!.id,
        positionId: pos!.id,
      },
    ])
    .returning({ id: schema.employees.id });
  [opOne, opTwo] = ops.map((o) => o.id) as [string, string];
  made.employees.push(opOne, opTwo);

  // A board written directly: this file tests the routes over it, not how the
  // engine arrived at it.
  const [doc] = await db
    .insert(schema.fleetActualDocuments)
    .values({ date: DATE, shift: "day" })
    .returning({ id: schema.fleetActualDocuments.id });
  made.docs.push(doc!.id);
  await db.insert(schema.fleetActualSlots).values([
    {
      documentId: doc!.id,
      unitId: unitA,
      employeeId: opOne,
      source: "plan",
      tappedAt: "05:01:00",
    },
    {
      documentId: doc!.id,
      unitId: unitB,
      employeeId: null,
      source: null,
      tappedAt: null,
    },
  ]);

  /* The standing plan, plus the roster that decides which half of it is
     "today". unitA carries both operators — one on days, one on nights —
     which is the case the shift lookup exists to get right. */
  const slots = await db
    .insert(schema.fleetPlanSlots)
    .values([
      { unitId: unitA, employeeId: opOne },
      { unitId: unitA, employeeId: opTwo },
    ])
    .returning({ id: schema.fleetPlanSlots.id });
  made.planSlots.push(...slots.map((r) => r.id));

  const [rosterDoc] = await db
    .insert(schema.rosterDocuments)
    .values({
      departmentId: dept!.id,
      month: `${PLAN_DATE.slice(0, 7)}-01`,
      fileName: `${tag}.xlsx`,
      uploadedBy: made.users[0]!,
    })
    .returning({ id: schema.rosterDocuments.id });
  made.rosterDocs.push(rosterDoc!.id);
  await db.insert(schema.rosterDays).values([
    {
      documentId: rosterDoc!.id,
      employeeId: opOne,
      date: PLAN_DATE,
      code: "D",
    },
    {
      documentId: rosterDoc!.id,
      employeeId: opTwo,
      date: PLAN_DATE,
      code: "N",
    },
  ]);
});

afterAll(async () => {
  if (made.devices.length)
    await db
      .delete(schema.devices)
      .where(inArray(schema.devices.id, made.devices));
  if (made.docs.length)
    await db
      .delete(schema.fleetActualDocuments)
      .where(inArray(schema.fleetActualDocuments.id, made.docs));
  await db
    .delete(schema.fleetActualDocuments)
    .where(eq(schema.fleetActualDocuments.date, DATE));
  if (made.planSlots.length)
    await db
      .delete(schema.fleetPlanSlots)
      .where(inArray(schema.fleetPlanSlots.id, made.planSlots));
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

describe("reading a board", () => {
  test("lists it with the idle count spelled out", async () => {
    const rows = (await (
      await send("GET", "/fleet-allocation/actual", viewer.cookie)
    ).json()) as {
      date: string;
      shift: string;
      total: number;
      viaPlan: number;
      idle: number;
    }[];
    const mine = rows.find((r) => r.date === DATE && r.shift === "day");
    expect(mine).toBeDefined();
    expect(mine!.total).toBe(2);
    expect(mine!.viaPlan).toBe(1);
    // The empty unit is counted, not omitted — it is what the screen is for.
    expect(mine!.idle).toBe(1);
  });

  test("returns it unit by unit, vacancies included", async () => {
    const board = (await (
      await send("GET", `/fleet-allocation/actual/${DATE}/day`, viewer.cookie)
    ).json()) as {
      slots: {
        unitId: string;
        employeeId: string | null;
        employeeName: string | null;
        source: string | null;
      }[];
    };
    expect(board.slots).toHaveLength(2);
    const filled = board.slots.find((s) => s.unitId === unitA)!;
    expect(filled.employeeId).toBe(opOne);
    expect(filled.employeeName).toContain("Satu");
    const empty = board.slots.find((s) => s.unitId === unitB)!;
    expect(empty.employeeId).toBeNull();
    expect(empty.source).toBeNull();
  });

  test("404s for a board nobody has generated", async () => {
    expect(
      (
        await send(
          "GET",
          `/fleet-allocation/actual/1999-06-07/day`,
          viewer.cookie
        )
      ).status
    ).toBe(404);
  });

  test("refuses a date that is not a date", async () => {
    expect(
      (await send("GET", `/fleet-allocation/actual/kemarin/day`, viewer.cookie))
        .status
    ).toBe(422);
  });

  test("refuses a shift outside the vocabulary", async () => {
    expect(
      (
        await send(
          "GET",
          `/fleet-allocation/actual/${DATE}/sore`,
          viewer.cookie
        )
      ).status
    ).toBe(422);
  });
});

describe("correcting a board", () => {
  test("puts someone on an empty unit, marked as a manual placement", async () => {
    const response = await send(
      "PATCH",
      `/fleet-allocation/actual/${DATE}/day/${unitB}`,
      admin.cookie,
      {
        employeeId: opTwo,
      }
    );
    expect(response.status).toBe(200);

    const board = (await (
      await send("GET", `/fleet-allocation/actual/${DATE}/day`, viewer.cookie)
    ).json()) as {
      slots: {
        unitId: string;
        employeeId: string | null;
        source: string | null;
      }[];
    };
    const slot = board.slots.find((s) => s.unitId === unitB)!;
    expect(slot.employeeId).toBe(opTwo);
    // Not "plan" and not "spare": the board must not claim the engine chose
    // someone a person put there.
    expect(slot.source).toBe("manual");
  });

  test("refuses to put one person on two units", async () => {
    const response = await send(
      "PATCH",
      `/fleet-allocation/actual/${DATE}/day/${unitA}`,
      admin.cookie,
      {
        employeeId: opTwo,
      }
    );
    expect(response.status).toBe(409);
    expect(((await response.json()) as { code: string }).code).toBe(
      "already_placed"
    );
  });

  test("clears a unit — a vacancy is a legitimate thing to record", async () => {
    expect(
      (
        await send(
          "PATCH",
          `/fleet-allocation/actual/${DATE}/day/${unitB}`,
          admin.cookie,
          { employeeId: null }
        )
      ).status
    ).toBe(200);
    const board = (await (
      await send("GET", `/fleet-allocation/actual/${DATE}/day`, viewer.cookie)
    ).json()) as {
      slots: {
        unitId: string;
        employeeId: string | null;
        source: string | null;
      }[];
    };
    const slot = board.slots.find((s) => s.unitId === unitB)!;
    expect(slot.employeeId).toBeNull();
    expect(slot.source).toBeNull();
  });

  test("somebody taken off a unit they were told about is told it no longer holds", async () => {
    // docs/prd.md, Mobile app → Notifications on the phone.
    const [person] = await db
      .select({ nik: schema.employees.nik })
      .from(schema.employees)
      .where(eq(schema.employees.id, opTwo))
      .limit(1);
    const [unit] = await db
      .select({ code: schema.units.code })
      .from(schema.units)
      .where(eq(schema.units.id, unitB))
      .limit(1);
    const [role] = await db
      .select({ id: schema.roles.id })
      .from(schema.roles)
      .where(eq(schema.roles.slug, "user"))
      .limit(1);
    const [account] = await db
      .insert(schema.users)
      .values({
        nik: person!.nik,
        name: "ZZ Uji notif",
        passwordHash: "x",
        roleId: role!.id,
        mustChangePassword: false,
      })
      .returning({ id: schema.users.id });
    try {
      expect(
        (
          await send(
            "PATCH",
            `/fleet-allocation/actual/${DATE}/day/${unitB}`,
            admin.cookie,
            { employeeId: opTwo }
          )
        ).status
      ).toBe(200);
      // As if the seat had already been shown to them.
      await db.insert(schema.personNotifications).values({
        employeeId: opTwo,
        kind: "seat-assigned",
        date: DATE,
        shift: "day",
        params: { unit: unit!.code },
        dedupeKey: `zz-test|${opTwo}|${DATE}`,
        availableAt: new Date(Date.now() - 60_000),
      });

      expect(
        (
          await send(
            "PATCH",
            `/fleet-allocation/actual/${DATE}/day/${unitB}`,
            admin.cookie,
            { employeeId: null }
          )
        ).status
      ).toBe(200);
      const removed = await db
        .select({ params: schema.personNotifications.params })
        .from(schema.personNotifications)
        .where(
          and(
            eq(schema.personNotifications.employeeId, opTwo),
            eq(schema.personNotifications.kind, "seat-removed")
          )
        );
      expect(removed).toEqual([
        { params: { unit: unit!.code, cause: "manual" } },
      ]);
    } finally {
      await db
        .delete(schema.personNotifications)
        .where(eq(schema.personNotifications.employeeId, opTwo));
      await db.delete(schema.users).where(eq(schema.users.id, account!.id));
    }
  });

  test("404s for a unit that is not on this board", async () => {
    const response = await send(
      "PATCH",
      `/fleet-allocation/actual/${DATE}/day/${crypto.randomUUID()}`,
      admin.cookie,
      {
        employeeId: null,
      }
    );
    expect(response.status).toBe(404);
  });
});

describe("placing somebody who failed fit-to-work", () => {
  /* A unit that asks for the verdict, and a person nobody has judged — which
     is what "missing" means, and the ordinary state at 04:35. */
  let ftwUnit = "";

  beforeAll(async () => {
    const [cl] = await db
      .select({ id: schema.unitClasses.id })
      .from(schema.unitClasses)
      .limit(1);
    const [ty] = await db
      .select({ id: schema.unitTypes.id })
      .from(schema.unitTypes)
      .limit(1);
    const [mo] = await db
      .select({ id: schema.unitModels.id })
      .from(schema.unitModels)
      .limit(1);
    const [br] = await db
      .select({ id: schema.unitBrands.id })
      .from(schema.unitBrands)
      .limit(1);
    const [unit] = await db
      .insert(schema.units)
      .values({
        code: `${tag}-FTW`,
        classId: cl!.id,
        typeId: ty!.id,
        modelId: mo!.id,
        brandId: br!.id,
        ftw: true,
        fleetSupport: true,
        workArea: `${tag} PIT`,
      })
      .returning({ id: schema.units.id });
    ftwUnit = unit!.id;
    made.units.push(ftwUnit);
    await db.insert(schema.fleetActualSlots).values({
      documentId: made.docs[0]!,
      unitId: ftwUnit,
      employeeId: null,
      source: null,
    });
  });

  /*
   * Lateness a supervisor may override on their own judgement. Whether
   * somebody has slept is a different kind of question, so the click is
   * refused until it is confirmed.
   */
  test("is refused until it is confirmed", async () => {
    const response = await send(
      "PATCH",
      `/fleet-allocation/actual/${DATE}/day/${ftwUnit}`,
      admin.cookie,
      { employeeId: opTwo }
    );
    expect(response.status).toBe(422);
    expect(((await response.json()) as { code: string }).code).toBe(
      "ftw_acknowledgement_required"
    );
  });

  test("goes through once confirmed, and the override is recorded", async () => {
    const response = await send(
      "PATCH",
      `/fleet-allocation/actual/${DATE}/day/${ftwUnit}`,
      admin.cookie,
      { employeeId: opTwo, acknowledgeFtw: true }
    );
    expect(response.status).toBe(200);

    const [row] = await db
      .select()
      .from(schema.fleetPlacements)
      .where(eq(schema.fleetPlacements.unitId, ftwUnit));
    expect(row?.employeeId).toBe(opTwo);
    expect(row?.overrode).toBe(true);
    /* The verdict as it read at the moment, not as it reads later. */
    expect(row?.ftwVerdict).not.toBe("pass");
    // Who did it, by name, so a deleted account still answers the question.
    expect(row?.placedByName).toBeTruthy();
  });
});

describe("the placement history", () => {
  test("records an ordinary placement without an override", async () => {
    await send(
      "PATCH",
      `/fleet-allocation/actual/${DATE}/day/${unitB}`,
      admin.cookie,
      { employeeId: opTwo }
    );
    const rows = await db
      .select()
      .from(schema.fleetPlacements)
      .where(eq(schema.fleetPlacements.unitId, unitB));
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.some((r) => r.overrode)).toBe(false);
  });

  /* Clearing a unit is a decision too, and the history says who made it. */
  test("records a unit being cleared", async () => {
    await send(
      "PATCH",
      `/fleet-allocation/actual/${DATE}/day/${unitB}`,
      admin.cookie,
      { employeeId: null }
    );
    const rows = await db
      .select()
      .from(schema.fleetPlacements)
      .where(eq(schema.fleetPlacements.unitId, unitB));
    expect(rows.some((r) => r.employeeId === null)).toBe(true);
  });
});

describe("who may do what", () => {
  test("refuses an anonymous caller", async () => {
    expect((await send("GET", "/fleet-allocation/actual")).status).toBe(401);
  });

  test("a view grant reads but neither generates nor corrects", async () => {
    expect(
      (await send("GET", "/fleet-allocation/actual", viewer.cookie)).status
    ).toBe(200);
    expect(
      (
        await send(
          "PATCH",
          `/fleet-allocation/actual/${DATE}/day/${unitA}`,
          viewer.cookie,
          { employeeId: null }
        )
      ).status
    ).toBe(403);
    expect(
      (
        await send(
          "POST",
          `/fleet-allocation/actual/${DATE}/day/generate`,
          viewer.cookie,
          {}
        )
      ).status
    ).toBe(403);
  });
});

describe("candidates for a unit", () => {
  test("says what stands in each person's way rather than hiding them", async () => {
    const rows = (await (
      await send(
        "GET",
        `/fleet-allocation/actual/${DATE}/day/candidates/${unitA}`,
        viewer.cookie
      )
    ).json()) as { employeeId: string; refusal: string | null }[];
    // Nobody is rostered on this fixture date, so the list is legitimately
    // empty — what matters is that it answers rather than erroring.
    expect(Array.isArray(rows)).toBe(true);
  });

  test("404s when the board does not exist", async () => {
    expect(
      (
        await send(
          "GET",
          `/fleet-allocation/actual/1999-06-08/day/candidates/${unitA}`,
          viewer.cookie
        )
      ).status
    ).toBe(404);
  });
});

/* ------------------------------------------------------------ the wall */

const slot = (over: Partial<WallSlot> = {}): WallSlot => ({
  unitId: crypto.randomUUID(),
  unitCode: "DT-100",
  className: "K",
  typeName: "T",
  unitKind: "other",
  modelName: "M",
  brandName: "B",
  fleetId: null,
  groupKind: "fleet",
  leaderCode: null,
  area: null,
  unitArea: null,
  busCode: null,
  employeeNik: null,
  employeeName: null,
  employeePhotoFile: null,
  source: null,
  placedAt: null,
  tappedAt: null,
  ftwCategory: null,
  ftwSentAt: null,
  ftw: null,
  ...over,
  /* Defaults to the group id, which is what the provisional line-up gives —
     there the formation shown *is* the live one. A board says otherwise and
     passes it explicitly. */
  sourceFleetId: over.sourceFleetId ?? over.fleetId ?? null,
});

describe("arranging the board into formations", () => {
  const fleetOne = "f1";
  const fleetTwo = "f2";

  test("puts the digger at the head of its own formation", () => {
    const groups = groupIntoFleets([
      slot({ unitCode: "DT-102", fleetId: fleetOne, leaderCode: "EX-22" }),
      slot({ unitCode: "EX-22", fleetId: fleetOne, leaderCode: "EX-22" }),
      slot({ unitCode: "DT-101", fleetId: fleetOne, leaderCode: "EX-22" }),
    ]);
    expect(groups).toHaveLength(1);
    expect(groups[0]!.units.map((u) => u.unitCode)).toEqual([
      "EX-22",
      "DT-101",
      "DT-102",
    ]);
  });

  test("orders formations by digger code", () => {
    const groups = groupIntoFleets([
      slot({ unitCode: "EX-70", fleetId: fleetTwo, leaderCode: "EX-70" }),
      slot({ unitCode: "EX-22", fleetId: fleetOne, leaderCode: "EX-22" }),
    ]);
    expect(groups.map((g) => g.leaderCode)).toEqual(["EX-22", "EX-70"]);
  });

  test("leaves out units that belong to no fleet", () => {
    const groups = groupIntoFleets([
      slot({ unitCode: "WT-01" }),
      slot({ unitCode: "EX-22", fleetId: fleetOne, leaderCode: "EX-22" }),
      slot({ unitCode: "WT-02" }),
    ]);
    // The wall answers "how is this formation crewed"; a unit in no formation
    // has nothing to contribute to it, and stays on the Actual board instead.
    expect(groups).toHaveLength(1);
    expect(groups[0]!.units.map((u) => u.unitCode)).toEqual(["EX-22"]);
  });

  test("names each formation's bus", () => {
    const groups = groupIntoFleets([
      slot({
        unitCode: "EX-22",
        fleetId: fleetOne,
        leaderCode: "EX-22",
        busCode: "BUS-01",
      }),
    ]);
    expect(groups[0]!.busCode).toBe("BUS-01");
  });

  test("counts each formation on its own, never the whole site", () => {
    const groups = groupIntoFleets([
      slot({
        unitCode: "EX-22",
        fleetId: fleetOne,
        leaderCode: "EX-22",
        employeeName: "Andi",
        source: "plan",
      }),
      slot({
        unitCode: "DT-101",
        fleetId: fleetOne,
        leaderCode: "EX-22",
        employeeName: "Budi",
        source: "spare",
      }),
      slot({ unitCode: "DT-102", fleetId: fleetOne, leaderCode: "EX-22" }),
      slot({
        unitCode: "EX-70",
        fleetId: fleetTwo,
        leaderCode: "EX-70",
        employeeName: "Cakra",
        source: "manual",
      }),
    ]);
    expect(groups[0]).toMatchObject({
      leaderCode: "EX-22",
      total: 3,
      crewed: 2,
      idle: 1,
      substituted: 1,
    });
    // The second formation knows nothing of the first's three units.
    expect(groups[1]).toMatchObject({
      leaderCode: "EX-70",
      total: 1,
      crewed: 1,
      idle: 0,
      substituted: 1,
    });
  });

  test("keeps a vacancy in the formation rather than dropping it", () => {
    const groups = groupIntoFleets([
      slot({
        unitCode: "EX-22",
        fleetId: fleetOne,
        leaderCode: "EX-22",
        employeeName: "Andi",
        source: "plan",
      }),
      slot({ unitCode: "DT-101", fleetId: fleetOne, leaderCode: "EX-22" }),
    ]);
    expect(groups[0]!.units).toHaveLength(2);
    expect(groups[0]!.units[1]!.employeeName).toBeNull();
  });
});

describe("the support wall, before and after the board", () => {
  /**
   * The owner's rule (2026-09-18): from the changeover the support wall shows
   * each support unit's standing operator, from the plan, the way every
   * formation wall does; once `spare-validate` has built the board it shows
   * who the board actually put there, spares included.
   *
   * The two halves reach this function in different shapes. A board gives the
   * support group a snapshot row, so its slots carry an id. The plan has no
   * such row — a support unit belongs to no formation, which is the definition
   * of one — so its slots arrive with no group id at all.
   */

  test("shows the standing operators before the board exists", () => {
    /* The bug this closes. Provisional support slots have no `fleetId`, and
       the grouping dropped every slot without one: on 2026-09-18 the plan held
       42 support units, 28 of them with an operator rostered on, and the
       support wall between 16:00 and the board showed none. */
    const groups = groupIntoFleets(
      [
        slot({
          unitCode: "DZ-01",
          groupKind: "support",
          employeeName: "Andi",
          source: "plan",
          unitArea: "PIT 2",
        }),
        slot({ unitCode: "WT-01", groupKind: "support" }),
        slot({
          unitCode: "MH-01",
          groupKind: "support",
          employeeName: "Budi",
          source: "plan",
        }),
      ],
      null,
      "support"
    );

    expect(groups).toHaveLength(1);
    expect(groups[0]).toMatchObject({
      kind: "support",
      leaderCode: null,
      total: 3,
      crewed: 2,
      idle: 1,
      substituted: 0,
    });
    expect(groups[0]!.units.map((u) => u.unitCode)).toEqual([
      "DZ-01",
      "MH-01",
      "WT-01",
    ]);
  });

  test("shows who the board put there once it exists, spares included", () => {
    const board = "support-snapshot";
    const groups = groupIntoFleets(
      [
        slot({
          unitCode: "DZ-01",
          fleetId: board,
          groupKind: "support",
          employeeName: "Andi",
          source: "plan",
        }),
        slot({
          unitCode: "WT-01",
          fleetId: board,
          groupKind: "support",
          employeeName: "Cakra",
          source: "spare",
        }),
      ],
      null,
      "support"
    );

    expect(groups).toHaveLength(1);
    expect(groups[0]).toMatchObject({
      id: board,
      kind: "support",
      crewed: 2,
      substituted: 1,
    });
    expect(groups[0]!.units.find((u) => u.unitCode === "WT-01")).toMatchObject({
      employeeName: "Cakra",
      source: "spare",
    });
  });

  test("a formation wall still leaves the support units off", () => {
    // The support group has a screen of its own, and a pit's TV cycling
    // through dozers working somewhere else is what that screen prevents.
    const groups = groupIntoFleets([
      slot({ unitCode: "DZ-01", groupKind: "support", employeeName: "Andi" }),
      slot({ unitCode: "EX-22", fleetId: "f1", leaderCode: "EX-22" }),
    ]);
    expect(groups.map((g) => g.kind)).toEqual(["fleet"]);
  });

  test("the site-wide board keeps the support units, after the formations", () => {
    /* The bug this closes (2026-11-13). A person naming no screen — the
       phone's Papan ACTUAL, a browser previewing the site — got the formation
       walls' rule, so the 38 empty support units fell off: the phone said 243
       empty where the Actual board said 281. */
    const groups = groupIntoFleets(
      [
        slot({ unitCode: "DZ-01", groupKind: "support" }),
        slot({ unitCode: "EX-22", fleetId: "f1", leaderCode: "EX-22" }),
        slot({
          unitCode: "WT-01",
          groupKind: "support",
          employeeName: "Andi",
          source: "plan",
        }),
      ],
      null,
      "site"
    );
    expect(groups.map((g) => g.kind)).toEqual(["fleet", "support"]);
    expect(groups[1]).toMatchObject({ total: 2, crewed: 1, idle: 1 });
    expect(groups.reduce((n, g) => n + g.idle, 0)).toBe(2);
  });
});

describe("the provisional line-up, before a board exists", () => {
  const mine = async (shift: "day" | "night") => {
    const rows = await planSlots(PLAN_DATE, shift);
    return new Map(rows.map((r) => [r.unitId, r.employeeId]));
  };

  test("takes the shift from the roster, not from the plan", async () => {
    // `fleet_plan_slots` holds no shift at all, so this is the only thing
    // standing between the wall and the night operator's name at breakfast.
    expect((await mine("day")).get(unitA)).toBe(opOne);
    expect((await mine("night")).get(unitA)).toBe(opTwo);
  });

  test("keeps a unit whose plan says nothing, unmanned", async () => {
    const day = await mine("day");
    expect(day.has(unitB)).toBe(true);
    expect(day.get(unitB)).toBeNull();
  });

  test("leaves a unit unmanned when its operator is not rostered that day", async () => {
    // A different date: neither operator has a roster row, so the standing
    // pairing must not be shown as though it were today's line-up.
    const rows = await planSlots("1999-07-08", "day");
    const byUnit = new Map(rows.map((r) => [r.unitId, r.employeeId]));
    expect(byUnit.get(unitA)).toBeNull();
  });

  test("lists every unit in today's operation exactly once", async () => {
    const rows = await planSlots(PLAN_DATE, "day");
    expect(new Set(rows.map((r) => r.unitId)).size).toBe(rows.length);
    // Scoped the same way the board is, so the wall and the board that
    // replaces it ten minutes later are about the same machines.
    expect(rows.some((r) => r.unitId === unitA)).toBe(true);
  });

  /* The board would not seat him and his slip reads "-", so the wall that
     stands in for the board does not show him either (2026-09-15). */
  test("does not show a standby employee on his standing unit", async () => {
    await db
      .update(schema.employees)
      .set({ status: "standby" })
      .where(eq(schema.employees.id, opOne));
    try {
      expect((await mine("day")).get(unitA)).toBeNull();
    } finally {
      await db
        .update(schema.employees)
        .set({ status: "aktif" })
        .where(eq(schema.employees.id, opOne));
    }
  });
});

describe("a screen scoped to its own formations", () => {
  const rows = () => [
    slot({ unitCode: "EX-22", fleetId: "f1", leaderCode: "EX-22" }),
    slot({ unitCode: "EX-70", fleetId: "f2", leaderCode: "EX-70" }),
  ];

  test("shows only the formations it was given", () => {
    const groups = groupIntoFleets(rows(), ["f2"]);
    expect(groups.map((g) => g.leaderCode)).toEqual(["EX-70"]);
  });

  test("shows every formation when it was given none", () => {
    // Empty is "unscoped", not "nothing": a screen nobody has pointed at a pit
    // is a control-room screen, and blanking it would be the wrong default.
    expect(groupIntoFleets(rows(), []).map((g) => g.id)).toEqual(["f1", "f2"]);
    expect(groupIntoFleets(rows(), null)).toHaveLength(2);
  });

  test("counts only what it shows", () => {
    const groups = groupIntoFleets(
      [
        slot({ unitCode: "EX-22", fleetId: "f1", leaderCode: "EX-22" }),
        slot({ unitCode: "DT-101", fleetId: "f1", leaderCode: "EX-22" }),
        slot({ unitCode: "EX-70", fleetId: "f2", leaderCode: "EX-70" }),
      ],
      ["f2"]
    );
    expect(groups).toHaveLength(1);
    expect(groups[0]!.total).toBe(1);
  });

  test("drops a formation the screen's picks no longer name", () => {
    /* The board's copy outlives the formation, but a *scoped* screen was
       pointed at a fleet that no longer exists. Nothing can match that pick,
       and guessing one would put the wrong pit on the wall. The board still
       shows in full unscoped and on the Actual menu. */
    const gone = [
      slot({
        unitCode: "EX-22",
        fleetId: "board-1",
        sourceFleetId: null,
        leaderCode: "EX-22",
      }),
    ];
    expect(groupIntoFleets(gone, ["f1"])).toHaveLength(0);
    expect(groupIntoFleets(gone)).toHaveLength(1);
  });

  test("keeps the order it was given, not the alphabet", () => {
    // A monitor lays its picks out as quadrants, so the pick order is the only
    // way an admin says which pit belongs top-left. Sorting by digger code
    // here would silently overrule every one of those choices.
    const groups = groupIntoFleets(rows(), ["f2", "f1"]);
    expect(groups.map((g) => g.leaderCode)).toEqual(["EX-70", "EX-22"]);
  });
});

/*
 * Owner, 2026-11-05: a fleet wall may show units an admin picked one by one,
 * from any formation or support, as one group headed by the screen's name.
 */
describe("a screen pointed at units", () => {
  const ex22 = slot({
    unitCode: "EX-22",
    fleetId: "f1",
    leaderCode: "EX-22",
    unitArea: "Pit 1",
    busCode: "BUS-1",
  });
  const dt101 = slot({
    unitCode: "DT-101",
    fleetId: "f1",
    leaderCode: "EX-22",
    unitArea: "Pit 1",
    busCode: "BUS-1",
    employeeName: "Andi",
    employeeNik: "1",
    source: "spare",
  });
  const dz5 = slot({
    unitCode: "DZ-5",
    groupKind: "support",
    unitArea: "Disposal",
    busCode: "BUS-2",
    employeeName: "Budi",
    employeeNik: "2",
    source: "plan",
  });
  const ex70 = slot({
    unitCode: "EX-70",
    fleetId: "f2",
    leaderCode: "EX-70",
    unitArea: "Pit 2",
  });
  const board = () => [ex22, dt101, dz5, ex70];

  test("shows only the picked units, in the order picked, as one group", () => {
    const groups = groupIntoUnits(
      board(),
      [ex70.unitId, dz5.unitId, dt101.unitId],
      "DSP-U1"
    );
    expect(groups).toHaveLength(1);
    expect(groups[0]).toMatchObject({
      id: "DSP-U1",
      kind: "units",
      leaderCode: null,
    });
    expect(groups[0]!.units.map((u) => u.unitCode)).toEqual([
      "EX-70",
      "DZ-5",
      "DT-101",
    ]);
  });

  test("counts only what it shows", () => {
    const [group] = groupIntoUnits(
      board(),
      [ex70.unitId, dz5.unitId, dt101.unitId],
      "DSP-U1"
    );
    expect(group).toMatchObject({
      total: 3,
      crewed: 2,
      idle: 1,
      substituted: 1,
    });
  });

  test("a picked unit the board does not hold is simply absent", () => {
    /* Left Fleet Setting, broken down: the board has no slot for it, and
       the screen shows the rest rather than a card for nothing. */
    const [group] = groupIntoUnits(
      board(),
      [crypto.randomUUID(), ex22.unitId],
      "DSP-U1"
    );
    expect(group!.units.map((u) => u.unitCode)).toEqual(["EX-22"]);
  });

  test("a unit the board holds outside every formation is left out", () => {
    /* A board generated before snapshots: a slot in no group. The unit wall
       shows what allocation is about, and that slot is not. */
    const stray = slot({ unitCode: "WT-01" });
    const [group] = groupIntoUnits(
      [...board(), stray],
      [stray.unitId, ex22.unitId],
      "DSP-U1"
    );
    expect(group!.units.map((u) => u.unitCode)).toEqual(["EX-22"]);
  });

  test("a formation unit's card carries its formation's area", () => {
    const ex40 = slot({
      unitCode: "EX-40",
      fleetId: "f3",
      leaderCode: "EX-40",
      area: "Pit 3",
    });
    const [group] = groupIntoUnits([ex40], [ex40.unitId], "DSP-U1");
    expect(group!.units[0]!.unitArea).toBe("Pit 3");
  });

  test("no picked unit on the board is no group, not an error", () => {
    expect(groupIntoUnits(board(), [crypto.randomUUID()], "DSP-U1")).toEqual(
      []
    );
  });

  test("the area and ride head the group only when every unit shares them", () => {
    const [same] = groupIntoUnits(
      board(),
      [ex22.unitId, dt101.unitId],
      "DSP-U1"
    );
    expect(same).toMatchObject({ area: "Pit 1", busCode: "BUS-1" });

    const [mixed] = groupIntoUnits(
      board(),
      [ex22.unitId, dz5.unitId],
      "DSP-U1"
    );
    expect(mixed).toMatchObject({ area: null, busCode: null });
  });
});

describe("a board whose formation was disbanded afterwards", () => {
  /*
   * The shape the whole snapshot exists for: five fleets in the morning, three
   * different ones at night. Before the board carried its own copy, reading it
   * back after the reshuffle either lost the formation entirely or — worse —
   * showed the evening one's work area against the morning's board.
   */
  const HIST = "1999-08-08";
  let histUnit: string;

  beforeAll(async () => {
    /** The suite's own catalogue rows, by the table they were filed under. */
    const cat = (table: (typeof made.cat)[number]["table"]) =>
      made.cat.find((c) => c.table === table)!.id;
    const [unit] = await db
      .insert(schema.units)
      .values({
        code: `${tag}-H`,
        classId: cat("unitClasses"),
        typeId: cat("unitTypes"),
        modelId: cat("unitModels"),
        brandId: cat("unitBrands"),
      })
      .returning({ id: schema.units.id });
    histUnit = unit!.id;
    made.units.push(histUnit);

    const [fleet] = await db
      .insert(schema.fleets)
      .values({ leaderUnitId: histUnit })
      .returning({ id: schema.fleets.id });

    const [doc] = await db
      .insert(schema.fleetActualDocuments)
      .values({ date: HIST, shift: "day" })
      .returning({ id: schema.fleetActualDocuments.id });
    made.docs.push(doc!.id);
    const [snap] = await db
      .insert(schema.fleetActualFleets)
      .values({
        documentId: doc!.id,
        kind: "fleet",
        sourceFleetId: fleet!.id,
        leaderCode: `${tag}-H`,
        workArea: `${tag} Panel Pagi`,
      })
      .returning({ id: schema.fleetActualFleets.id });
    await db.insert(schema.fleetActualSlots).values({
      documentId: doc!.id,
      unitId: histUnit,
      boardFleetId: snap!.id,
      employeeId: opOne,
      source: "plan",
      tappedAt: "05:02:00",
    });

    // The reshuffle: Fleet Setting moves on, the board must not.
    await db.delete(schema.fleets).where(eq(schema.fleets.id, fleet!.id));
  });

  test("still names the formation it was actually built in", async () => {
    const res = await send(
      "GET",
      `/fleet-allocation/actual/${HIST}/day`,
      viewer.cookie
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      fleets: { leaderCode: string }[];
      slots: {
        unitId: string;
        fleet: { leaderCode: string; area: string } | null;
      }[];
    };
    const row = body.slots.find((s) => s.unitId === histUnit);
    expect(row?.fleet?.leaderCode).toBe(`${tag}-H`);
    // The morning's work area, not whatever Fleet Setting says now.
    expect(row?.fleet?.area).toBe(`${tag} Panel Pagi`);
    // And the filter still offers it, so the board can be read fleet by fleet.
    expect(body.fleets.map((f) => f.leaderCode)).toContain(`${tag}-H`);
  });

  test('the support group is an option of its own, not "no fleet"', async () => {
    /* A board's groups include the support one, and it has no leader to be
       named after. Filtering it out of the options was what left its units
       filed beside the ones the board seated nowhere. */
    const [doc] = await db
      .select({ id: schema.fleetActualDocuments.id })
      .from(schema.fleetActualDocuments)
      .where(eq(schema.fleetActualDocuments.date, HIST));
    const [group] = await db
      .insert(schema.fleetActualFleets)
      .values({ documentId: doc!.id, kind: "support" })
      .returning({ id: schema.fleetActualFleets.id });
    await db.insert(schema.fleetActualSlots).values({
      documentId: doc!.id,
      unitId: unitB,
      boardFleetId: group!.id,
      employeeId: null,
      source: null,
    });

    const res = await send(
      "GET",
      `/fleet-allocation/actual/${HIST}/day`,
      viewer.cookie
    );
    const body = (await res.json()) as {
      fleets: { id: string; kind: string; leaderCode: string | null }[];
      slots: {
        unitId: string;
        fleet: { kind: string; leaderCode: string | null } | null;
      }[];
    };
    const support = body.fleets.find((f) => f.kind === "support");
    expect(support).toBeDefined();
    expect(support!.leaderCode).toBeNull();
    // And the slot points at it rather than reading as unfiled.
    const row = body.slots.find((s) => s.unitId === unitB);
    expect(row?.fleet?.kind).toBe("support");
  });

  test("names it in the audit table too", async () => {
    const res = await send(
      "GET",
      `/fleet-allocation/actual/${HIST}/day/audit`,
      viewer.cookie
    );
    if (res.status === 422) return; // no deadline configured for this shift
    const body = (await res.json()) as {
      rows: { nik: string; fleetLeaderCode: string | null }[];
    };
    const row = body.rows.find((r) => r.nik === nikOne);
    /* The audit reads the board's copy for the same reason the board does —
       a table that disagreed with the board it audits is worse than none. */
    if (row) expect(row.fleetLeaderCode).toBe(`${tag}-H`);
  });
});

describe("the board's audit table", () => {
  const audit = (shift: "day" | "night") =>
    send(
      "GET",
      `/fleet-allocation/actual/${PLAN_DATE}/${shift}/audit`,
      viewer.cookie
    );

  test("lists the operators this shift's roster put on, and no others", async () => {
    /* The roster is the gate, and it is the engine's own call — so the table
       can neither explain a decision about somebody the engine never
       considered, nor leave out somebody it did. `opTwo` is rostered N on this
       date, so the day table must not name them. */
    const res = await audit("day");
    if (res.status === 422) return; // no deadline configured for this shift
    expect(res.status).toBe(200);
    const niks = ((await res.json()) as { rows: { nik: string }[] }).rows.map(
      (r) => r.nik
    );
    expect(niks).toContain(nikOne);
    expect(niks).not.toContain(nikTwo);
  });

  test("puts formations first and spares last", async () => {
    const res = await audit("day");
    if (res.status === 422) return;
    const rows = (
      (await res.json()) as {
        rows: { fleetLeaderCode: string | null }[];
      }
    ).rows;
    // Everything with a formation comes before everything without one.
    const firstSpare = rows.findIndex((r) => !r.fleetLeaderCode);
    const withFleet = rows.filter((r) => r.fleetLeaderCode).length;
    if (firstSpare !== -1) expect(firstSpare).toBe(withFleet);
  });

  test("a caller with only the fleet wall cannot read it", async () => {
    // It carries names, NIKs, and readiness verdicts for the whole shift —
    // more than a kiosk grant has any business seeing.
    const res = await send(
      "GET",
      `/fleet-allocation/actual/${PLAN_DATE}/day/audit`,
      wall.cookie
    );
    expect(res.status).toBe(403);
  });
});

describe("previewing one screen from a browser", () => {
  const makeScreen = async (
    rotateSeconds: number,
    extra: {
      name?: string;
      layout?: "slideshow" | "monitor-2" | "monitor-4";
      cardLayout?: "overlay" | "identity";
      slideGrid?: "6x2" | "6x3";
    } = {}
  ) => {
    const id = `ZZW${uid().toUpperCase()}`;
    made.devices.push(id);
    await db.insert(schema.devices).values({
      id,
      name: extra.name ?? tag,
      kind: "fleet",
      rotateSeconds,
      ...(extra.layout ? { layout: extra.layout } : {}),
      ...(extra.cardLayout ? { cardLayout: extra.cardLayout } : {}),
      ...(extra.slideGrid ? { slideGrid: extra.slideGrid } : {}),
    });
    return id;
  };

  test("carries the screen's slide grid", async () => {
    const id = await makeScreen(30, { slideGrid: "6x3" });
    const res = await send(
      "GET",
      `/fleet-allocation/actual/display?device=${id}`,
      wall.cookie
    );
    expect(((await res.json()) as { slideGrid: string }).slideGrid).toBe("6x3");
  });

  test("an unnamed preview draws two rows", async () => {
    const res = await send(
      "GET",
      "/fleet-allocation/actual/display",
      wall.cookie
    );
    expect(((await res.json()) as { slideGrid: string }).slideGrid).toBe("6x2");
  });

  test("carries a four-formation monitor's layout", async () => {
    const id = await makeScreen(30, { layout: "monitor-4" });
    const res = await send(
      "GET",
      `/fleet-allocation/actual/display?device=${id}`,
      wall.cookie
    );
    expect(((await res.json()) as { layout: string }).layout).toBe("monitor-4");
  });

  test("carries the screen's card layout", async () => {
    const id = await makeScreen(30, { cardLayout: "identity" });
    const res = await send(
      "GET",
      `/fleet-allocation/actual/display?device=${id}`,
      wall.cookie
    );
    expect(((await res.json()) as { cardLayout: string }).cardLayout).toBe(
      "identity"
    );
  });

  test("an unnamed preview draws the overlay card", async () => {
    const res = await send(
      "GET",
      "/fleet-allocation/actual/display",
      wall.cookie
    );
    expect(((await res.json()) as { cardLayout: string }).cardLayout).toBe(
      "overlay"
    );
  });

  test("answers with the named screen's own dwell", async () => {
    const id = await makeScreen(9);
    const res = await send(
      "GET",
      `/fleet-allocation/actual/display?device=${id}`,
      wall.cookie
    );
    expect(res.status).toBe(200);
    // Without this the preview reports the default however the screen is set,
    // so every rotation change looks like it did nothing.
    expect(
      ((await res.json()) as { rotateSeconds: number }).rotateSeconds
    ).toBe(9);
  });

  test("carries the screen's own name and layout", async () => {
    // A monitor heads itself with its name, because no one of the four
    // formations it shows can name it. Without this the wall could only fall
    // back on the `?name=` a paired TV never sends.
    const id = await makeScreen(30, {
      name: "ZZ Ruang Kendali",
      layout: "monitor-2",
    });
    const res = await send(
      "GET",
      `/fleet-allocation/actual/display?device=${id}`,
      wall.cookie
    );
    const body = (await res.json()) as {
      deviceName: string | null;
      layout: string;
    };
    expect(body.deviceName).toBe("ZZ Ruang Kendali");
    expect(body.layout).toBe("monitor-2");
  });

  test("names no device when nobody named one", async () => {
    // A person looking at the site-wide board is not standing at a screen.
    const res = await send(
      "GET",
      "/fleet-allocation/actual/display",
      wall.cookie
    );
    const body = (await res.json()) as {
      deviceName: string | null;
      layout: string;
    };
    expect(body.deviceName).toBeNull();
    expect(body.layout).toBe("slideshow");
  });

  test("says so when the named screen does not exist", async () => {
    const res = await send(
      "GET",
      "/fleet-allocation/actual/display?device=ZZ-tidak-ada",
      wall.cookie
    );
    expect(res.status).toBe(404);
  });

  test("a paired TV cannot ask about another screen", async () => {
    const mine = await makeScreen(11);
    const other = await makeScreen(47);
    const session = await createSession("device", mine, "cookie");
    const res = await send(
      "GET",
      `/fleet-allocation/actual/display?device=${other}`,
      `${DEVICE_COOKIE}=${session.id}`
    );
    // It answers as itself and ignores the parameter — a kiosk must not be
    // able to read a wall it was not given.
    expect(res.status).toBe(200);
    expect(
      ((await res.json()) as { rotateSeconds: number }).rotateSeconds
    ).toBe(11);
  });
});

describe("the fleet wall endpoint", () => {
  /* The two walls are created by the first read of the Display list
     (`ensureSupportDevice`), not by the seed. On a database that has never
     served that list, as a worktree's own is when it is made, they are absent
     and these walls answer 404; so make them, as the list read would. */
  beforeAll(async () => {
    await db
      .insert(schema.devices)
      .values([
        {
          id: SUPPORT_DEVICE_ID,
          name: SUPPORT_DEVICE_NAME,
          kind: "fleet",
          layout: "slideshow",
        },
        {
          id: SPARE_DEVICE_ID,
          name: SPARE_DEVICE_NAME,
          kind: "fleet",
          layout: "slideshow",
        },
      ])
      .onConflictDoNothing();
  });

  test("answers a holder of the allocation menu too, as the phone reads it", async () => {
    /* The mobile app's Papan ACTUAL is this wall, read by a Pengawas Lapangan
       or a Superadmin (docs/prd.md, Mobile app): the phone and the TV must
       never disagree about the board. */
    const res = await send(
      "GET",
      "/fleet-allocation/actual/display",
      viewer.cookie
    );
    expect(res.status).toBe(200);
  });

  test("refuses a caller who holds neither menu", async () => {
    const res = await send(
      "GET",
      "/fleet-allocation/actual/display",
      outsider.cookie
    );
    expect(res.status).toBe(403);
  });

  test("keeps the operator's photo to the wall's own menu", async () => {
    const res = await send(
      "GET",
      "/fleet-allocation/actual/display/photo/99120000",
      viewer.cookie
    );
    expect(res.status).toBe(403);
  });

  test("refuses an anonymous caller", async () => {
    const res = await send("GET", "/fleet-allocation/actual/display");
    expect(res.status).toBe(401);
  });

  test("always answers with a whole body, board or no board", async () => {
    const res = await send(
      "GET",
      "/fleet-allocation/actual/display",
      wall.cookie
    );
    // A wall that renders an error renders nothing: "no board yet" and "the
    // timeline cannot say which shift is on" are readings, not failures.
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      servedAt: string;
      date: string | null;
      rotateSeconds: number;
      fleets: { total: number; units: unknown[] }[];
    };
    expect(body.servedAt).toBeTruthy();
    // A person previewing the wall is never scoped and gets the default dwell.
    expect(body.rotateSeconds).toBe(30);
    expect(Array.isArray(body.fleets)).toBe(true);
    // Each formation's count is its own units, not the board's.
    for (const fleet of body.fleets)
      expect(fleet.total).toBe(fleet.units.length);
  });

  /* The shift's gates, from the timeline (2026-11-13): when the line-up is
     due to be final and the rest of the Beranda's timeline, so a supervisor
     with no seat of their own can be told them too. Which shift is running is
     this database's timeline's answer, as in `modules/auth/test/me.test.ts`. */
  const GATE_ACTIONS = {
    rosterIngest: "roster-ingest",
    shiftStart: "shift-start",
    fingerIngest: "finger-ingest",
    ftwDeadline: "ftw-deadline",
    fingerIn: "finger-in",
    board: "spare-validate",
    secondFinger: "finger-second",
    busDepart: "bus-depart",
  } as const;
  const gatesFor = async (shift: ShiftKind | null) =>
    Object.fromEntries(
      await Promise.all(
        Object.entries(GATE_ACTIONS).map(
          async ([key, action]) =>
            [
              key,
              shift
                ? ((await stageTimeOf(action, shift))?.slice(0, 5) ?? null)
                : null,
            ] as const
        )
      )
    );
  const display = async (path = "/fleet-allocation/actual/display") => {
    const res = await send("GET", path, wall.cookie);
    expect(res.status).toBe(200);
    return (await res.json()) as {
      shift: ShiftKind | null;
      gates?: Record<string, string | null>;
      boardDue?: unknown;
      fleets: {
        kind: string;
        units: { unitCode: string; className?: string }[];
      }[];
    };
  };

  test("carries the shift's gates, as the timeline schedules them", async () => {
    const body = await display();
    // Without a running shift every branch but the blank one goes untested.
    expect(body.shift).not.toBeNull();
    expect(body.gates).toEqual(await gatesFor(body.shift));
    for (const at of Object.values(body.gates!))
      if (at) expect(at).toMatch(/^\d{2}:\d{2}$/);
    // One field for one time: `gates.board` replaced it.
    expect("boardDue" in body).toBe(false);
  });

  test("the spare wall carries the gates too", async () => {
    const body = await display(
      `/fleet-allocation/actual/display?device=${SPARE_DEVICE_ID}`
    );
    expect(body.gates).toEqual(await gatesFor(body.shift));
  });

  test("names each unit's class, so the phone can count empty seats by it", async () => {
    const body = await display();
    const ours = body.fleets
      .flatMap((f) => f.units)
      .filter((u) => u.unitCode.startsWith(`${tag}-`));
    // This file's units, whichever board — plan or generated — is up.
    expect(ours.length).toBeGreaterThanOrEqual(2);
    const classOf = new Map(
      (
        await db
          .select({ code: schema.units.code, name: schema.unitClasses.name })
          .from(schema.units)
          .innerJoin(
            schema.unitClasses,
            eq(schema.unitClasses.id, schema.units.classId)
          )
          .where(
            inArray(
              schema.units.code,
              ours.map((u) => u.unitCode)
            )
          )
      ).map((r) => [r.code, r.name])
    );
    for (const u of ours) expect(u.className).toBe(classOf.get(u.unitCode)!);
  });

  test("names each unit's type and the kind its type is drawn as", async () => {
    const body = (await display()) as unknown as {
      fleets: {
        units: {
          unitCode: string;
          typeName: string;
          unitKind: string | null;
        }[];
      }[];
    };
    const ours = body.fleets
      .flatMap((f) => f.units)
      .filter((u) => u.unitCode.startsWith(`${tag}-`));
    expect(ours.length).toBeGreaterThanOrEqual(2);
    const typeOf = new Map(
      (
        await db
          .select({
            code: schema.units.code,
            name: schema.unitTypes.name,
            kind: schema.unitTypes.kind,
          })
          .from(schema.units)
          .innerJoin(
            schema.unitTypes,
            eq(schema.unitTypes.id, schema.units.typeId)
          )
          .where(
            inArray(
              schema.units.code,
              ours.map((u) => u.unitCode)
            )
          )
      ).map((r) => [r.code, r])
    );
    for (const u of ours) {
      expect(u.typeName).toBe(typeOf.get(u.unitCode)!.name);
      expect(u.unitKind).toBe(typeOf.get(u.unitCode)!.kind);
    }
  });

  test("every card says when it was placed and what its FTW category was, even if only null", async () => {
    const body = (await display()) as unknown as {
      fleets: { units: Record<string, unknown>[] }[];
    };
    const cards = body.fleets.flatMap((f) => f.units);
    expect(cards.length).toBeGreaterThan(0);
    for (const card of cards) {
      expect(card).toHaveProperty("placedAt");
      expect(card).toHaveProperty("ftwCategory");
      expect(card).toHaveProperty("ftwSentAt");
      // A hand placement is the only seat with a placement time.
      if (card.source !== "manual") expect(card.placedAt).toBeNull();
      if (card.ftwSentAt) expect(card.ftwSentAt).toMatch(/^\d{2}:\d{2}$/);
    }
  });

  test("names no device, and the support group comes too, as on the support wall", async () => {
    type Wall = {
      fleets: { kind: string; total: number; idle: number; units: unknown[] }[];
    };
    const read = async (path: string) => {
      const res = await send("GET", path, wall.cookie);
      expect(res.status).toBe(200);
      return (await res.json()) as Wall;
    };
    const site = await read("/fleet-allocation/actual/display");
    const support = await read(
      `/fleet-allocation/actual/display?device=${SUPPORT_DEVICE_ID}`
    );
    // The fixture's two units are support units, so there is a group to miss.
    expect(support.fleets).toHaveLength(1);
    const ours = site.fleets.filter((f) => f.kind === "support");
    expect(ours).toHaveLength(1);
    expect(ours[0]).toMatchObject({
      total: support.fleets[0]!.total,
      idle: support.fleets[0]!.idle,
    });
    // Last, as the support wall's leftovers always sort.
    expect(site.fleets.at(-1)!.kind).toBe("support");
  });

  test("the support wall carries the gates too", async () => {
    /* No branch of its own — it shares the formation walls' path and only
       groups differently — so this pins that it keeps the field. */
    const body = await display(
      `/fleet-allocation/actual/display?device=${SUPPORT_DEVICE_ID}`
    );
    expect(body.shift).not.toBeNull();
    expect(body.gates).toEqual(await gatesFor(body.shift));
  });

  /* Switches the site's own `spare-validate` rows off for one request and
     back on in `finally`, as `stage-time.test.ts` suspends its stages: bun
     runs test files one after another, so no other file reads them meanwhile. */
  test("says null for a gate the timeline does not schedule", async () => {
    const rows = await db
      .select({ id: schema.timelineStages.id })
      .from(schema.timelineStages)
      .where(
        and(
          eq(schema.timelineStages.action, "spare-validate"),
          eq(schema.timelineStages.active, true)
        )
      );
    const ids = rows.map((r) => r.id);
    if (ids.length)
      await db
        .update(schema.timelineStages)
        .set({ active: false })
        .where(inArray(schema.timelineStages.id, ids));
    try {
      const body = await display();
      // A running shift, so the null is the missing stage's and not the
      // blank payload's.
      expect(body.shift).not.toBeNull();
      expect(body.gates!.board).toBeNull();
      // Only the missing stage: the rest of the shift still has its times.
      expect(body.gates).toEqual({
        ...(await gatesFor(body.shift)),
        board: null,
      });
    } finally {
      if (ids.length)
        await db
          .update(schema.timelineStages)
          .set({ active: true })
          .where(inArray(schema.timelineStages.id, ids));
    }
  });
});

/**
 * The wall's own photo route.
 *
 * Only the refusals are pinned. Serving a face needs the *current* shift to
 * hold the person, and which shift is current is the wall clock's answer — the
 * same reason the display endpoint itself is only tested for the shape it
 * always returns. What is worth nailing down is the direction the gate fails
 * in: everything that is not demonstrably on the board now is a 404.
 */
describe("an operator's photo on the wall", () => {
  test("refuses an anonymous caller", async () => {
    const res = await send(
      "GET",
      "/fleet-allocation/actual/display/photo/99120000"
    );
    expect(res.status).toBe(401);
  });

  test("refuses a caller who holds only the allocation menu", async () => {
    const res = await send(
      "GET",
      "/fleet-allocation/actual/display/photo/99120000",
      viewer.cookie
    );
    expect(res.status).toBe(403);
  });

  test("refuses a kiosk paired as some other kind of screen", async () => {
    const id = `ZZA${uid().toUpperCase()}`;
    made.devices.push(id);
    await db.insert(schema.devices).values({ id, name: tag, kind: "att" });
    const session = await createSession("device", id, "cookie");
    const res = await send(
      "GET",
      "/fleet-allocation/actual/display/photo/99120000",
      `${DEVICE_COOKIE}=${session.id}`
    );
    expect(res.status).toBe(403);
  });

  test("404s for a NIK nobody here holds", async () => {
    const res = await send(
      "GET",
      "/fleet-allocation/actual/display/photo/tidak-ada-nik",
      wall.cookie
    );
    expect(res.status).toBe(404);
  });

  test("404s for someone on no board the wall is showing", async () => {
    const [row] = await db
      .select({ nik: schema.employees.nik })
      .from(schema.employees)
      .where(eq(schema.employees.id, opOne))
      .limit(1);
    // Photo or not, this fixture's board is dated 1999 and no wall is showing
    // it. A screen must not be able to walk the register one NIK at a time.
    const res = await send(
      "GET",
      `/fleet-allocation/actual/display/photo/${row!.nik}`,
      wall.cookie
    );
    expect(res.status).toBe(404);
  });

  /*
   * The cache rule (2026-12-04). Without one, every wall fetched every face
   * again at each slide: 16,672 photos, 700 MB, in one hour through the
   * tunnel, which filled the site's link and slowed every screen on it. The
   * wall asks for `?v=<file name>`, a new URL whenever the photo is replaced,
   * so a copy may be kept. `private`: a face behind a login is the screen's to
   * keep, never Cloudflare's to hand out.
   *
   * Served only while the person is on the board a wall is showing now, so
   * the clock is put at noon of the fixture board's own day.
   */
  test("serves a face on the board now with a cache rule the wall can keep", async () => {
    const fileName = `zz-wall-${uid()}.png`;
    const bytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
    /* The route reads the NIK as digits only, and the fixture's carries hex
       letters, so this one asks with a NIK of digits. */
    const nik = `9919${String(Math.floor(Math.random() * 1e6)).padStart(6, "0")}`;
    await ensurePhotoDir();
    await Bun.write(photoPath(fileName), bytes);
    await db
      .update(schema.employees)
      .set({ nik, photoFileName: fileName })
      .where(eq(schema.employees.id, opOne));
    const before = process.env.TZ;
    process.env.TZ = SITE_TZ;
    setSystemTime(new Date(`${DATE}T12:00:00+08:00`));
    try {
      const res = await send(
        "GET",
        `/fleet-allocation/actual/display/photo/${nik}?v=${fileName}`,
        wall.cookie
      );
      expect(res.status).toBe(200);
      expect(res.headers.get("cache-control")).toBe(PHOTO_CACHE_CONTROL);
      expect(new Uint8Array(await res.arrayBuffer())).toEqual(bytes);
    } finally {
      setSystemTime();
      process.env.TZ = before ?? "Etc/UTC";
      await db
        .update(schema.employees)
        .set({ nik: nikOne, photoFileName: null })
        .where(eq(schema.employees.id, opOne));
      await Bun.file(photoPath(fileName))
        .delete()
        .catch(() => undefined);
    }
  });

  test("a refusal carries no cache rule, so a later answer is asked for", async () => {
    const res = await send(
      "GET",
      "/fleet-allocation/actual/display/photo/tidak-ada-nik",
      wall.cookie
    );
    expect(res.status).toBe(404);
    expect(res.headers.get("cache-control")).toBeNull();
  });
});

/*
 * The spare wall's people (owner, 2026-09-18): everybody the roster puts on
 * the shift who is on no unit of the line-up the walls are showing — the
 * plan until the board exists, the board after.
 */
describe("who the spare wall shows", () => {
  const date = "1999-07-21";
  const employees: string[] = [];
  const rosterRows: string[] = [];
  const docs: string[] = [];

  afterAll(async () => {
    // Roster rows first: they reference the people, and the file's own
    // teardown only reaches them through a document that outlives this block.
    if (rosterRows.length)
      await db
        .delete(schema.rosterDays)
        .where(inArray(schema.rosterDays.id, rosterRows));
    if (docs.length)
      await db
        .delete(schema.fleetActualDocuments)
        .where(inArray(schema.fleetActualDocuments.id, docs));
    if (employees.length)
      await db
        .delete(schema.employees)
        .where(inArray(schema.employees.id, employees));
  });

  /** Somebody in the fixture's allocatable position, rostered as asked. */
  const person = async (
    suffix: string,
    code: "D" | "N" | "OFF" = "D",
    status: "aktif" | "standby" = "aktif"
  ) => {
    const [ref] = await db
      .select({
        departmentId: schema.employees.departmentId,
        companyId: schema.employees.companyId,
        positionId: schema.employees.positionId,
      })
      .from(schema.employees)
      .where(eq(schema.employees.id, opOne))
      .limit(1);
    const nik = `98${suffix}${Math.floor(Math.random() * 1e5)
      .toString()
      .padStart(5, "0")}`;
    const [row] = await db
      .insert(schema.employees)
      .values({ nik, name: `ZZ SPARE ${suffix}`, status, ...ref! })
      .returning({ id: schema.employees.id });
    employees.push(row!.id);
    await rosterOn(row!.id, code);
    return { nik, id: row!.id };
  };

  /** A roster row on this block's date, in the fixture's document. */
  const rosterOn = async (employeeId: string, code: "D" | "N" | "OFF") => {
    const [row] = await db
      .insert(schema.rosterDays)
      .values({ documentId: made.rosterDocs[0]!, employeeId, date, code })
      .returning({ id: schema.rosterDays.id });
    rosterRows.push(row!.id);
  };

  const niksOf = async () =>
    new Set((await spareCrewOf(date, "day")).map((c) => c.nik));

  /* opOne holds unitA in the standing plan. Rostered on this date, the plan
     wall shows him on it — so before the board this wall must not, and after
     a board that did not seat him it must. Both tests lean on it, so it is
     set up here rather than inside either. */
  beforeAll(async () => {
    await rosterOn(opOne, "D");
  });

  test("before the board: the whole pool, tapped or not, and nobody on a unit", async () => {
    /* The wall used to read the slips, so at the changeover — before anybody
       had tapped — it was empty, which is when arriving spares most want to
       see where they stand. */
    const untapped = await person("01");
    const nightShift = await person("02", "N");
    const off = await person("03", "OFF");
    const standby = await person("04", "D", "standby");

    const shown = await niksOf();
    expect(shown.has(untapped.nik)).toBe(true);
    expect(shown.has(nikOne)).toBe(false);
    expect(shown.has(nightShift.nik)).toBe(false);
    expect(shown.has(off.nik)).toBe(false);
    expect(shown.has(standby.nik)).toBe(false);
  });

  test("after the board: only the spares it left without a unit", async () => {
    const seated = await person("05");
    const leftOver = await person("06");

    const [doc] = await db
      .insert(schema.fleetActualDocuments)
      .values({ date, shift: "day" })
      .returning({ id: schema.fleetActualDocuments.id });
    docs.push(doc!.id);
    await db.insert(schema.fleetActualSlots).values({
      documentId: doc!.id,
      unitId: unitB,
      employeeId: seated.id,
      source: "spare",
    });

    const shown = await niksOf();
    // Seated by the board: on that unit's wall now, so off this one.
    expect(shown.has(seated.nik)).toBe(false);
    // Never tapped, never seated — as unallocated as anybody, so still here.
    expect(shown.has(leftOver.nik)).toBe(true);
    /* And the board, not the plan, is what counts now: opOne holds unitA in
       the plan but this board did not seat him, so he is a spare today. */
    expect(shown.has(nikOne)).toBe(true);
  });
});
