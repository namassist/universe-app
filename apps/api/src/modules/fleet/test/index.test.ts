/**
 * Fleet composition rules, driven through the real routes.
 *
 * The exclusivity promises the screen makes — a digger leads once, a hauler
 * hauls for one fleet, a leader never hauls — live in the database and in
 * `refuseComposition`; these tests pin both the refusals and their shapes.
 * Needs the dev Postgres and Redis:
 *   bun --env-file=.env test src/modules/fleet/test/index.test.ts
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Elysia } from "elysia";
import { eq, inArray, sql } from "drizzle-orm";

import { createSession, SESSION_COOKIE } from "../../auth/service";
import { db, schema } from "../../../db/index";
import { app as wholeApi } from "../../../app";
import { redis } from "../../../libs/redis";
import { fleetsRoutes } from "../index";
import { unitStatusRoutes } from "../unit-status";

/* Status Unit is mounted beside it for one route: a unit's history, read the
   way the drawer reads it. */
const app = new Elysia().use(fleetsRoutes).use(unitStatusRoutes);

const uid = () => crypto.randomUUID().slice(0, 8);
const tag = `ZZ Uji Fleet ${uid()}`;

const made = {
  users: [] as string[],
  roles: [] as string[],
  fleets: [] as string[],
  units: [] as string[],
  catalogues: [] as {
    table: "classes" | "types" | "models" | "brands";
    id: string;
  }[],
};

let admin: { cookie: string };
let viewer: { cookie: string };

const pit = `${tag} PIT`;
let busTypeId = "";
let busTypeCreated = false;

let digger1 = { id: "", code: "" };
let digger2 = { id: "", code: "" };
let hauler1 = { id: "", code: "" };
let hauler2 = { id: "", code: "" };
let hauler3 = { id: "", code: "" };
let busUnit = { id: "", code: "" };
/** A second vehicle, for the case where one formation rides two. */
let busUnit2 = { id: "", code: "" };
/** A formation of its own, so disbanding it disturbs no other test. */
let spare1 = { id: "", code: "" };
let spare2 = { id: "", code: "" };
/** Kept for tests that need more units than the shared fixtures provide. */
let unitTypeId = "";
let unitRefs = { classId: "", modelId: "", brandId: "" };

/* ------------------------------------------------------------- fixtures */

async function makeUser(
  mode: "view" | "manage",
  menuSlug:
    "fleet-setting" | "display-fleet" | "database-unit" = "fleet-setting"
) {
  const [role] = await db
    .insert(schema.roles)
    .values({ slug: `zz-fleet-${uid()}`, name: tag, scope: "all" })
    .returning({ id: schema.roles.id });
  made.roles.push(role!.id);
  await db.insert(schema.rolePermissions).values([
    { roleId: role!.id, menuSlug, mode },
    { roleId: role!.id, menuSlug: "unit-status", mode: "view" },
  ]);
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

async function makeUnit(
  code: string,
  typeId: string,
  refs: {
    classId: string;
    modelId: string;
    brandId: string;
  }
) {
  const [row] = await db
    .insert(schema.units)
    .values({ code, typeId, ...refs })
    .returning({ id: schema.units.id, code: schema.units.code });
  made.units.push(row!.id);
  return { id: row!.id, code: row!.code };
}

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

type FleetBody = {
  id: string;
  leaderCode: string;
  workArea: string;
  units: {
    id: string;
    code: string;
    transportUnitId: string | null;
    transportCode: string | null;
  }[];
  active: boolean;
};

/** Create through the route, remember for teardown, hand back the body. */
async function createFleet(body: Record<string, unknown>) {
  const response = await send("POST", "/fleets", admin.cookie, body);
  expect(response.status).toBe(201);
  const fleet = (await response.json()) as FleetBody;
  made.fleets.push(fleet.id);
  return fleet;
}

beforeAll(async () => {
  // modules/muster/test/scheduler.test.ts disconnects the shared client in its teardown, and bun
  // runs every file in one process.
  if (redis.status === "end") await redis.connect();

  admin = await makeUser("manage");
  viewer = await makeUser("view");

  const [cls] = await db
    .insert(schema.unitClasses)
    .values({ name: `${tag} CLASS` })
    .returning({ id: schema.unitClasses.id });
  made.catalogues.push({ table: "classes", id: cls!.id });
  const [typ] = await db
    .insert(schema.unitTypes)
    .values({ name: `${tag} TYPE` })
    .returning({ id: schema.unitTypes.id });
  made.catalogues.push({ table: "types", id: typ!.id });
  const [mdl] = await db
    .insert(schema.unitModels)
    .values({ name: `${tag} MODEL` })
    .returning({ id: schema.unitModels.id });
  made.catalogues.push({ table: "models", id: mdl!.id });
  const [brd] = await db
    .insert(schema.unitBrands)
    .values({ name: `${tag} BRAND` })
    .returning({ id: schema.unitBrands.id });
  made.catalogues.push({ table: "brands", id: brd!.id });

  // The bus check compares the type's *name*, so the fixture needs the real
  // `BUS` row — reused when the seed already holds it, created (and later
  // removed) when it does not.
  const [existingBus] = await db
    .select({ id: schema.unitTypes.id })
    .from(schema.unitTypes)
    .where(sql`lower(${schema.unitTypes.name}) = 'bus'`)
    .limit(1);
  if (existingBus) {
    busTypeId = existingBus.id;
  } else {
    const [created] = await db
      .insert(schema.unitTypes)
      .values({ name: "BUS" })
      .returning({ id: schema.unitTypes.id });
    busTypeId = created!.id;
    busTypeCreated = true;
  }

  const refs = { classId: cls!.id, modelId: mdl!.id, brandId: brd!.id };
  unitTypeId = typ!.id;
  unitRefs = refs;
  spare1 = await makeUnit(`ZZEX9${uid()}`, typ!.id, refs);
  spare2 = await makeUnit(`ZZDT9${uid()}`, typ!.id, refs);
  digger1 = await makeUnit(`ZZEX1${uid()}`, typ!.id, refs);
  digger2 = await makeUnit(`ZZEX2${uid()}`, typ!.id, refs);
  hauler1 = await makeUnit(`ZZDT1${uid()}`, typ!.id, refs);
  hauler2 = await makeUnit(`ZZDT2${uid()}`, typ!.id, refs);
  hauler3 = await makeUnit(`ZZDT3${uid()}`, typ!.id, refs);
  busUnit = await makeUnit(`ZZBS1${uid()}`, busTypeId, refs);
  busUnit2 = await makeUnit(`ZZBS2${uid()}`, busTypeId, refs);
});

afterAll(async () => {
  if (made.fleets.length)
    await db
      .delete(schema.fleets)
      .where(inArray(schema.fleets.id, made.fleets));
  /* Seating a broken or standby unit leaves it a past, and the key is
     restrict: a unit with history is deactivated, never deleted. */
  if (made.units.length) {
    await db
      .delete(schema.unitStatusHistory)
      .where(inArray(schema.unitStatusHistory.unitId, made.units));
    await db.delete(schema.units).where(inArray(schema.units.id, made.units));
  }
  for (const { table, id } of made.catalogues) {
    const target = {
      classes: schema.unitClasses,
      types: schema.unitTypes,
      models: schema.unitModels,
      brands: schema.unitBrands,
    }[table];
    await db.delete(target).where(eq(target.id, id));
  }
  if (busTypeCreated)
    await db.delete(schema.unitTypes).where(eq(schema.unitTypes.id, busTypeId));
  if (made.users.length)
    await db.delete(schema.users).where(inArray(schema.users.id, made.users));
  if (made.roles.length)
    await db.delete(schema.roles).where(inArray(schema.roles.id, made.roles));
});

/* ------------------------------------------------------------ composition */

describe("a fleet is a leader, its haulers, and one work area", () => {
  test("view may list and not write", async () => {
    const list = await send("GET", "/fleets", viewer.cookie);
    expect(list.status).toBe(200);
    const create = await send("POST", "/fleets", viewer.cookie, {
      leaderUnitId: digger1.id,
      workArea: pit,
      unitIds: [hauler1.id],
    });
    expect(create.status).toBe(403);
  });

  test("a fleet is created whole — leader, members, area, transport", async () => {
    const fleet = await createFleet({
      leaderUnitId: digger1.id,
      workArea: pit,
      unitIds: [hauler1.id, hauler2.id],
      // Per unit since 2026-09-04. The dialog sends one value for the whole
      // formation; the shape it sends is still a map, unit by unit.
      transports: {
        [digger1.id]: busUnit.id,
        [hauler1.id]: busUnit.id,
        [hauler2.id]: busUnit.id,
      },
    });
    expect(fleet.leaderCode).toBe(digger1.code);
    expect(fleet.workArea).toBe(pit);
    expect(fleet.units.map((u) => u.code).sort()).toEqual(
      [hauler1.code, hauler2.code].sort()
    );
    expect(fleet.units.every((u) => u.transportCode === busUnit.code)).toBe(
      true
    );
    expect(fleet.active).toBe(true);

    /* The area is written to the leader and to every member — which is how
       "one formation cannot span two areas" is enforced now that the column
       lives on the unit. */
    const areas = await db
      .select({ workArea: schema.units.workArea })
      .from(schema.units)
      .where(inArray(schema.units.id, [digger1.id, hauler1.id, hauler2.id]));
    expect(areas.every((r) => r.workArea === pit)).toBe(true);
  });

  test("a digger leads at most one fleet", async () => {
    const response = await send("POST", "/fleets", admin.cookie, {
      leaderUnitId: digger1.id,
      workArea: pit,
      unitIds: [hauler3.id],
    });
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: "fleet_exists" });
  });

  test("a hauler hauls for one fleet, and the refusal names it", async () => {
    const response = await send("POST", "/fleets", admin.cookie, {
      leaderUnitId: digger2.id,
      workArea: pit,
      unitIds: [hauler1.id],
    });
    expect(response.status).toBe(422);
    const body = (await response.json()) as { message: string };
    expect(body.message).toContain(hauler1.code);
  });

  test("a digger cannot haul for itself", async () => {
    const response = await send("POST", "/fleets", admin.cookie, {
      leaderUnitId: digger2.id,
      workArea: pit,
      unitIds: [digger2.id],
    });
    expect(response.status).toBe(422);
  });

  test("a fleet leader cannot be another fleet's hauler", async () => {
    const response = await send("POST", "/fleets", admin.cookie, {
      leaderUnitId: digger2.id,
      workArea: pit,
      unitIds: [digger1.id],
    });
    expect(response.status).toBe(422);
    const body = (await response.json()) as { message: string };
    expect(body.message).toContain("memimpin");
  });

  test("transport must be a bus or a manhaul truck", async () => {
    const response = await send("POST", "/fleets", admin.cookie, {
      leaderUnitId: digger2.id,
      workArea: pit,
      unitIds: [hauler3.id],
      transports: { [hauler3.id]: hauler3.id },
    });
    expect(response.status).toBe(422);
    const body = (await response.json()) as { message: string };
    expect(body.message).toContain("BUS");
  });

  test("disbanding takes its units out of the location it gave them", async () => {
    const fleet = await createFleet({
      leaderUnitId: spare1.id,
      workArea: `${tag} BUBAR`,
      unitIds: [spare2.id],
      transports: { [spare1.id]: busUnit.id, [spare2.id]: busUnit.id },
    });

    const response = await send("DELETE", `/fleets/${fleet.id}`, admin.cookie);
    expect(response.status).toBe(200);

    /* The units survive and are offerable again — what they lose is the
       location and the ride the formation gave them. Left behind, those values
       had the Unit Status screen naming a pit the machine was pulled out of. */
    const rows = await db
      .select({
        workArea: schema.units.workArea,
        transportUnitId: schema.units.transportUnitId,
      })
      .from(schema.units)
      .where(inArray(schema.units.id, [spare1.id, spare2.id]));
    expect(rows).toHaveLength(2);
    for (const row of rows)
      expect(row).toMatchObject({ workArea: null, transportUnitId: null });
  });

  test("a blank location is refused — it is typed, so nothing else checks it", async () => {
    const response = await send("POST", "/fleets", admin.cookie, {
      leaderUnitId: digger2.id,
      workArea: "",
      unitIds: [hauler3.id],
    });
    expect(response.status).toBe(422);
  });

  test("a fleet takes twenty haulers", async () => {
    // Raised from thirteen (owner, 2026-12-06): the yard runs formations of
    // up to twenty, so the leader plus its haulers is twenty-one units.
    const leader = await makeUnit(`ZZEX7${uid()}`, unitTypeId, unitRefs);
    const haulers = await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        makeUnit(`ZZDT7${i}${uid()}`, unitTypeId, unitRefs)
      )
    );
    const fleet = await createFleet({
      leaderUnitId: leader.id,
      workArea: pit,
      unitIds: haulers.map((h) => h.id),
    });
    expect(fleet.units).toHaveLength(20);
  });

  test("the member list is bounded at twenty", async () => {
    const response = await send("POST", "/fleets", admin.cookie, {
      leaderUnitId: digger2.id,
      workArea: pit,
      unitIds: Array.from({ length: 21 }, () => crypto.randomUUID()),
    });
    expect(response.status).toBe(422);
  });
});

/* ------------------------------------------------------------------- edits */

describe("editing replaces the member list; deleting releases it", () => {
  test("an edit keeps what it keeps and frees what it drops", async () => {
    // Found by digger code, not by list position — the dev database holds the
    // seeded sample fleets beside this file's fixtures.
    const { rows } = (await (
      await send("GET", `/fleets?q=${digger1.code}`, admin.cookie)
    ).json()) as { rows: FleetBody[] };
    const fleet = rows.find((f) => f.leaderCode === digger1.code);
    expect(fleet).toBeDefined();

    // Keeping hauler2 must not read as "already in a fleet" — it is in *this*
    // one. hauler1 is dropped, hauler3 picked up.
    const response = await send("PATCH", `/fleets/${fleet!.id}`, admin.cookie, {
      leaderUnitId: digger1.id,
      workArea: pit,
      unitIds: [hauler2.id, hauler3.id],
      transports: {
        [digger1.id]: null,
        [hauler2.id]: null,
        [hauler3.id]: null,
      },
    });
    expect(response.status).toBe(200);
    const edited = (await response.json()) as FleetBody;
    expect(edited.units.every((u) => u.transportCode === null)).toBe(true);
    expect(edited.units.map((u) => u.code).sort()).toEqual(
      [hauler2.code, hauler3.code].sort()
    );

    // The freed hauler is immediately offerable to a second fleet.
    const second = await createFleet({
      leaderUnitId: digger2.id,
      workArea: pit,
      unitIds: [hauler1.id],
      active: false,
    });
    expect(second.units.map((u) => u.code)).toEqual([hauler1.code]);
    expect(second.active).toBe(false);
  });

  test("deleting a fleet releases its members and leaves the units", async () => {
    const second = made.fleets[made.fleets.length - 1]!;
    const response = await send("DELETE", `/fleets/${second}`, admin.cookie);
    expect(response.status).toBe(200);

    const memberships = await db
      .select()
      .from(schema.fleetUnits)
      .where(eq(schema.fleetUnits.fleetId, second));
    expect(memberships).toEqual([]);
    const [unit] = await db
      .select({ id: schema.units.id })
      .from(schema.units)
      .where(eq(schema.units.id, hauler1.id));
    expect(unit).toBeDefined();

    const again = await send("DELETE", `/fleets/${second}`, admin.cookie);
    expect(again.status).toBe(404);
  });
});

/* -------------------------------------------------------------- the list */

/**
 * The Setting Fleet list (#197): one page of formations, searched, filtered and
 * ordered by the server (ADR-0012). Its fixtures share a code prefix of their
 * own, so a search for it reads exactly them whatever else the database holds.
 */
describe("the list of formations", () => {
  const prefix = `ZZLS${uid()}`;

  type Page = {
    rows: FleetBody[];
    total: number;
    page: number;
    pageSize: number;
  };

  const list = async (params: Record<string, string> = {}) => {
    const response = await send(
      "GET",
      `/fleets?${new URLSearchParams(params)}`,
      viewer.cookie
    );
    expect(response.status).toBe(200);
    return (await response.json()) as Page;
  };
  const leadersOf = (page: Page) => page.rows.map((f) => f.leaderCode);

  const unit = (suffix: string, typeId = unitTypeId) =>
    makeUnit(`${prefix}-${suffix}`, typeId, unitRefs);

  beforeAll(async () => {
    const leaderA = await unit("A");
    const leaderB = await unit("B");
    const leaderC = await unit("C");
    const haulerA = await unit("HA");
    const haulerB = await unit("HB");
    const haulerC = await unit("HC");
    // One vehicle only a leader rides, one only a member does.
    const leaderRide = await unit("RIDE1", busTypeId);
    const memberRide = await unit("RIDE2", busTypeId);
    // Created out of the order the list gives, so creation cannot pass for it.
    await createFleet({
      leaderUnitId: leaderB.id,
      workArea: `${prefix} AREA B`,
      unitIds: [haulerB.id],
      active: false,
    });
    await createFleet({
      leaderUnitId: leaderC.id,
      workArea: `${prefix} AREA C`,
      unitIds: [haulerC.id],
      transports: { [haulerC.id]: memberRide.id },
    });
    await createFleet({
      leaderUnitId: leaderA.id,
      workArea: `${prefix} AREA A`,
      unitIds: [haulerA.id],
      transports: { [leaderA.id]: leaderRide.id },
    });
  });

  test("answers one page, ten rows unless asked, with the whole total", async () => {
    const first = await list({ q: prefix });
    expect(first).toMatchObject({ total: 3, page: 1, pageSize: 10 });
    expect(first.rows).toHaveLength(3);
    // A row is a formation as before: leader, area, rides, members, active.
    expect(
      first.rows.find((f) => f.leaderCode === `${prefix}-A`)
    ).toMatchObject({
      workArea: `${prefix} AREA A`,
      units: [{ code: `${prefix}-HA`, transportCode: null }],
      active: true,
    });

    const second = await list({ q: prefix, pageSize: "2", page: "2" });
    expect(second).toMatchObject({ total: 3, page: 2, pageSize: 2 });
    expect(second.rows).toHaveLength(1);
  });

  test("a page past the end is empty and still says the total", async () => {
    for (const page of ["9", "100000000000000000"]) {
      const body = await list({ q: prefix, page });
      expect(body.rows).toEqual([]);
      expect(body.total).toBe(3);
    }
  });

  /** The leaders of the fixtures a search finds, by their suffix. */
  const found = async (q: string) => {
    const page = await list({ q });
    expect(page.total).toBe(page.rows.length);
    return leadersOf(page)
      .map((code) => code.slice(prefix.length + 1))
      .sort();
  };

  test("search reaches the leader, the members, the area and every ride", async () => {
    expect(await found(`${prefix}-A`)).toEqual(["A"]);
    expect(await found(`${prefix}-HB`)).toEqual(["B"]);
    expect(await found(`${prefix} AREA C`)).toEqual(["C"]);
    expect(await found(`${prefix}-RIDE1`)).toEqual(["A"]);
    expect(await found(`${prefix}-RIDE2`)).toEqual(["C"]);
    expect(await found(`  ${prefix.toLowerCase()}-hc `)).toEqual(["C"]);
  });

  test("search reads % and _ as themselves, and can find nothing", async () => {
    expect(await found(`${prefix}%A`)).toEqual([]);
    expect(await found(`${prefix}_A`)).toEqual([]);
    expect(await found(`${prefix} NOWHERE`)).toEqual([]);
  });

  /* Postgres refuses a NUL in a text value, so none is ever sent to it. */
  test("a NUL byte in the term is dropped", async () => {
    expect(await found(`${prefix}-HB\0`)).toEqual(["B"]);
  });

  test("Status narrows to the formations switched on or off", async () => {
    const statused = async (status: string) =>
      leadersOf(await list({ q: prefix, status })).map((code) =>
        code.slice(prefix.length + 1)
      );
    expect(await statused("in.active")).toEqual(["A", "C"]);
    expect(await statused("in.inactive")).toEqual(["B"]);
    expect(await statused("notin.active")).toEqual(["B"]);
    expect(await statused("notin.inactive")).toEqual(["A", "C"]);
    expect(await statused("in.active,inactive")).toEqual(["A", "C", "B"]);
    // Anything it cannot read is no filter at all, never an error.
    expect(await statused("in.gone")).toEqual(["A", "C", "B"]);
    expect(await statused("active")).toEqual(["A", "C", "B"]);
  });

  test("active formations first, then by leader code", async () => {
    expect(leadersOf(await list({ q: prefix }))).toEqual(
      ["A", "C", "B"].map((s) => `${prefix}-${s}`)
    );
  });

  test("paging one by one meets every formation exactly once", async () => {
    const whole = await list({ pageSize: "100" });
    const seen: string[] = [];
    for (let page = 1; page <= whole.total; page++)
      seen.push(
        ...leadersOf(await list({ pageSize: "1", page: String(page) }))
      );
    expect(seen).toEqual(leadersOf(whole));
    expect(new Set(seen).size).toBe(whole.total);
  });

  test("display-fleet reads it; 401 without a session, 403 without either grant", async () => {
    const display = await makeUser("view", "display-fleet");
    expect((await send("GET", "/fleets", display.cookie)).status).toBe(200);

    expect((await send("GET", "/fleets", "")).status).toBe(401);

    const outsider = await makeUser("manage", "database-unit");
    expect((await send("GET", "/fleets", outsider.cookie)).status).toBe(403);
  });

  test("there is no unbounded mode", async () => {
    for (const query of ["pageSize=0", "pageSize=101", "page=0"]) {
      const response = await send("GET", `/fleets?${query}`, viewer.cookie);
      expect(response.status).toBe(422);
    }
    expect((await list()).rows.length).toBeLessThanOrEqual(10);
  });
});

/**
 * The Angkutan filter (#198): a formation is judged by every ride in it, the
 * leader's and each member's.
 */
describe("the list of formations by Angkutan", () => {
  const prefix = `ZZTR${uid()}`;
  const unit = (suffix: string, typeId = unitTypeId) =>
    makeUnit(`${prefix}-${suffix}`, typeId, unitRefs);

  /** Vehicle ids: RIDE1 carries A's leader, RIDE2 and RIDE3 carry B. */
  let ride1 = "";
  let ride2 = "";
  let ride3 = "";

  beforeAll(async () => {
    // A: only the leader has a ride. B: the leader has none and the members
    // ride different vehicles. C: nobody has a ride.
    const [leaderA, leaderB, leaderC] = [
      await unit("A"),
      await unit("B"),
      await unit("C"),
    ];
    const haulerA = await unit("HA");
    const haulerB1 = await unit("HB1");
    const haulerB2 = await unit("HB2");
    const haulerC = await unit("HC");
    ride1 = (await unit("RIDE1", busTypeId)).id;
    ride2 = (await unit("RIDE2", busTypeId)).id;
    ride3 = (await unit("RIDE3", busTypeId)).id;
    await createFleet({
      leaderUnitId: leaderA.id,
      workArea: `${prefix} AREA`,
      unitIds: [haulerA.id],
      transports: { [leaderA.id]: ride1 },
    });
    await createFleet({
      leaderUnitId: leaderB.id,
      workArea: `${prefix} AREA`,
      unitIds: [haulerB1.id, haulerB2.id],
      transports: { [haulerB1.id]: ride2, [haulerB2.id]: ride3 },
    });
    await createFleet({
      leaderUnitId: leaderC.id,
      workArea: `${prefix} AREA`,
      unitIds: [haulerC.id],
    });
  });

  /** The fixtures `transport` leaves, by their leader's suffix. */
  const carried = async (transport: string) => {
    const response = await send(
      "GET",
      `/fleets?${new URLSearchParams({ q: prefix, transport })}`,
      viewer.cookie
    );
    expect(response.status).toBe(200);
    const page = (await response.json()) as {
      rows: FleetBody[];
      total: number;
    };
    expect(page.total).toBe(page.rows.length);
    return page.rows.map((f) => f.leaderCode.slice(prefix.length + 1));
  };

  test("any of: at least one unit rides one of them, the leader included", async () => {
    expect(await carried(`in.${ride1}`)).toEqual(["A"]);
    expect(await carried(`in.${ride2}`)).toEqual(["B"]);
    expect(await carried(`in.${ride3}`)).toEqual(["B"]);
    expect(await carried(`in.${ride1},${ride3}`)).toEqual(["A", "B"]);
  });

  test("none of: no unit rides any of them", async () => {
    expect(await carried(`notin.${ride1}`)).toEqual(["B", "C"]);
    // One of B's members riding it is enough, whatever the others ride.
    expect(await carried(`notin.${ride2}`)).toEqual(["A", "C"]);
    expect(await carried(`notin.${ride1},${ride3}`)).toEqual(["C"]);
  });

  test("empty and not empty: whether any unit has a ride at all", async () => {
    expect(await carried("empty")).toEqual(["C"]);
    expect(await carried("notempty")).toEqual(["A", "B"]);
  });

  test("an unreadable value is no filter at all, never an error", async () => {
    for (const transport of ["in.bus-7", "notin.bus-7", "in.", "RIDE1"])
      expect(await carried(transport)).toEqual(["A", "B", "C"]);
  });
});

/* --------------------------------------------------------- selection list */

/**
 * The formations a picker may offer (#196): the Display wall list, the wall
 * form and the fleet form's "already held elsewhere" check. It is a selection
 * list in the ADR-0012 sense, so it is never paged and never narrowed, and it
 * carries only what a picker reads.
 */
describe("the selection list of formations", () => {
  type FleetOption = {
    id: string;
    leaderUnitId: string;
    leaderCode: string;
    workArea: string;
    active: boolean;
    unitIds: string[];
  };

  test("every formation, slim, inactive ones too, in leader code order", async () => {
    const leader1 = await makeUnit(`ZZOPTA${uid()}`, unitTypeId, unitRefs);
    const leader2 = await makeUnit(`ZZOPTB${uid()}`, unitTypeId, unitRefs);
    const truck1 = await makeUnit(`ZZOPTC${uid()}`, unitTypeId, unitRefs);
    const truck2 = await makeUnit(`ZZOPTD${uid()}`, unitTypeId, unitRefs);
    const truck3 = await makeUnit(`ZZOPTE${uid()}`, unitTypeId, unitRefs);
    // Created out of code order, so creation order cannot pass for it.
    const second = await createFleet({
      leaderUnitId: leader2.id,
      workArea: `${tag} OPT B`,
      unitIds: [truck3.id],
      active: false,
    });
    const first = await createFleet({
      leaderUnitId: leader1.id,
      workArea: `${tag} OPT A`,
      unitIds: [truck2.id, truck1.id],
      transports: { [truck1.id]: busUnit.id },
    });

    const response = await send("GET", "/fleets/options", viewer.cookie);
    expect(response.status).toBe(200);
    const options = (await response.json()) as FleetOption[];

    expect(options.filter((f) => [first.id, second.id].includes(f.id))).toEqual(
      [
        {
          id: first.id,
          leaderUnitId: leader1.id,
          leaderCode: leader1.code,
          workArea: `${tag} OPT A`,
          active: true,
          unitIds: [truck1.id, truck2.id],
        },
        {
          id: second.id,
          leaderUnitId: leader2.id,
          leaderCode: leader2.code,
          workArea: `${tag} OPT B`,
          active: false,
          unitIds: [truck3.id],
        },
      ]
    );
    // Every formation there is, not a page of them.
    const all = await db.select({ id: schema.fleets.id }).from(schema.fleets);
    expect(options.map((f) => f.id).sort()).toEqual(
      all.map((f) => f.id).sort()
    );
  });

  test("either grant reads it: fleet-setting or display-fleet", async () => {
    const display = await makeUser("view", "display-fleet");
    for (const { cookie } of [viewer, display]) {
      const response = await send("GET", "/fleets/options", cookie);
      expect(response.status).toBe(200);
    }
  });

  test("401 without a session, 403 without either grant", async () => {
    const anonymous = await send("GET", "/fleets/options", "");
    expect(anonymous.status).toBe(401);

    const outsider = await makeUser("manage", "database-unit");
    const refused = await send("GET", "/fleets/options", outsider.cookie);
    expect(refused.status).toBe(403);
  });
});

/* ------------------------------------------------------------ one formation */

describe("one formation, for its edit page", () => {
  test("answers the formation in the list's row shape", async () => {
    const leader = await makeUnit(`ZZONEA${uid()}`, unitTypeId, unitRefs);
    const truck = await makeUnit(`ZZONEB${uid()}`, unitTypeId, unitRefs);
    const fleet = await createFleet({
      leaderUnitId: leader.id,
      workArea: `${tag} ONE`,
      unitIds: [truck.id],
      transports: { [leader.id]: busUnit.id, [truck.id]: busUnit2.id },
    });

    const response = await send("GET", `/fleets/${fleet.id}`, viewer.cookie);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      id: fleet.id,
      leaderUnitId: leader.id,
      leaderCode: leader.code,
      workArea: `${tag} ONE`,
      leaderTransportUnitId: busUnit.id,
      leaderTransportCode: busUnit.code,
      units: [
        {
          id: truck.id,
          code: truck.code,
          transportUnitId: busUnit2.id,
          transportCode: busUnit2.code,
        },
      ],
      active: true,
    });
  });

  test("404 for a formation that was disbanded", async () => {
    const leader = await makeUnit(`ZZONEC${uid()}`, unitTypeId, unitRefs);
    const truck = await makeUnit(`ZZONED${uid()}`, unitTypeId, unitRefs);
    const fleet = await createFleet({
      leaderUnitId: leader.id,
      workArea: `${tag} GONE`,
      unitIds: [truck.id],
    });
    await send("DELETE", `/fleets/${fleet.id}`, admin.cookie);

    const response = await send("GET", `/fleets/${fleet.id}`, admin.cookie);
    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({ code: "fleet_not_found" });
  });

  test("401 without a session, 403 without fleet-setting, display-fleet included", async () => {
    const id = crypto.randomUUID();
    const anonymous = await send("GET", `/fleets/${id}`, "");
    expect(anonymous.status).toBe(401);

    const display = await makeUser("manage", "display-fleet");
    const outsider = await makeUser("manage", "database-unit");
    for (const { cookie } of [display, outsider]) {
      const refused = await send("GET", `/fleets/${id}`, cookie);
      expect(refused.status).toBe(403);
    }
  });
});

/* ----------------------------------------------------------- display-fleet */

describe("display-fleet only reads formations", () => {
  test("403 on every fleet write, even at manage, and nothing changes", async () => {
    const display = await makeUser("manage", "display-fleet");
    const suffix = uid();
    const lead = await makeUnit(`ZZDW-L${suffix}`, unitTypeId, unitRefs);
    const haul = await makeUnit(`ZZDW-H${suffix}`, unitTypeId, unitRefs);
    const loose = await makeUnit(`ZZDW-S${suffix}`, unitTypeId, unitRefs);
    const fleet = await createFleet({
      leaderUnitId: lead.id,
      workArea: pit,
      unitIds: [haul.id],
    });

    /* Bodies the schema accepts, so what refuses them is the grant. */
    const composition = {
      leaderUnitId: loose.id,
      workArea: pit,
      unitIds: [haul.id],
    };
    for (const [method, path, body] of [
      ["POST", "/fleets", composition],
      ["PATCH", `/fleets/${fleet.id}`, composition],
      ["DELETE", `/fleets/${fleet.id}`, undefined],
      ["POST", "/fleets/bulk-delete", { ids: [fleet.id] }],
      [
        "POST",
        "/fleets/support",
        { units: [{ unitId: loose.id, workArea: pit }] },
      ],
      ["POST", "/fleets/support/release", { unitIds: [haul.id] }],
    ] as const) {
      const response = await send(method, path, display.cookie, body);
      expect([path, response.status]).toEqual([path, 403]);
    }
    for (const path of ["/fleets/import/validate", "/fleets/import/commit"]) {
      const body = new FormData();
      body.set("file", new File(["x"], "fleet.xlsx"));
      const response = await app.handle(
        new Request(`http://localhost${path}`, {
          method: "POST",
          headers: { cookie: display.cookie },
          body,
        })
      );
      expect([path, response.status]).toEqual([path, 403]);
    }

    const after = await send("GET", `/fleets/${fleet.id}`, admin.cookie);
    expect(await after.json()).toMatchObject({
      leaderCode: lead.code,
      workArea: pit,
      units: [{ code: haul.code }],
    });
  });
});

/* --------------------------------------------------------------- no-fleet */

/**
 * The fixed entry for machines in no formation.
 *
 * Its membership is derived, not stored (owner, 2026-08-31): every active unit
 * that leads no fleet and hauls for none is in it, and there is nothing to
 * edit. What is worth pinning is exactly that — the entry follows the
 * formations by itself, and a reshuffle can never leave it stale.
 *
 * Which fixture happens to be free by the time these run depends on the suites
 * above, so the units under test are read from the database rather than
 * assumed.
 */
describe("fleet support is written by hand as well as by the file", () => {
  const supportOf = async (unitId: string) => {
    const [row] = await db
      .select({
        fleetSupport: schema.units.fleetSupport,
        workArea: schema.units.workArea,
        transportUnitId: schema.units.transportUnitId,
      })
      .from(schema.units)
      .where(eq(schema.units.id, unitId));
    return row;
  };

  test("view may not write it", async () => {
    const response = await send("POST", "/fleets/support", viewer.cookie, {
      units: [{ unitId: spare2.id, workArea: `${tag} DISPOSAL` }],
    });
    expect(response.status).toBe(403);
  });

  test("marking a unit records where it works and what carries its crew", async () => {
    const response = await send("POST", "/fleets/support", admin.cookie, {
      units: [
        {
          unitId: spare2.id,
          workArea: `${tag} DISPOSAL`,
          transportUnitId: busUnit.id,
        },
      ],
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ changed: 1 });
    expect(await supportOf(spare2.id)).toMatchObject({
      fleetSupport: true,
      workArea: `${tag} DISPOSAL`,
      transportUnitId: busUnit.id,
    });
  });

  test("re-sending the same call changes nothing", async () => {
    // Stated, not appended: the route says what these units are, so an
    // operator pressing save twice cannot end up with a different answer.
    await send("POST", "/fleets/support", admin.cookie, {
      units: [
        {
          unitId: spare2.id,
          workArea: `${tag} DISPOSAL`,
          transportUnitId: busUnit.id,
        },
      ],
    });
    expect(await supportOf(spare2.id)).toMatchObject({
      workArea: `${tag} DISPOSAL`,
    });
  });

  test("transport must be a bus or a manhaul truck here too", async () => {
    const response = await send("POST", "/fleets/support", admin.cookie, {
      units: [
        {
          unitId: spare2.id,
          workArea: `${tag} DISPOSAL`,
          transportUnitId: hauler3.id,
        },
      ],
    });
    expect(response.status).toBe(422);
    const body = (await response.json()) as { message: string };
    expect(body.message).toContain("BUS");
  });

  test("a unit already in a formation is refused by name", async () => {
    // It is crewed through its fleet; admitting it here would put the same
    // machine in two places on the one screen.
    const response = await send("POST", "/fleets/support", admin.cookie, {
      units: [{ unitId: hauler2.id, workArea: `${tag} DISPOSAL` }],
    });
    expect(response.status).toBe(422);
    const body = (await response.json()) as { message: string };
    expect(body.message).toContain(hauler2.code);
  });

  test("two support units may work apart and ride different vehicles", async () => {
    /* A support group is not one machine. Two dozers on the same panel can be
       brought by different buses, and the entry has to be able to say so. */
    const response = await send("POST", "/fleets/support", admin.cookie, {
      units: [
        {
          unitId: spare1.id,
          workArea: `${tag} PANEL A`,
          transportUnitId: busUnit.id,
        },
        {
          unitId: spare2.id,
          workArea: `${tag} PANEL B`,
          transportUnitId: busUnit2.id,
        },
      ],
    });
    expect(response.status).toBe(200);
    // Both halves differ, and both are meant to: these are not one formation.
    expect(await supportOf(spare1.id)).toMatchObject({
      workArea: `${tag} PANEL A`,
      transportUnitId: busUnit.id,
    });
    expect(await supportOf(spare2.id)).toMatchObject({
      workArea: `${tag} PANEL B`,
      transportUnitId: busUnit2.id,
    });

    // Put spare1 back where the tests after this one expect it.
    await send("POST", "/fleets/support/release", admin.cookie, {
      unitIds: [spare1.id],
    });
  });

  test("a unit the map says nothing about gets no ride", async () => {
    // The route states what these units are rather than patching them, so
    // silence about a vehicle means there is none — not "leave the old one".
    await send("POST", "/fleets/support", admin.cookie, {
      units: [{ unitId: spare2.id, workArea: `${tag} DISPOSAL` }],
    });
    expect(await supportOf(spare2.id)).toMatchObject({
      transportUnitId: null,
    });
  });

  test("releasing clears the location and the ride, not only the flag", async () => {
    const response = await send(
      "POST",
      "/fleets/support/release",
      admin.cookie,
      { unitIds: [spare2.id] }
    );
    expect(response.status).toBe(200);
    /* The same three columns the import's release sweep clears: a machine
       nobody is crewing is not working anywhere either. */
    expect(await supportOf(spare2.id)).toMatchObject({
      fleetSupport: false,
      workArea: null,
      transportUnitId: null,
    });
  });

  test("joining a formation ends support", async () => {
    await send("POST", "/fleets/support", admin.cookie, {
      units: [{ unitId: spare2.id, workArea: `${tag} DISPOSAL` }],
    });
    const fleet = await createFleet({
      leaderUnitId: spare1.id,
      workArea: `${tag} PANEL`,
      unitIds: [spare2.id],
    });
    expect(fleet.units.map((u) => u.code)).toEqual([spare2.code]);
    // Otherwise the support entry would keep claiming a machine now listed
    // under its fleet.
    expect(await supportOf(spare2.id)).toMatchObject({
      fleetSupport: false,
      workArea: `${tag} PANEL`,
    });
  });

  test("releasing leaves a formation's unit as it is", async () => {
    /* Release is for support units. A unit crewed through its fleet, as
       spare2 now is, takes its location from that fleet; clearing it here
       would leave the formation reading as if the unit had none. */
    const response = await send(
      "POST",
      "/fleets/support/release",
      admin.cookie,
      { unitIds: [spare2.id] }
    );
    expect(response.status).toBe(200);
    expect(await supportOf(spare2.id)).toMatchObject({
      fleetSupport: false,
      workArea: `${tag} PANEL`,
    });
  });
});

describe("the no-fleet entry", () => {
  /** A unit currently leading a fleet, and one currently hauling for one. */
  async function claimed() {
    const [leader] = await db
      .select({ id: schema.fleets.leaderUnitId, code: schema.units.code })
      .from(schema.fleets)
      .innerJoin(schema.units, eq(schema.units.id, schema.fleets.leaderUnitId))
      .where(inArray(schema.fleets.id, made.fleets))
      .limit(1);
    const [hauler] = await db
      .select({ id: schema.fleetUnits.unitId, code: schema.units.code })
      .from(schema.fleetUnits)
      .innerJoin(schema.units, eq(schema.units.id, schema.fleetUnits.unitId))
      .where(inArray(schema.fleetUnits.fleetId, made.fleets))
      .limit(1);
    return { leader, hauler };
  }

  const codes = async () => {
    const response = await send("GET", "/fleets/no-fleet", viewer.cookie);
    expect(response.status).toBe(200);
    return ((await response.json()) as { units: { code: string }[] }).units.map(
      (u) => u.code
    );
  };

  test("answers with a list and needs no creating", async () => {
    expect(Array.isArray(await codes())).toBe(true);
  });

  test("excludes a unit that leads a fleet, and one that hauls for one", async () => {
    // The two ways a unit is *in* allocation are the two ways it is out of
    // this list. Storing membership made that an invariant somebody had to
    // maintain; deriving it makes it arithmetic.
    const { leader, hauler } = await claimed();
    const listed = await codes();
    expect(listed).not.toContain(leader!.code);
    expect(listed).not.toContain(hauler!.code);
  });

  test("takes a unit back the moment it leaves its formation", async () => {
    // The reason this entry is derived at all: formations are reshuffled
    // often, and a stored list of "everything else" would go stale silently.
    const { hauler } = await claimed();
    expect(await codes()).not.toContain(hauler!.code);

    const [row] = await db
      .select({ fleetId: schema.fleetUnits.fleetId })
      .from(schema.fleetUnits)
      .where(eq(schema.fleetUnits.unitId, hauler!.id))
      .limit(1);
    await db
      .delete(schema.fleetUnits)
      .where(eq(schema.fleetUnits.unitId, hauler!.id));
    expect(await codes()).toContain(hauler!.code);

    // Put it back, so the suites after this one see what they expect.
    await db
      .insert(schema.fleetUnits)
      .values({ fleetId: row!.fleetId, unitId: hauler!.id });
    expect(await codes()).not.toContain(hauler!.code);
  });

  test("has no write route at all", async () => {
    // Not "forbidden for a viewer" — there is nothing to write. Membership is
    // a consequence of the formations, so an editing endpoint could only ever
    // disagree with them.
    const response = await send("PUT", "/fleets/no-fleet/units", admin.cookie, {
      unitIds: [],
    });
    expect(response.status).not.toBe(200);
  });

  test("cannot be deleted — there is no route that would", async () => {
    // "no-fleet" is not a fleet id, so the disband route refuses it outright.
    // The entry is part of the screen rather than a record, which is what
    // makes undeletable structural instead of a rule to remember.
    const response = await send("DELETE", "/fleets/no-fleet", admin.cookie);
    expect(response.status).not.toBe(200);
  });
});

/* ------------------------------------------------------------ bulk delete */

/**
 * Disbanding a ticked selection in one go.
 *
 * Its own fixtures rather than the shared ones: the suites above consume the
 * module-level units as they go, and a bulk delete has to be able to say
 * exactly which formations it removed.
 */
describe("several formations disband at once", () => {
  let fleetA = "";
  let fleetB = "";
  let hauler = { id: "", code: "" };

  beforeAll(async () => {
    const refs = {
      classId: made.catalogues.find((c) => c.table === "classes")!.id,
      modelId: made.catalogues.find((c) => c.table === "models")!.id,
      brandId: made.catalogues.find((c) => c.table === "brands")!.id,
    };
    const typeId = made.catalogues.find((c) => c.table === "types")!.id;

    const digA = await makeUnit(`ZZBX1${uid()}`, typeId, refs);
    const digB = await makeUnit(`ZZBX2${uid()}`, typeId, refs);
    hauler = await makeUnit(`ZZBH1${uid()}`, typeId, refs);
    const haulerB = await makeUnit(`ZZBH2${uid()}`, typeId, refs);

    fleetA = (
      await createFleet({
        leaderUnitId: digA.id,
        workArea: pit,
        unitIds: [hauler.id],
      })
    ).id;
    fleetB = (
      await createFleet({
        leaderUnitId: digB.id,
        workArea: pit,
        unitIds: [haulerB.id],
      })
    ).id;
  });

  test("a viewer may not", async () => {
    const response = await send("POST", "/fleets/bulk-delete", viewer.cookie, {
      ids: [fleetA],
    });
    expect(response.status).toBe(403);
  });

  test("both go, their members are released, and the units survive", async () => {
    const response = await send("POST", "/fleets/bulk-delete", admin.cookie, {
      ids: [fleetA, fleetB],
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ deleted: 2 });

    const rows = await db
      .select({ id: schema.fleets.id })
      .from(schema.fleets)
      .where(inArray(schema.fleets.id, [fleetA, fleetB]));
    expect(rows).toEqual([]);

    const memberships = await db
      .select()
      .from(schema.fleetUnits)
      .where(inArray(schema.fleetUnits.fleetId, [fleetA, fleetB]));
    expect(memberships).toEqual([]);

    // The point of the whole screen: the machines outlive the formation.
    const [unit] = await db
      .select({ id: schema.units.id })
      .from(schema.units)
      .where(eq(schema.units.id, hauler.id));
    expect(unit).toBeDefined();
  });

  test("an id already gone still counts as deleted", async () => {
    // The end state the caller asked for holds. A list left open while someone
    // else disbanded a fleet should not read as a failed delete.
    const response = await send("POST", "/fleets/bulk-delete", admin.cookie, {
      ids: [fleetA, fleetA, crypto.randomUUID()],
    });
    expect(response.status).toBe(200);
    // Two distinct ids, not three: the repeat cannot inflate the count.
    expect(await response.json()).toEqual({ deleted: 2 });
  });

  test("an empty selection is refused rather than treated as all", async () => {
    const response = await send("POST", "/fleets/bulk-delete", admin.cookie, {
      ids: [],
    });
    expect(response.status).toBe(422);
  });
});

/* ------------------------------------------------------------- refusals */

/**
 * Each composition refusal carries a code of its own and names the field it is
 * about (#200), so the form can mark that field. Create and edit share the
 * check, so each is asked for both.
 */
describe("a composition refusal names its field", () => {
  const prefix = `ZZRF${uid()}`;
  const unit = (suffix: string, typeId = unitTypeId) =>
    makeUnit(`${prefix}-${suffix}`, typeId, unitRefs);

  type Unit = { id: string; code: string };
  let leading: Unit;
  let held: Unit;
  let held2: Unit;
  let free: Unit;
  let freeHauler: Unit;
  let editedLeader: Unit;
  let editedHauler: Unit;
  let edited = "";

  beforeAll(async () => {
    leading = await unit("L");
    held = await unit("H1");
    held2 = await unit("H2");
    free = await unit("F");
    freeHauler = await unit("FH");
    editedLeader = await unit("E");
    editedHauler = await unit("EH");
    await createFleet({
      leaderUnitId: leading.id,
      workArea: pit,
      unitIds: [held.id, held2.id],
    });
    edited = (
      await createFleet({
        leaderUnitId: editedLeader.id,
        workArea: pit,
        unitIds: [editedHauler.id],
      })
    ).id;
  });

  /** The same composition as a create and as an edit of another formation. */
  async function refused(
    composition: {
      leaderUnitId: string;
      unitIds: string[];
      transports?: Record<string, string | null>;
    },
    status: number,
    body: Record<string, unknown>
  ) {
    for (const [method, path] of [
      ["POST", "/fleets"],
      ["PATCH", `/fleets/${edited}`],
    ] as const) {
      const response = await send(method, path, admin.cookie, {
        workArea: pit,
        ...composition,
      });
      expect(response.status).toBe(status);
      expect(await response.json()).toEqual(body);
    }
  }

  test("a leader ticked as its own member: the leader", async () => {
    await refused(
      { leaderUnitId: free.id, unitIds: [free.id, freeHauler.id] },
      422,
      {
        code: "leader_is_member",
        field: "leaderUnitId",
        message:
          "Unit pemimpin tidak bisa sekaligus menjadi anggota fleet-nya sendiri",
      }
    );
  });

  test("a leader hauling for another formation: the leader", async () => {
    await refused({ leaderUnitId: held.id, unitIds: [freeHauler.id] }, 422, {
      code: "leader_in_fleet",
      field: "leaderUnitId",
      message: `Unit ${held.code} sudah menjadi anggota fleet lain`,
    });
  });

  test("a leader already leading another formation", async () => {
    await refused({ leaderUnitId: leading.id, unitIds: [freeHauler.id] }, 409, {
      code: "fleet_exists",
      message: "Unit ini sudah memimpin fleet lain",
    });
  });

  test("members hauling for another formation: the units, named", async () => {
    await refused(
      { leaderUnitId: free.id, unitIds: [held.id, held2.id, freeHauler.id] },
      422,
      {
        code: "members_in_fleet",
        field: "unitIds",
        message: expect.stringMatching(
          new RegExp(
            `^Unit (${held.code}, ${held2.code}|${held2.code}, ${held.code}) sudah menjadi anggota fleet lain$`
          )
        ) as unknown as string,
      }
    );
  });

  test("a member leading another formation: the units, named", async () => {
    await refused({ leaderUnitId: free.id, unitIds: [leading.id] }, 422, {
      code: "members_lead_fleet",
      field: "unitIds",
      message: `Unit ${leading.code} memimpin fleet lain dan tidak bisa menjadi anggota`,
    });
  });

  test("a ride that is no vehicle: that unit's ride", async () => {
    await refused(
      {
        leaderUnitId: free.id,
        unitIds: [freeHauler.id],
        transports: { [free.id]: busUnit.id, [freeHauler.id]: held.id },
      },
      422,
      {
        code: "ride_not_vehicle",
        field: "transports",
        unitId: freeHauler.id,
        message: `Unit ${held.code} bukan BUS atau MANHAUL TRUCK`,
      }
    );
  });

  test("a leader gone from master names the leader", async () => {
    await refused(
      { leaderUnitId: crypto.randomUUID(), unitIds: [freeHauler.id] },
      422,
      {
        code: "leader_not_found",
        field: "leaderUnitId",
        message: "Unit pemimpin yang dipilih tidak ada di master",
      }
    );
  });

  test("members gone from master name the members", async () => {
    await refused(
      { leaderUnitId: free.id, unitIds: [crypto.randomUUID()] },
      422,
      {
        code: "members_not_found",
        field: "unitIds",
        message: "1 unit anggota tidak ada di master",
      }
    );
  });

  test("a ride gone from master names that unit's ride", async () => {
    await refused(
      {
        leaderUnitId: free.id,
        unitIds: [freeHauler.id],
        transports: { [free.id]: crypto.randomUUID() },
      },
      422,
      {
        code: "ride_not_found",
        field: "transports",
        unitId: free.id,
        message: "Unit transport yang dipilih tidak ada di master",
      }
    );
  });

  /* `transports` is keyed by unit id: a key that is neither the leader nor a
     member would set or clear another unit's ride. */
  test("a ride keyed by a unit outside the formation: refused, nothing written", async () => {
    const outsider = await unit("O");
    await createFleet({
      leaderUnitId: outsider.id,
      workArea: pit,
      unitIds: [(await unit("OH")).id],
      transports: { [outsider.id]: busUnit.id },
    });
    const loose = await unit("LO");

    for (const [key, ride] of [
      [outsider.id, null],
      [outsider.id, busUnit2.id],
      [loose.id, busUnit.id],
      ["bukan-uuid", busUnit.id],
      ["bukan-uuid", null],
    ] as const)
      await refused(
        {
          leaderUnitId: free.id,
          unitIds: [freeHauler.id],
          transports: { [key]: ride },
        },
        422,
        {
          code: "ride_outside_fleet",
          field: "transports",
          unitId: key,
          message: "Angkutan hanya untuk pemimpin dan anggota fleet ini",
        }
      );

    const list = await send("GET", `/fleets?q=${outsider.code}`, admin.cookie);
    const { rows } = (await list.json()) as {
      rows: { leaderTransportUnitId: string | null }[];
    };
    expect(rows.map((r) => r.leaderTransportUnitId)).toEqual([busUnit.id]);
  });

  /* The bounds are the body schema's, whose issues the whole API flattens, so
     these go through it. */
  test("too few or too many members: the units", async () => {
    for (const unitIds of [
      [],
      Array.from({ length: 21 }, () => crypto.randomUUID()),
    ])
      for (const [method, path] of [
        ["POST", "/v1/fleets"],
        ["PATCH", `/v1/fleets/${edited}`],
      ] as const) {
        const response = await wholeApi.handle(
          new Request(`http://localhost${path}`, {
            method,
            headers: {
              cookie: admin.cookie,
              "content-type": "application/json",
            },
            body: JSON.stringify({
              leaderUnitId: free.id,
              workArea: pit,
              unitIds,
            }),
          })
        );
        expect(response.status).toBe(422);
        expect(await response.json()).toMatchObject({
          code: "validation_failed",
          issues: [{ field: "unitIds" }],
        });
      }
  });

  test("a refusal writes nothing", async () => {
    const response = await send("GET", `/fleets/${edited}`, admin.cookie);
    const fleet = (await response.json()) as FleetBody;
    expect(fleet.leaderCode).toBe(editedLeader.code);
    expect(fleet.units.map((u) => u.code)).toEqual([editedHauler.code]);
  });
});

/* ------------------------------------------------- the status it leaves */

/*
 * Seating a unit in a formation ends its breakdown, and an area reading
 * STANDBY stands it by — by hand as much as by file. Every change is kept as
 * the unit's history, whichever screen made it (#203).
 */
describe("a status the form changes is kept in the unit's history", () => {
  async function history(code: string) {
    const response = await send(
      "GET",
      `/unit-status/${code}/history`,
      admin.cookie
    );
    expect(response.status).toBe(200);
    return (await response.json()) as {
      status: string;
      reason: string;
      actorName: string | null;
    }[];
  }

  test("creating a fleet around a broken unit records it ready again", async () => {
    const leader = await makeUnit(`ZZEXH${uid()}`, unitTypeId, unitRefs);
    const broken = await makeUnit(`ZZDTH${uid()}`, unitTypeId, unitRefs);
    await db
      .update(schema.units)
      .set({ breakdown: true })
      .where(eq(schema.units.id, broken.id));

    await createFleet({
      leaderUnitId: leader.id,
      workArea: pit,
      unitIds: [broken.id],
    });

    expect(await history(broken.code)).toEqual([
      expect.objectContaining({
        status: "ready",
        reason: "Fleet Setting",
        actorName: tag,
      }),
    ]);
    // The leader was ready and stays ready: no change, no history.
    expect(await history(leader.code)).toEqual([]);
  });

  test("editing a fleet to an area reading STANDBY records the standby", async () => {
    const leader = await makeUnit(`ZZEXS${uid()}`, unitTypeId, unitRefs);
    const hauler = await makeUnit(`ZZDTS${uid()}`, unitTypeId, unitRefs);
    const fleet = await createFleet({
      leaderUnitId: leader.id,
      workArea: pit,
      unitIds: [hauler.id],
    });

    const response = await send("PATCH", `/fleets/${fleet.id}`, admin.cookie, {
      leaderUnitId: leader.id,
      workArea: "STANDBY",
      unitIds: [hauler.id],
    });
    expect(response.status).toBe(200);

    for (const unit of [leader, hauler])
      expect(await history(unit.code)).toEqual([
        expect.objectContaining({
          status: "standby",
          reason: "Fleet Setting",
          actorName: tag,
        }),
      ]);
  });
});
