/**
 * The fleet spreadsheet import: **one row per unit**, and the rules only a file
 * of that shape can break — a leader with no row of its own, members that
 * disagree about where they are working, and a unit listed twice.
 *
 * The file is the whole yard for one day, so it also takes things away: a
 * formation it never names is disbanded and a unit it never names drops out of
 * operation. Both are asserted here, because both are destructive.
 *
 * Needs the dev Postgres and Redis:
 *   bun --env-file=.env test src/modules/fleet/test/fleets-import.test.ts
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Elysia } from "elysia";
import ExcelJS from "exceljs";
import { eq, inArray, sql } from "drizzle-orm";
import type { FleetImportPreview } from "@universe/contracts";

import { createSession, SESSION_COOKIE } from "../../auth/service";
import { db, schema } from "../../../db/index";
import { redis } from "../../../libs/redis";
import { fleetsRoutes } from "../index";
import { unitStatusRoutes } from "../unit-status";
import { XLSX_TYPE } from "../../../libs/mime";

/* Status Unit is mounted beside it for one route: a unit's history, read the
   way the drawer reads it. */
const app = new Elysia().use(fleetsRoutes).use(unitStatusRoutes);

const uid = () => crypto.randomUUID().slice(0, 8);
const tag = `ZZ Uji FleetImp ${uid()}`;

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

let miningName = "";
let busTypeId = "";
let busTypeCreated = false;
let manhaulTypeId = "";
let manhaulTypeCreated = false;

let digger1 = { id: "", code: "" };
let digger2 = { id: "", code: "" };
let digger3 = { id: "", code: "" };
let hauler1 = { id: "", code: "" };
let hauler2 = { id: "", code: "" };
let hauler3 = { id: "", code: "" };
let hauler4 = { id: "", code: "" };
let busUnit = { id: "", code: "" };
let manhaulUnit = { id: "", code: "" };
let unitRefs = { classId: "", modelId: "", brandId: "" };
let unitTypeId = "";

/* ------------------------------------------------------------- fixtures */

async function makeUser(mode: "view" | "manage") {
  const [role] = await db
    .insert(schema.roles)
    .values({ slug: `zz-fimp-${uid()}`, name: tag, scope: "all" })
    .returning({ id: schema.roles.id });
  made.roles.push(role!.id);
  await db.insert(schema.rolePermissions).values([
    { roleId: role!.id, menuSlug: "fleet-setting", mode },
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
  refs: { classId: string; modelId: string; brandId: string }
) {
  const [row] = await db
    .insert(schema.units)
    .values({ code, typeId, ...refs })
    .returning({ id: schema.units.id, code: schema.units.code });
  made.units.push(row!.id);
  return { id: row!.id, code: row!.code };
}

const get = (path: string, cookie: string) =>
  app.handle(new Request(`http://localhost${path}`, { headers: { cookie } }));

const postForm = (path: string, cookie: string, form: FormData) =>
  app.handle(
    new Request(`http://localhost${path}`, {
      method: "POST",
      headers: { cookie },
      body: form,
    })
  );

async function file(
  rows: (string | null)[][],
  headers = ["unit", "area", "fleet", "bus"]
): Promise<File> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Fleet");
  ws.addRow(headers);
  for (const r of rows) ws.addRow(r);
  const buffer = await wb.xlsx.writeBuffer();
  return new File([buffer], "fleet.xlsx", {
    type: XLSX_TYPE,
  });
}

function form(f: File) {
  const fd = new FormData();
  fd.append("file", f);
  return fd;
}

async function validate(rows: (string | null)[][], headers?: string[]) {
  const response = await postForm(
    "/fleets/import/validate",
    admin.cookie,
    form(await file(rows, headers))
  );
  expect(response.status).toBe(200);
  return (await response.json()) as FleetImportPreview;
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

  const [existingManhaul] = await db
    .select({ id: schema.unitTypes.id })
    .from(schema.unitTypes)
    .where(sql`lower(${schema.unitTypes.name}) = 'manhaul truck'`)
    .limit(1);
  if (existingManhaul) {
    manhaulTypeId = existingManhaul.id;
  } else {
    const [created] = await db
      .insert(schema.unitTypes)
      .values({ name: "MANHAUL TRUCK" })
      .returning({ id: schema.unitTypes.id });
    manhaulTypeId = created!.id;
    manhaulTypeCreated = true;
  }

  miningName = `${tag} PIT`;

  const refs = { classId: cls!.id, modelId: mdl!.id, brandId: brd!.id };
  unitRefs = refs;
  unitTypeId = typ!.id;
  digger1 = await makeUnit(`ZZFX1${uid()}`, typ!.id, refs);
  digger2 = await makeUnit(`ZZFX2${uid()}`, typ!.id, refs);
  digger3 = await makeUnit(`ZZFX3${uid()}`, typ!.id, refs);
  hauler1 = await makeUnit(`ZZFT1${uid()}`, typ!.id, refs);
  hauler2 = await makeUnit(`ZZFT2${uid()}`, typ!.id, refs);
  hauler3 = await makeUnit(`ZZFT3${uid()}`, typ!.id, refs);
  hauler4 = await makeUnit(`ZZFT4${uid()}`, typ!.id, refs);
  busUnit = await makeUnit(`ZZFB1${uid()}`, busTypeId, refs);
  manhaulUnit = await makeUnit(`ZZFM1${uid()}`, manhaulTypeId, refs);
});

afterAll(async () => {
  /* A committed SPARE row points at a fixture bus, and the key is restrict. */
  if (made.units.length)
    await db
      .delete(schema.fleetSpareTransports)
      .where(inArray(schema.fleetSpareTransports.transportUnitId, made.units));
  // Fleets created by commits are found by digger, not remembered by hand.
  const fleets = await db
    .select({ id: schema.fleets.id })
    .from(schema.fleets)
    .where(
      inArray(
        schema.fleets.leaderUnitId,
        made.units.length
          ? made.units
          : ["00000000-0000-0000-0000-000000000000"]
      )
    );
  const ids = [...new Set([...made.fleets, ...fleets.map((f) => f.id)])];
  if (ids.length)
    await db.delete(schema.fleets).where(inArray(schema.fleets.id, ids));
  /* A commit that changes a unit's status leaves it a past, and the key is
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
  if (manhaulTypeCreated)
    await db
      .delete(schema.unitTypes)
      .where(eq(schema.unitTypes.id, manhaulTypeId));
  if (made.users.length)
    await db.delete(schema.users).where(inArray(schema.users.id, made.users));
  if (made.roles.length)
    await db.delete(schema.roles).where(inArray(schema.roles.id, made.roles));
});

/* ------------------------------------------------------------- template */

describe("the template names its columns", () => {
  test("downloads as an .xlsx with the four headers", async () => {
    const response = await get("/fleets/import/template", admin.cookie);
    expect(response.status).toBe(200);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await response.arrayBuffer());
    const headers = (wb.worksheets[0]!.getRow(1).values as string[])
      .slice(1)
      .map((v) => String(v).toLowerCase());
    expect(headers).toEqual(["unit", "area", "fleet", "bus"]);
  });

  test("view may not even fetch the template", async () => {
    const response = await get("/fleets/import/template", viewer.cookie);
    expect(response.status).toBe(403);
  });
});

/* ------------------------------------------------------------- headers */

describe("a file with the wrong columns is refused whole", () => {
  test("unknown and missing columns each name the accepted set", async () => {
    const unknown = await postForm(
      "/fleets/import/validate",
      admin.cookie,
      form(await file([], ["unit", "area", "fleet", "bus", "warna"]))
    );
    expect(unknown.status).toBe(422);
    expect(await unknown.json()).toMatchObject({ code: "unknown_columns" });

    const missing = await postForm(
      "/fleets/import/validate",
      admin.cookie,
      form(await file([], ["unit", "bus"]))
    );
    expect(missing.status).toBe(422);
    expect(await missing.json()).toMatchObject({ code: "missing_columns" });
  });
});

/* ------------------------------------------------------------- roles */

/** The rows one sound formation is spelled out as, leader first. */
const fleetRows = (
  leader: string,
  members: string[],
  area = miningName,
  bus: string | null = null
) => [[leader, area, null, bus], ...members.map((m) => [m, area, leader, bus])];

describe("a row's role comes from the fleet cell alone", () => {
  test("a leader leaves it blank and its haulers name it", async () => {
    const preview = await validate(
      fleetRows(
        digger1.code,
        [hauler1.code, hauler2.code],
        miningName,
        busUnit.code
      )
    );
    expect(preview.errorCount).toBe(0);
    expect(preview.newCount).toBe(1);
    expect(preview.rows[0]).toMatchObject({
      kind: "new",
      leader: digger1.code,
      area: miningName,
    });
    expect(preview.rows[0]!.units.sort()).toEqual(
      [hauler1.code, hauler2.code].sort()
    );
    expect(preview.rows[0]!.transports).toEqual([busUnit.code]);

    // Nothing written: validation is a reading.
    const fleets = await db
      .select()
      .from(schema.fleets)
      .where(eq(schema.fleets.leaderUnitId, digger1.id));
    expect(fleets).toEqual([]);
  });

  test("blank and unnamed is a support unit, not an orphan", async () => {
    const preview = await validate([
      ...fleetRows(digger1.code, [hauler1.code]),
      [hauler3.code, `${tag} DISPOSAL`, null, busUnit.code],
    ]);
    expect(preview.errorCount).toBe(0);
    expect(preview.supportCount).toBe(1);
    expect(preview.support[0]).toMatchObject({
      unit: hauler3.code,
      area: `${tag} DISPOSAL`,
      transport: busUnit.code,
      breakdown: false,
    });
  });

  test("a leader with no row of its own is refused", async () => {
    // The file cannot say where that formation works or what it rides, and
    // inventing either would put a machine somewhere nobody wrote down.
    const preview = await validate([
      [hauler1.code, miningName, digger3.code, null],
    ]);
    expect(preview.errorCount).toBe(1);
    expect(preview.errors[0]!.issue).toContain("tidak punya barisnya sendiri");
  });

  test("a unit cannot lead one formation and haul for another", async () => {
    const preview = await validate([
      ...fleetRows(digger1.code, [hauler1.code]),
      // digger2 leads, and is also listed as one of digger1's haulers.
      [digger2.code, miningName, digger1.code, null],
      [hauler2.code, miningName, digger2.code, null],
    ]);
    expect(preview.errorCount).toBeGreaterThan(0);
    expect(preview.errors.some((e) => e.nik === digger2.code)).toBe(true);
  });

  test("a unit listed twice is refused where it repeats", async () => {
    const preview = await validate([
      ...fleetRows(digger1.code, [hauler1.code]),
      [hauler1.code, miningName, digger1.code, null],
    ]);
    expect(preview.errorCount).toBe(1);
    expect(preview.errors[0]!.issue).toContain("hanya boleh muncul sekali");
  });
});

/* ------------------------------------------------------------- size */

describe("a formation holds at most twenty haulers", () => {
  /** A leader of its own and `n` haulers, so no other test's units move. */
  async function formation(n: number) {
    const leader = await makeUnit(`ZZFX7${uid()}`, unitTypeId, unitRefs);
    const haulers = await Promise.all(
      Array.from({ length: n }, (_, i) =>
        makeUnit(`ZZFT7${i}${uid()}`, unitTypeId, unitRefs)
      )
    );
    return fleetRows(
      leader.code,
      haulers.map((h) => h.code)
    );
  }

  test("twenty haulers and their leader are accepted", async () => {
    const preview = await validate(await formation(20));
    expect(preview.errorCount).toBe(0);
    expect(preview.rows[0]!.units).toHaveLength(20);
  });

  test("a twenty-first hauler is refused with the count and the limit", async () => {
    const preview = await validate(await formation(21));
    expect(preview.errorCount).toBe(1);
    expect(preview.errors[0]!.issue).toBe(
      "Fleet ini punya 21 anggota, batasnya 20"
    );
  });
});

/* ------------------------------------------------------------- area */

describe("one formation cannot span two areas", () => {
  test("a member in a different area is named, with both areas", async () => {
    const preview = await validate([
      [digger1.code, miningName, null, null],
      [hauler1.code, miningName, digger1.code, null],
      [hauler2.code, `${tag} LAIN`, digger1.code, null],
    ]);
    expect(preview.errorCount).toBe(1);
    expect(preview.errors[0]!.nik).toBe(hauler2.code);
    expect(preview.errors[0]!.issue).toContain(miningName);
  });

  test("support units may each work somewhere different", async () => {
    // They are not one formation — which is exactly why the rule above does
    // not reach them.
    const preview = await validate([
      [hauler1.code, `${tag} A`, null, null],
      [hauler2.code, `${tag} B`, null, null],
    ]);
    expect(preview.errorCount).toBe(0);
    expect(preview.supportCount).toBe(2);
  });
});

/* ------------------------------------------------------------- breakdown */

describe("BREAKDOWN in the area cell is a status", () => {
  test("both spellings are read, and the word is not kept as a place", async () => {
    const preview = await validate([
      [hauler1.code, "BREAKDOWN", null, null],
      [hauler2.code, "BREAK DOWN", null, null],
    ]);
    expect(preview.errorCount).toBe(0);
    expect(preview.breakdownCount).toBe(2);
    for (const row of preview.support) {
      expect(row.breakdown).toBe(true);
      // "BREAKDOWN" is not a location, so it is not recorded as one.
      expect(row.area).toBeNull();
    }
  });

  test("a broken unit cannot also be hauling for someone", async () => {
    const preview = await validate([
      ...fleetRows(digger1.code, [hauler1.code]),
      [hauler2.code, "BREAKDOWN", digger1.code, null],
    ]);
    expect(preview.errorCount).toBeGreaterThan(0);
    expect(preview.errors.some((e) => e.nik === hauler2.code)).toBe(true);
  });
});

/* ------------------------------------ trucks left behind a broken digger */

/*
 * Until 2026-09-15 a blank area on a row naming a broken digger parked the
 * truck as standby. The owner reversed it: a digger going down is the admin's
 * cue to seat its trucks in another formation in the same file. A truck still
 * naming the broken digger is an unfinished file, and the import refuses it.
 */
describe("a truck left behind a broken digger is refused", () => {
  test("each such truck is an error naming the digger, and nothing parks", async () => {
    const preview = await validate([
      [digger1.code, "BREAKDOWN", null, null],
      [hauler1.code, null, digger1.code, null],
      [hauler2.code, null, digger1.code, null],
    ]);
    expect(preview.errorCount).toBe(2);
    expect(preview.errors.map((e) => e.nik)).toEqual([
      hauler1.code,
      hauler2.code,
    ]);
    expect(preview.errors[0]!.issue).toBe(
      `Fleet ${digger1.code} breakdown — pindahkan ${hauler1.code} ke fleet lain`
    );
    expect(preview.standbyCount).toBe(0);
  });

  test("the trucks seated in another formation instead are accepted", async () => {
    const preview = await validate([
      [digger1.code, "BREAKDOWN", null, null],
      ...fleetRows(digger2.code, [hauler1.code, hauler2.code]),
    ]);
    expect(preview.errorCount).toBe(0);
    expect(preview.breakdownCount).toBe(1);
    expect(preview.rows).toHaveLength(1);
  });
});

/* ---------------------------------------------------- STANDBY in the area */

/*
 * The second status the area cell carries (owner, 2026-09-15). Unlike
 * BREAKDOWN it takes nothing away: the formation stands, its members haul for
 * it, and allocation crews it. Every other text is a work area.
 */
describe("an area reading STANDBY", () => {
  test("keeps the formation and lists every unit it marks", async () => {
    const preview = await validate(
      fleetRows(digger1.code, [hauler1.code, hauler2.code], "STANDBY")
    );
    expect(preview.errorCount).toBe(0);
    expect(preview.rows).toHaveLength(1);
    expect(preview.standbyCount).toBe(3);
    expect(preview.standby.map((u) => u.unit)).toEqual([
      digger1.code,
      hauler1.code,
      hauler2.code,
    ]);
  });

  test("any other text, the yard's old STBY TUNGGU INFO included, is a place", async () => {
    const preview = await validate(
      fleetRows(digger1.code, [hauler1.code], "STBY TUNGGU INFO")
    );
    expect(preview.errorCount).toBe(0);
    expect(preview.standbyCount).toBe(0);
  });

  test("the digger must actually be broken in this same file", async () => {
    const preview = await validate([
      [digger1.code, miningName, null, null],
      [hauler1.code, null, digger1.code, null],
    ]);
    expect(preview.errorCount).toBe(1);
    expect(preview.standbyCount).toBe(0);
    const [error] = preview.errors;
    expect(error!.nik).toBe(hauler1.code);
    // The area it does claim is quoted, so the reader can see what to fix.
    expect(error!.issue).toContain(miningName);
  });

  test("a blank area naming no formation is still a blank area", async () => {
    /* Nothing to check it against, and "forgot the column" is the far more
       common reading of a row that says neither where nor for whom. */
    const preview = await validate([[hauler1.code, null, null, null]]);
    expect(preview.errorCount).toBe(1);
    expect(preview.errors[0]!.issue).toContain("area kosong");
    expect(preview.standbyCount).toBe(0);
  });

  test("a broken digger may not also keep members that name an area", async () => {
    const preview = await validate([
      [digger1.code, "BREAKDOWN", null, null],
      [hauler1.code, null, digger1.code, null],
      [hauler2.code, miningName, digger1.code, null],
    ]);
    expect(preview.errorCount).toBeGreaterThan(0);
    expect(preview.errors.some((e) => e.issue.includes("breakdown"))).toBe(
      true
    );
  });
});

/* ------------------------------------------------------------- transport */

describe("the transport cell", () => {
  test("finds one vehicle through three spellings", async () => {
    /* The file writes the same bus as "UDBU 09", "UDBU09" and "UD-BU09".
       Refusing two of the three would be reading the punctuation. */
    const spaced = busUnit.code.replace(/^(.{3})/, "$1 ");
    const preview = await validate(
      fleetRows(digger1.code, [hauler1.code], miningName, spaced)
    );
    expect(preview.errorCount).toBe(0);
    expect(preview.rows[0]!.transports).toEqual([busUnit.code]);
  });

  test("a manhaul truck is transport too, not only a bus", async () => {
    const preview = await validate(
      fleetRows(digger1.code, [hauler1.code], miningName, manhaulUnit.code)
    );
    expect(preview.errorCount).toBe(0);
    expect(preview.rows[0]!.transports).toEqual([manhaulUnit.code]);
  });

  test("an unknown vehicle and a non-vehicle each refuse by row", async () => {
    const preview = await validate([
      [digger1.code, miningName, null, "ZZNOBUS9"],
      [hauler1.code, miningName, digger1.code, hauler2.code],
    ]);
    /* The leader's row failing takes its formation with it, so there is a
       third error about the formation having no leader row — the two the test
       is about are named rather than counted. */
    expect(
      preview.errors.some((e) => e.issue.includes("tidak ada di master"))
    ).toBe(true);
    expect(preview.errors.some((e) => e.issue.includes("bukan"))).toBe(true);
  });

  test("two units of one formation may ride different vehicles", async () => {
    const preview = await validate([
      [digger1.code, miningName, null, busUnit.code],
      [hauler1.code, miningName, digger1.code, manhaulUnit.code],
    ]);
    expect(preview.errorCount).toBe(0);
    expect(preview.rows[0]!.transports.sort()).toEqual(
      [busUnit.code, manhaulUnit.code].sort()
    );
  });
});

/* ------------------------------------------------------------- inactive */

/**
 * A unit switched off in master takes no part in the day, so the file may not
 * seat it, crew it as support or hand it out as a ride (2026-10-09). The PLAN
 * import is the exception and keeps admitting it — it is not this route.
 */
describe("an inactive unit is refused", () => {
  async function whileInactive(ids: string[], run: () => Promise<void>) {
    await db
      .update(schema.units)
      .set({ active: false })
      .where(inArray(schema.units.id, ids));
    try {
      await run();
    } finally {
      await db
        .update(schema.units)
        .set({ active: true })
        .where(inArray(schema.units.id, ids));
    }
  }

  test("an inactive leader is named on its own row, and only there", async () => {
    await whileInactive([digger2.id], async () => {
      const preview = await validate(fleetRows(digger2.code, [hauler1.code]));
      /* The row stays recognised, so its formation does not also report a
         missing leader row or a hauler naming nobody. */
      expect(preview.errorCount).toBe(1);
      expect(preview.errors[0]).toMatchObject({
        nik: digger2.code,
        issue: `Unit ${digger2.code} nonaktif`,
      });
    });
  });

  test("an inactive member is named on its own row", async () => {
    await whileInactive([hauler2.id], async () => {
      const preview = await validate(
        fleetRows(digger1.code, [hauler1.code, hauler2.code])
      );
      expect(preview.errorCount).toBe(1);
      expect(preview.errors[0]).toMatchObject({
        nik: hauler2.code,
        issue: `Unit ${hauler2.code} nonaktif`,
      });
    });
  });

  test("an inactive unit cannot be crewed as support", async () => {
    await whileInactive([hauler3.id], async () => {
      const preview = await validate([
        ...fleetRows(digger1.code, [hauler1.code]),
        [hauler3.code, `${tag} DISPOSAL`, null, null],
      ]);
      expect(preview.errorCount).toBe(1);
      expect(preview.errors[0]!.issue).toBe(`Unit ${hauler3.code} nonaktif`);
    });
  });

  test("an inactive vehicle is refused as a unit's ride", async () => {
    await whileInactive([busUnit.id], async () => {
      const preview = await validate([
        [digger1.code, miningName, null, null],
        [hauler1.code, miningName, digger1.code, busUnit.code],
      ]);
      expect(preview.errorCount).toBe(1);
      expect(preview.errors[0]).toMatchObject({
        nik: hauler1.code,
        emp: busUnit.code,
        issue: `Transport ${busUnit.code} nonaktif`,
      });
    });
  });

  test("an inactive vehicle is refused as the spare pool's ride", async () => {
    await whileInactive([busUnit.id], async () => {
      const preview = await validate([
        ...fleetRows(digger1.code, [hauler1.code]),
        ["SPARE", `${tag} PARKIRAN`, "SPARE", busUnit.code],
      ]);
      expect(preview.errorCount).toBe(1);
      expect(preview.errors[0]!.issue).toBe(
        `Transport ${busUnit.code} nonaktif`
      );
    });
  });

  test("a retired twin spelling does not shadow the active vehicle", async () => {
    // Same punctuation-free key as busUnit, switched off in master.
    const twin = await makeUnit(
      busUnit.code.replace(/^ZZ/, "ZZ-"),
      busTypeId,
      unitRefs
    );
    try {
      await whileInactive([twin.id], async () => {
        const preview = await validate([
          [digger1.code, miningName, null, null],
          [hauler1.code, miningName, digger1.code, busUnit.code],
        ]);
        expect(preview.errorCount).toBe(0);
        expect(preview.rows[0]!.transports).toEqual([busUnit.code]);
      });
    } finally {
      /* Retired for good. `whileInactive` switches it back on, and two active
         units on one key leave the import to pick whichever Postgres returns
         first, which put this twin on every later test's bus. */
      await db
        .update(schema.units)
        .set({ active: false })
        .where(eq(schema.units.id, twin.id));
    }
  });

  test("a file naming an inactive unit commits nothing", async () => {
    await whileInactive([hauler2.id], async () => {
      const response = await postForm(
        "/fleets/import/commit",
        admin.cookie,
        form(await file(fleetRows(digger2.code, [hauler2.code])))
      );
      expect(response.status).toBe(422);
      const fleets = await db
        .select()
        .from(schema.fleets)
        .where(eq(schema.fleets.leaderUnitId, digger2.id));
      expect(fleets).toEqual([]);
    });
  });
});

/* ------------------------------------------------------------- commit */

describe("the commit writes the unit facts, not just the formation", () => {
  test("view may not import", async () => {
    const response = await postForm(
      "/fleets/import/commit",
      viewer.cookie,
      form(await file(fleetRows(digger1.code, [hauler1.code])))
    );
    expect(response.status).toBe(403);
  });

  test("a file with errors does not write a single row", async () => {
    const response = await postForm(
      "/fleets/import/commit",
      admin.cookie,
      form(
        await file([
          ...fleetRows(digger1.code, [hauler1.code]),
          ["ZZNOPE99", miningName, null, null],
        ])
      )
    );
    expect(response.status).toBe(422);
    const fleets = await db
      .select()
      .from(schema.fleets)
      .where(eq(schema.fleets.leaderUnitId, digger1.id));
    expect(fleets).toEqual([]);
  });

  test("area and transport land on every unit, support included", async () => {
    const response = await postForm(
      "/fleets/import/commit",
      admin.cookie,
      form(
        await file([
          ...fleetRows(
            digger1.code,
            [hauler1.code, hauler2.code],
            miningName,
            busUnit.code
          ),
          [hauler3.code, `${tag} DISPOSAL`, null, manhaulUnit.code],
          [hauler4.code, "BREAKDOWN", null, null],
        ])
      )
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ created: 1, support: 1 });

    const rows = await db
      .select({
        code: schema.units.code,
        workArea: schema.units.workArea,
        transportUnitId: schema.units.transportUnitId,
        fleetSupport: schema.units.fleetSupport,
        breakdown: schema.units.breakdown,
      })
      .from(schema.units)
      .where(
        inArray(schema.units.id, [
          digger1.id,
          hauler1.id,
          hauler3.id,
          hauler4.id,
        ])
      );
    const by = new Map(rows.map((r) => [r.code, r]));

    // The formation: its leader's area, on every member, with its ride.
    expect(by.get(digger1.code)).toMatchObject({
      workArea: miningName,
      transportUnitId: busUnit.id,
      fleetSupport: false,
    });
    expect(by.get(hauler1.code)).toMatchObject({
      workArea: miningName,
      transportUnitId: busUnit.id,
    });
    // The support unit: crewed, in no formation.
    expect(by.get(hauler3.code)).toMatchObject({
      workArea: `${tag} DISPOSAL`,
      transportUnitId: manhaulUnit.id,
      fleetSupport: true,
    });
    // The broken one: not crewed, and "BREAKDOWN" kept as a status only.
    expect(by.get(hauler4.code)).toMatchObject({
      breakdown: true,
      workArea: null,
      fleetSupport: false,
    });
  });

  test("a repaired unit rejoining a formation stops being broken down", async () => {
    // Morning: the machine is down, so the file reports a status where a place
    // would go and it takes no part in the shift.
    const morning = await postForm(
      "/fleets/import/commit",
      admin.cookie,
      form(
        await file([
          ...fleetRows(digger1.code, [hauler1.code]),
          [hauler4.code, "BREAKDOWN", null, null],
        ])
      )
    );
    expect(morning.status).toBe(200);

    const [down] = await db
      .select({ breakdown: schema.units.breakdown })
      .from(schema.units)
      .where(eq(schema.units.id, hauler4.id));
    expect(down!.breakdown).toBe(true);

    // Night: it is fixed and the file seats it in a formation. The flag has to
    // come down with it — the file names a place now, and until 2026-09-05 only
    // support rows could clear it, which left the unit listed under its fleet
    // and excluded from the board, because allocation drops broken machines.
    const night = await postForm(
      "/fleets/import/commit",
      admin.cookie,
      form(await file(fleetRows(digger1.code, [hauler1.code, hauler4.code])))
    );
    expect(night.status).toBe(200);

    const [back] = await db
      .select({
        breakdown: schema.units.breakdown,
        workArea: schema.units.workArea,
        fleetSupport: schema.units.fleetSupport,
      })
      .from(schema.units)
      .where(eq(schema.units.id, hauler4.id));
    expect(back).toMatchObject({
      breakdown: false,
      workArea: miningName,
      fleetSupport: false,
    });
  });

  test("a file leaving trucks behind a broken digger writes nothing", async () => {
    // Morning: the formation works, so it exists as a formation.
    const morning = await postForm(
      "/fleets/import/commit",
      admin.cookie,
      form(await file(fleetRows(digger1.code, [hauler1.code], miningName)))
    );
    expect(morning.status).toBe(200);

    /* Night: the digger is down, and the admin forgot to seat its truck
       somewhere else. Refused whole — half a night's file would leave the
       digger broken and its truck still hauling for it. */
    const night = await postForm(
      "/fleets/import/commit",
      admin.cookie,
      form(
        await file([
          [digger1.code, "BREAKDOWN", null, null],
          [hauler1.code, null, digger1.code, null],
        ])
      )
    );
    expect(night.status).toBe(422);
    expect(await night.json()).toMatchObject({ code: "validation_failed" });

    const [truck] = await db
      .select({
        standby: schema.units.standby,
        workArea: schema.units.workArea,
      })
      .from(schema.units)
      .where(eq(schema.units.id, hauler1.id));
    expect(truck).toMatchObject({ standby: false, workArea: miningName });

    const [digger] = await db
      .select({ breakdown: schema.units.breakdown })
      .from(schema.units)
      .where(eq(schema.units.id, digger1.id));
    expect(digger).toMatchObject({ breakdown: false });

    const held = await db
      .select({ id: schema.fleets.id })
      .from(schema.fleets)
      .where(eq(schema.fleets.leaderUnitId, digger1.id));
    expect(held).toHaveLength(1);
  });

  test("seating a formation clears a standby and a breakdown left on it", async () => {
    /* The flag has to come down the same way `breakdown` does. Allocation
       skips standby units, so a truck left parked would go on being skipped
       with nothing reporting it — the board would simply not mention it.

       The import no longer parks anything (2026-09-15), but flags set before
       that, or from Unit Status, still have to be cleared by the next file. */
    await db
      .update(schema.units)
      .set({ standby: true, breakdown: false, workArea: null })
      .where(inArray(schema.units.id, [hauler1.id, hauler2.id]));
    await db
      .update(schema.units)
      .set({ breakdown: true, standby: false, workArea: null })
      .where(eq(schema.units.id, digger1.id));
    await db
      .delete(schema.fleets)
      .where(eq(schema.fleets.leaderUnitId, digger1.id));

    /* Night: the digger works again, and the file says so the ordinary way —
       it seats the formation. Nothing in the file mentions the morning. */
    const fixed = await postForm(
      "/fleets/import/commit",
      admin.cookie,
      form(
        await file(
          fleetRows(digger1.code, [hauler1.code, hauler2.code], miningName)
        )
      )
    );
    expect(fixed.status).toBe(200);

    /* Both halves of the morning have to come undone: the trucks stop
       standing by and the digger stops being broken. Asserted together
       because seating a formation is one act — a file that cleared the crew
       but left the leader broken would put the whole formation back on the
       screen and still keep it off the board. */
    const after = await db
      .select({
        id: schema.units.id,
        standby: schema.units.standby,
        breakdown: schema.units.breakdown,
        workArea: schema.units.workArea,
      })
      .from(schema.units)
      .where(inArray(schema.units.id, [digger1.id, hauler1.id, hauler2.id]));
    expect(after).toHaveLength(3);
    for (const unit of after)
      expect(unit).toMatchObject({
        standby: false,
        breakdown: false,
        workArea: miningName,
      });

    // And the formation exists again, rather than the trucks merely being free.
    const [fleet] = await db
      .select({ id: schema.fleets.id })
      .from(schema.fleets)
      .where(eq(schema.fleets.leaderUnitId, digger1.id));
    expect(fleet).toBeDefined();
  });

  test("STANDBY sets the flag and keeps the formation, area and ride", async () => {
    const parked = await postForm(
      "/fleets/import/commit",
      admin.cookie,
      form(
        await file(
          fleetRows(digger1.code, [hauler1.code], "STANDBY", busUnit.code)
        )
      )
    );
    expect(parked.status).toBe(200);
    expect(await parked.json()).toMatchObject({ standby: 2 });

    const flagged = await db
      .select({
        standby: schema.units.standby,
        breakdown: schema.units.breakdown,
        workArea: schema.units.workArea,
        transportUnitId: schema.units.transportUnitId,
      })
      .from(schema.units)
      .where(inArray(schema.units.id, [digger1.id, hauler1.id]));
    expect(flagged).toHaveLength(2);
    for (const unit of flagged)
      expect(unit).toMatchObject({
        standby: true,
        breakdown: false,
        workArea: "STANDBY",
        transportUnitId: busUnit.id,
      });

    const [fleet] = await db
      .select({ id: schema.fleets.id })
      .from(schema.fleets)
      .where(eq(schema.fleets.leaderUnitId, digger1.id));
    expect(fleet).toBeDefined();

    // The next file that writes a place clears it.
    const working = await postForm(
      "/fleets/import/commit",
      admin.cookie,
      form(await file(fleetRows(digger1.code, [hauler1.code], miningName)))
    );
    expect(working.status).toBe(200);
    const cleared = await db
      .select({ standby: schema.units.standby })
      .from(schema.units)
      .where(inArray(schema.units.id, [digger1.id, hauler1.id]));
    expect(cleared).toEqual([{ standby: false }, { standby: false }]);
  });

  test("a re-upload updates in place and moves a hauler between formations", async () => {
    const first = await postForm(
      "/fleets/import/commit",
      admin.cookie,
      form(
        await file([
          ...fleetRows(digger1.code, [hauler1.code, hauler2.code]),
          ...fleetRows(digger2.code, [hauler3.code]),
        ])
      )
    );
    expect(first.status).toBe(200);

    // hauler2 moves from digger1 to digger2 — two formations trading a unit
    // inside one upload, which the unique index would refuse mid-write.
    const second = await postForm(
      "/fleets/import/commit",
      admin.cookie,
      form(
        await file([
          ...fleetRows(digger1.code, [hauler1.code]),
          ...fleetRows(digger2.code, [hauler3.code, hauler2.code]),
        ])
      )
    );
    expect(second.status).toBe(200);
    expect(await second.json()).toMatchObject({ created: 0, updated: 2 });

    const [moved] = await db
      .select({ fleetId: schema.fleetUnits.fleetId })
      .from(schema.fleetUnits)
      .where(eq(schema.fleetUnits.unitId, hauler2.id));
    const [target] = await db
      .select({ id: schema.fleets.id })
      .from(schema.fleets)
      .where(eq(schema.fleets.leaderUnitId, digger2.id));
    expect(moved?.fleetId).toBe(target!.id);
  });

  test("a formation the file never names is disbanded, and listed first", async () => {
    await postForm(
      "/fleets/import/commit",
      admin.cookie,
      form(
        await file([
          ...fleetRows(digger1.code, [hauler1.code]),
          ...fleetRows(digger2.code, [hauler2.code]),
        ])
      )
    );

    // The next file drops digger2 entirely.
    const next = await file(fleetRows(digger1.code, [hauler1.code]));
    const preview = (await (
      await postForm("/fleets/import/validate", admin.cookie, form(next))
    ).json()) as FleetImportPreview;
    /* Named before it happens, which is the whole bargain: the file is the
       yard for one day, so absent does mean gone — and a wrong file says the
       same thing. */
    expect(preview.disband).toContain(digger2.code);
    expect(preview.released).toContain(hauler2.code);

    const commit = await postForm(
      "/fleets/import/commit",
      admin.cookie,
      form(await file(fleetRows(digger1.code, [hauler1.code])))
    );
    expect(commit.status).toBe(200);

    const gone = await db
      .select()
      .from(schema.fleets)
      .where(eq(schema.fleets.leaderUnitId, digger2.id));
    expect(gone).toEqual([]);

    // And the hauler it held stops taking part rather than lingering.
    const [released] = await db
      .select({
        workArea: schema.units.workArea,
        fleetSupport: schema.units.fleetSupport,
      })
      .from(schema.units)
      .where(eq(schema.units.id, hauler2.id));
    expect(released).toMatchObject({ workArea: null, fleetSupport: false });
  });

  test("a support unit the next file drops is released, not left behind", async () => {
    const first = await postForm(
      "/fleets/import/commit",
      admin.cookie,
      form(
        await file([
          ...fleetRows(digger1.code, [hauler1.code]),
          [hauler3.code, `${tag} DISPOSAL`, null, busUnit.code],
        ])
      )
    );
    expect(first.status).toBe(200);

    // The next day's file says nothing about hauler3 at all.
    const preview = await validate(fleetRows(digger1.code, [hauler1.code]));
    expect(preview.released).toContain(hauler3.code);

    const second = await postForm(
      "/fleets/import/commit",
      admin.cookie,
      form(await file(fleetRows(digger1.code, [hauler1.code])))
    );
    expect(second.status).toBe(200);

    const [row] = await db
      .select({
        fleetSupport: schema.units.fleetSupport,
        workArea: schema.units.workArea,
        transportUnitId: schema.units.transportUnitId,
      })
      .from(schema.units)
      .where(eq(schema.units.id, hauler3.id));
    /* Cleared outright rather than merely un-flagged: a machine nobody named
       today is not working anywhere, and a leftover area is what had the Unit
       Status screen naming a pit the unit had been pulled out of. */
    expect(row).toMatchObject({
      fleetSupport: false,
      workArea: null,
      transportUnitId: null,
    });
  });

  test("an area left behind by a hand-disbanded fleet is swept too", async () => {
    /*
     * Wider than allocation scope on purpose. Deleting a formation takes its
     * units out of allocation, but before 2026-09-04 nothing held their work
     * area — 245 units on the owner's site carried one while belonging to
     * nothing. The daily file is what knows they are no longer working.
     */
    await db
      .update(schema.units)
      .set({ workArea: `${tag} SISA` })
      .where(eq(schema.units.id, hauler4.id));

    const preview = await validate(fleetRows(digger1.code, [hauler1.code]));
    expect(preview.released).toContain(hauler4.code);

    const commit = await postForm(
      "/fleets/import/commit",
      admin.cookie,
      form(await file(fleetRows(digger1.code, [hauler1.code])))
    );
    expect(commit.status).toBe(200);

    const [row] = await db
      .select({ workArea: schema.units.workArea })
      .from(schema.units)
      .where(eq(schema.units.id, hauler4.id));
    expect(row?.workArea).toBeNull();
  });

  test("nothing outside the file can conflict with it any more", async () => {
    /*
     * Worth pinning because it used to be the opposite. When a file described
     * a few formations, a hauler held by one it did not mention was a genuine
     * conflict and the import refused it. The file is now the whole yard for
     * one day, so every existing formation is either rewritten by it or
     * disbanded by it — there is no "outside" left to conflict with, and a
     * hauler may move anywhere the file says.
     */
    const [outsider] = await db
      .insert(schema.fleets)
      .values({ leaderUnitId: digger3.id })
      .returning({ id: schema.fleets.id });
    made.fleets.push(outsider!.id);
    await db
      .insert(schema.fleetUnits)
      .values({ fleetId: outsider!.id, unitId: hauler4.id });

    const preview = await validate(
      fleetRows(digger1.code, [hauler1.code, hauler4.code])
    );
    expect(preview.errorCount).toBe(0);
    // The formation that held it is named as disbanded instead of refusing.
    expect(preview.disband).toContain(digger3.code);
  });
});

/* ------------------------------------------------------- the spare pool's ride */

/*
 * `SPARE | PARKIRAN KASTURI | SPARE | RBU26` (owner, 2026-09-15): the bus
 * every slip reading UNIT SPARE prints. At most two, one area between them.
 */
describe("SPARE rows", () => {
  const AREA = `${tag} PARKIRAN`;

  test("two buses in one area are read, and do not count as a unit twice", async () => {
    const preview = await validate([
      ...fleetRows(digger1.code, [hauler1.code]),
      ["SPARE", AREA, "SPARE", busUnit.code],
      ["SPARE", AREA, "SPARE", manhaulUnit.code],
    ]);
    expect(preview.errorCount).toBe(0);
    expect(preview.spare).toEqual([
      { row: 4, transport: busUnit.code, area: AREA },
      { row: 5, transport: manhaulUnit.code, area: AREA },
    ]);
  });

  test("the fleet cell must read SPARE too", async () => {
    const preview = await validate([
      ["SPARE", AREA, digger1.code, busUnit.code],
    ]);
    expect(preview.errors.map((e) => e.issue)).toContain(
      "Baris SPARE harus mengisi kolom fleet dengan SPARE"
    );
    expect(preview.spare).toEqual([]);
  });

  test("the bus must be a transport unit", async () => {
    const preview = await validate([["SPARE", AREA, "SPARE", digger1.code]]);
    expect(preview.errorCount).toBe(1);
    expect(preview.errors[0]!.issue).toContain(digger1.code);
  });

  test("a third row is refused", async () => {
    const preview = await validate([
      ["SPARE", AREA, "SPARE", busUnit.code],
      ["SPARE", AREA, "SPARE", manhaulUnit.code],
      ["SPARE", AREA, "SPARE", busUnit.code],
    ]);
    expect(
      preview.errors.some((e) => e.issue.includes("paling banyak 2"))
    ).toBe(true);
  });

  /* The owner rules a second area out; guessing one would print the wrong
     place on half the slips. */
  test("a second area is refused", async () => {
    const preview = await validate([
      ["SPARE", AREA, "SPARE", busUnit.code],
      ["SPARE", `${AREA} LAIN`, "SPARE", manhaulUnit.code],
    ]);
    expect(preview.errors.map((e) => e.issue)).toContain(
      "Semua baris SPARE harus menulis area yang sama"
    );
  });

  test("the commit replaces the ride, and a file without SPARE rows clears it", async () => {
    const withSpare = await postForm(
      "/fleets/import/commit",
      admin.cookie,
      form(
        await file([
          ...fleetRows(digger1.code, [hauler1.code], miningName),
          ["SPARE", AREA, "SPARE", manhaulUnit.code],
          ["SPARE", AREA, "SPARE", busUnit.code],
        ])
      )
    );
    expect(withSpare.status).toBe(200);
    expect(await withSpare.json()).toMatchObject({ spare: 2 });

    const stored = await db
      .select({
        transportUnitId: schema.fleetSpareTransports.transportUnitId,
        workArea: schema.fleetSpareTransports.workArea,
        position: schema.fleetSpareTransports.position,
      })
      .from(schema.fleetSpareTransports)
      .orderBy(schema.fleetSpareTransports.position);
    expect(stored).toEqual([
      { transportUnitId: manhaulUnit.id, workArea: AREA, position: 0 },
      { transportUnitId: busUnit.id, workArea: AREA, position: 1 },
    ]);

    const without = await postForm(
      "/fleets/import/commit",
      admin.cookie,
      form(await file(fleetRows(digger1.code, [hauler1.code], miningName)))
    );
    expect(without.status).toBe(200);
    expect(await db.select().from(schema.fleetSpareTransports)).toEqual([]);
  });
});

/* The pinned Fleet Spare entry reads what the import set (2026-09-15). */
describe("the spare ride endpoint", () => {
  test("answers the ride the last import stored, or null", async () => {
    await db.delete(schema.fleetSpareTransports);
    const none = await get("/fleets/spare-ride", admin.cookie);
    expect(none.status).toBe(200);
    expect(await none.json()).toEqual({ ride: null });

    await db
      .insert(schema.fleetSpareTransports)
      .values([
        { transportUnitId: busUnit.id, workArea: `${tag} PONDOK`, position: 0 },
      ]);
    const set = await get("/fleets/spare-ride", admin.cookie);
    expect(await set.json()).toEqual({
      ride: { buses: [busUnit.code], area: `${tag} PONDOK` },
    });
    await db.delete(schema.fleetSpareTransports);
  });
});

/* ------------------------------------------------- the status it leaves */

/*
 * A commit can change a unit's status, and every change is kept as the unit's
 * history, whichever screen made it (#203). Read through Status Unit's own
 * history route, the one its drawer reads.
 */
describe("a status the commit changes is kept in the unit's history", () => {
  async function history(code: string) {
    const response = await get(`/unit-status/${code}/history`, admin.cookie);
    expect(response.status).toBe(200);
    return (await response.json()) as {
      status: string;
      reason: string;
      actorName: string | null;
    }[];
  }

  const commit = async (rows: (string | null)[][]) => {
    const response = await postForm(
      "/fleets/import/commit",
      admin.cookie,
      form(await file(rows))
    );
    expect(response.status).toBe(200);
  };

  test("a support row reading BREAKDOWN records the breakdown", async () => {
    const unit = await makeUnit(`ZZFH1${uid()}`, unitTypeId, unitRefs);

    await commit([
      ...fleetRows(digger1.code, [hauler1.code]),
      [unit.code, "BREAKDOWN", null, null],
    ]);

    expect(await history(unit.code)).toEqual([
      expect.objectContaining({
        status: "breakdown",
        reason: "Import fleet",
        actorName: tag,
      }),
    ]);
  });

  test("seating a broken unit in a formation records it ready again", async () => {
    const unit = await makeUnit(`ZZFH2${uid()}`, unitTypeId, unitRefs);
    await commit([
      ...fleetRows(digger1.code, [hauler1.code]),
      [unit.code, "BREAKDOWN", null, null],
    ]);

    await commit(fleetRows(digger1.code, [hauler1.code, unit.code]));

    expect(await history(unit.code)).toEqual([
      expect.objectContaining({ status: "ready", reason: "Import fleet" }),
      expect.objectContaining({ status: "breakdown", reason: "Import fleet" }),
    ]);
  });

  test("an area reading STANDBY records the standby, and a place ends it", async () => {
    const unit = await makeUnit(`ZZFH3${uid()}`, unitTypeId, unitRefs);

    await commit([
      ...fleetRows(digger1.code, [hauler1.code]),
      [unit.code, "STANDBY", null, null],
    ]);
    await commit([
      ...fleetRows(digger1.code, [hauler1.code]),
      [unit.code, `${tag} DISPOSAL`, null, null],
    ]);

    expect(await history(unit.code)).toEqual([
      expect.objectContaining({ status: "ready", reason: "Import fleet" }),
      expect.objectContaining({ status: "standby", reason: "Import fleet" }),
    ]);
  });

  test("a formation written STANDBY records the standby on every member", async () => {
    const leader = await makeUnit(`ZZFH6${uid()}`, unitTypeId, unitRefs);
    const member = await makeUnit(`ZZFH7${uid()}`, unitTypeId, unitRefs);

    await commit([
      ...fleetRows(digger1.code, [hauler1.code]),
      ...fleetRows(leader.code, [member.code], "STANDBY"),
    ]);

    for (const unit of [leader, member])
      expect(await history(unit.code)).toEqual([
        expect.objectContaining({ status: "standby", reason: "Import fleet" }),
      ]);
  });

  /* The file rewrites the flags of every unit it names; only a change is
     history. */
  test("committing the same file twice records nothing the second time", async () => {
    const unit = await makeUnit(`ZZFH4${uid()}`, unitTypeId, unitRefs);
    const working = await makeUnit(`ZZFH5${uid()}`, unitTypeId, unitRefs);
    const rows = [
      ...fleetRows(digger1.code, [hauler1.code]),
      [unit.code, "BREAKDOWN", null, null],
      [working.code, `${tag} DISPOSAL`, null, null],
    ];

    await commit(rows);
    await commit(rows);

    expect(await history(unit.code)).toHaveLength(1);
    // And a unit the file named but never moved has no history at all.
    expect(await history(working.code)).toEqual([]);
  });
});
