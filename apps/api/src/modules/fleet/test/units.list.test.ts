/**
 * The unit register's API (ADR-0012, ADR-0013): the selection list, the paged
 * list, its search, filters, order and export, and what counts as a change.
 * Needs the dev Postgres and Redis:
 *   bun --env-file=.env test src/modules/fleet/test/units.list.test.ts
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Elysia } from "elysia";
import ExcelJS from "exceljs";
import { readFileSync } from "node:fs";
import { eq, inArray, sql } from "drizzle-orm";

import { createSession, SESSION_COOKIE } from "../../auth/service";
import { db, schema } from "../../../db/index";
import { redis } from "../../../libs/redis";
import { unitWorkbook } from "../../master/service";
import { fleetsRoutes } from "../index";
import { unitStatusRoutes } from "../unit-status";
import { unitsRoutes } from "../units";

const app = new Elysia()
  .use(unitsRoutes)
  .use(unitStatusRoutes)
  .use(fleetsRoutes);

const uid = () => crypto.randomUUID().slice(0, 8);
const tag = `ZZUL${uid().toUpperCase()}`;
const pause = () => new Promise((r) => setTimeout(r, 15));

type Row = { id: string; code: string; active: boolean };
type Page = { rows: Row[]; total: number; page: number; pageSize: number };

const made = {
  users: [] as string[],
  roles: [] as string[],
  units: [] as string[],
  fleets: [] as string[],
  history: [] as string[],
  classes: [] as string[],
  types: [] as string[],
  models: [] as string[],
  brands: [] as string[],
  simper: [] as string[],
  departments: [] as string[],
  companies: [] as string[],
};

let manage = "";
let viewOnly = "";
let noGrant = "";
let classA = { id: "", name: "" };
let classB = { id: "", name: "" };
let typ = { id: "", name: "" };
let mdl = { id: "", name: "" };
let brd = { id: "", name: "" };
let simper = "";
let dept = "";

const send = (method: string, path: string, cookie?: string, body?: unknown) =>
  app.handle(
    new Request(`http://localhost${path}`, {
      method,
      headers: {
        ...(cookie ? { cookie } : {}),
        ...(body ? { "content-type": "application/json" } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    })
  );

const list = async (query: string, cookie = manage) => {
  const res = await send("GET", `/units?${query}`, cookie);
  expect(res.status).toBe(200);
  return (await res.json()) as Page;
};
/** This test's own units, in the order the register lists them. */
const mine = async (extra = "") =>
  (await list(`q=${tag}&pageSize=25${extra ? `&${extra}` : ""}`)).rows.map(
    (r) => r.code
  );

const code = (suffix: string) => `${tag}-${suffix}`;

async function addUnit(
  suffix: string,
  extra: Partial<typeof schema.units.$inferInsert> = {}
) {
  const [row] = await db
    .insert(schema.units)
    .values({
      code: code(suffix),
      classId: classA.id,
      typeId: typ.id,
      modelId: mdl.id,
      brandId: brd.id,
      ...extra,
    })
    .returning({ id: schema.units.id });
  made.units.push(row!.id);
  return row!.id;
}

async function makeUser(grants: string[], mode: "view" | "manage") {
  const [role] = await db
    .insert(schema.roles)
    .values({ slug: `zz-ul-${uid()}`, name: tag, scope: "all" })
    .returning({ id: schema.roles.id });
  made.roles.push(role!.id);
  if (grants.length)
    await db
      .insert(schema.rolePermissions)
      .values(grants.map((menuSlug) => ({ roleId: role!.id, menuSlug, mode })));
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
  return `${SESSION_COOKIE}=${session.id}`;
}

async function named<T extends { id: string }>(
  table: typeof schema.unitClasses,
  bucket: string[],
  name: string
) {
  const [row] = await db
    .insert(table)
    .values({ name })
    .returning({ id: table.id });
  bucket.push(row!.id);
  return { id: row!.id, name } as T & { name: string };
}

beforeAll(async () => {
  if (redis.status === "end") await redis.connect();
  manage = await makeUser(
    ["database-unit", "unit-status", "fleet-setting"],
    "manage"
  );
  viewOnly = await makeUser(["database-unit"], "view");
  noGrant = await makeUser([], "view");

  classA = await named(schema.unitClasses, made.classes, `${tag} KLS A`);
  classB = await named(schema.unitClasses, made.classes, `${tag} KLS B`);
  typ = await named(schema.unitTypes as never, made.types, `${tag} JNS`);
  mdl = await named(schema.unitModels as never, made.models, `${tag} MDL`);
  brd = await named(schema.unitBrands as never, made.brands, `${tag} MRK`);
  const [spc] = await db
    .insert(schema.simperCodes)
    .values({ name: `${tag} SIM` })
    .returning({ id: schema.simperCodes.id });
  simper = spc!.id;
  made.simper.push(simper);
  const [company] = await db
    .insert(schema.companies)
    .values({ name: `${tag} CO`, code: tag.slice(0, 8) })
    .returning({ id: schema.companies.id });
  made.companies.push(company!.id);
  const [department] = await db
    .insert(schema.departments)
    .values({ name: `${tag} DEP`, companyId: company!.id })
    .returning({ id: schema.departments.id });
  dept = department!.id;
  made.departments.push(dept);
});

afterAll(async () => {
  if (made.fleets.length) {
    await db
      .delete(schema.fleetUnits)
      .where(inArray(schema.fleetUnits.fleetId, made.fleets));
    await db
      .delete(schema.fleets)
      .where(inArray(schema.fleets.id, made.fleets));
  }
  if (made.units.length) {
    await db
      .delete(schema.unitStatusHistory)
      .where(inArray(schema.unitStatusHistory.unitId, made.units));
    await db.delete(schema.units).where(inArray(schema.units.id, made.units));
  }
  const drop = async (table: typeof schema.unitClasses, ids: string[]) => {
    if (ids.length) await db.delete(table).where(inArray(table.id, ids));
  };
  await drop(schema.unitClasses, made.classes);
  await drop(schema.unitTypes as never, made.types);
  await drop(schema.unitModels as never, made.models);
  await drop(schema.unitBrands as never, made.brands);
  await drop(schema.simperCodes as never, made.simper);
  await drop(schema.departments as never, made.departments);
  await drop(schema.companies as never, made.companies);
  await drop(schema.users as never, made.users);
  await drop(schema.roles as never, made.roles);
});

describe("GET /units/options", () => {
  test("active units only, slim, unpaged", async () => {
    for (let i = 0; i < 12; i++) await addUnit(`O${i}`);
    await addUnit("OFF", { active: false });

    const res = await send("GET", "/units/options", viewOnly);
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>[];
    const own = body.filter((u) => String(u.code).startsWith(tag));
    expect(own).toHaveLength(12);
    expect(own[0]).toEqual({
      id: expect.any(String),
      code: expect.any(String),
      typeName: typ.name,
      modelName: mdl.name,
      brandName: brd.name,
    });
  });

  test("no session is 401, no grant is 403", async () => {
    expect((await send("GET", "/units/options")).status).toBe(401);
    expect((await send("GET", "/units/options", noGrant)).status).toBe(403);
  });
});

describe("GET /units paging and permissions", () => {
  test("answers { rows, total, page, pageSize } with the default size", async () => {
    const page = await list(`q=${tag}`);
    expect(page.page).toBe(1);
    expect(page.pageSize).toBe(10);
    expect(page.rows).toHaveLength(10);
    expect(page.total).toBe(13);
  });

  test("pages do not overlap and a page past the end is empty with the true total", async () => {
    const one = await list(`q=${tag}&pageSize=5&page=1`);
    const two = await list(`q=${tag}&pageSize=5&page=2`);
    expect(one.rows.map((r) => r.id)).not.toEqual(two.rows.map((r) => r.id));
    expect(one.rows.some((r) => two.rows.map((x) => x.id).includes(r.id))).toBe(
      false
    );
    const past = await list(`q=${tag}&pageSize=5&page=99`);
    expect(past.rows).toEqual([]);
    expect(past.total).toBe(13);
  });

  test("no unbounded mode: a pageSize past 100 is refused", async () => {
    const res = await send("GET", `/units?pageSize=5000`, manage);
    expect(res.status).toBe(422);
  });

  test("no session is 401, no grant is 403", async () => {
    expect((await send("GET", "/units")).status).toBe(401);
    expect((await send("GET", "/units", noGrant)).status).toBe(403);
    expect((await send("GET", "/units/export", noGrant)).status).toBe(403);
  });
});

describe("search and filters", () => {
  const findable = `${tag}FIND`;
  beforeAll(async () => {
    await addUnit("S1", { serial: `${findable}-SN`, ftw: true });
    await addUnit("S2", {
      classId: classB.id,
      simperCodeId: simper,
      departmentId: dept,
      engineBrand: "Cummins Zed",
      description: "ZZ deskripsi uji",
      active: false,
    });
  });

  test("search reaches the code and the serial", async () => {
    expect((await list(`q=${findable}`)).rows.map((r) => r.code)).toEqual([
      code("S1"),
    ]);
    expect((await list(`q=${code("S2")}`)).total).toBe(1);
  });

  test("a catalogue name alone does not match", async () => {
    expect((await list(`q=${encodeURIComponent(classB.name)}`)).total).toBe(0);
    expect((await list(`q=${encodeURIComponent("Cummins Zed")}`)).total).toBe(
      0
    );
  });

  test("class in / notin", async () => {
    expect(await mine(`class=in.${classB.id}`)).toEqual([code("S2")]);
    const notIn = await mine(`class=notin.${classB.id}`);
    expect(notIn).not.toContain(code("S2"));
    expect(notIn).toContain(code("S1"));
  });

  test("type, model and brand in / notin", async () => {
    expect((await mine(`type=in.${typ.id}`)).length).toBe(15);
    expect(await mine(`type=notin.${typ.id}`)).toEqual([]);
    expect((await mine(`model=in.${mdl.id}`)).length).toBe(15);
    expect(await mine(`brand=notin.${brd.id}`)).toEqual([]);
  });

  test("SIMPER code, including empty and notempty", async () => {
    expect(await mine(`simperCode=in.${simper}`)).toEqual([code("S2")]);
    expect(await mine("simperCode=notempty")).toEqual([code("S2")]);
    expect((await mine("simperCode=empty")).length).toBe(14);
  });

  test("department: in, and empty finds the Global units", async () => {
    expect(await mine(`department=in.${dept}`)).toEqual([code("S2")]);
    const global = await mine("department=empty");
    expect(global).toContain(code("S1"));
    expect(global).not.toContain(code("S2"));
    expect(await mine("department=notempty")).toEqual([code("S2")]);
  });

  test("status active / inactive", async () => {
    const inactive = await mine("status=in.inactive");
    expect(inactive.sort()).toEqual([code("OFF"), code("S2")].sort());
    expect(await mine("status=notin.inactive")).not.toContain(code("S2"));
  });

  test("ftw yes / no", async () => {
    expect(await mine("ftw=in.yes")).toEqual([code("S1")]);
    expect(await mine("ftw=in.no")).not.toContain(code("S1"));
  });

  test("engine brand and description text operators", async () => {
    expect(await mine("engineBrand=contains.cummins")).toEqual([code("S2")]);
    expect(await mine("engineBrand=eq.cummins zed")).toEqual([code("S2")]);
    expect(await mine("engineBrand=notcontains.cummins")).not.toContain(
      code("S2")
    );
    expect(await mine("description=contains.deskripsi")).toEqual([code("S2")]);
  });

  test("filters on different fields combine with AND", async () => {
    expect(
      await mine(`class=in.${classB.id}&status=in.inactive&ftw=in.no`)
    ).toEqual([code("S2")]);
    expect(await mine(`class=in.${classB.id}&ftw=in.yes`)).toEqual([]);
  });

  test("malformed and unknown parameters are ignored", async () => {
    const all = await mine();
    expect(await mine("class=in.not-a-uuid")).toEqual(all);
    expect(await mine("status=garbage")).toEqual(all);
    expect(await mine("bogus=in.x")).toEqual(all);
    expect(await mine("ftw=in.maybe")).toEqual(all);
  });

  test("the removed parameters no longer filter", async () => {
    const all = await mine();
    expect(await mine("active=false")).toEqual(all);
    expect(await mine("ftw=true")).toEqual(all);
    expect(await mine(`departmentId=${dept}`)).toEqual(all);
    expect(await mine("departmentId=none")).toEqual(all);
  });
});

describe("order and what counts as a change", () => {
  const fresh = `${tag}ORD`;
  const own = async () =>
    (await list(`q=${fresh}&pageSize=25`)).rows.map((r) => r.code);

  test("create, edit, toggle and import each move a unit to the top; inactive last", async () => {
    const c = (s: string) => `${fresh}-${s}`;
    const create = (s: string) =>
      send("POST", "/units", manage, {
        code: c(s),
        classId: classA.id,
        typeId: typ.id,
        modelId: mdl.id,
        brandId: brd.id,
      });
    for (const s of ["A", "B", "C", "D"]) {
      expect((await create(s)).status).toBe(201);
      await pause();
    }
    const ids = (await list(`q=${fresh}`)).rows.map((r) => r.id);
    made.units.push(...ids);
    expect(await own()).toEqual([c("D"), c("C"), c("B"), c("A")]);

    // Edit A: it jumps to the top.
    await send("PATCH", `/units/${c("A")}`, manage, { serial: "baru" });
    expect(await own()).toEqual([c("A"), c("D"), c("C"), c("B")]);
    await pause();

    // Deactivating B sinks it; reactivating counts as a change.
    await send("PATCH", `/units/${c("B")}`, manage, { active: false });
    expect(await own()).toEqual([c("A"), c("D"), c("C"), c("B")]);
    await pause();
    await send("PATCH", `/units/${c("C")}`, manage, { active: false });
    expect((await own()).slice(-2)).toEqual([c("C"), c("B")]);
    await pause();
    await send("PATCH", `/units/${c("B")}`, manage, { active: true });
    expect(await own()).toEqual([c("B"), c("A"), c("D"), c("C")]);
    await pause();

    // An import that updates D, and one that creates E.
    const existing = (
      code: string,
      serial: string,
      className = classA.name
    ) => ({
      id: "",
      code,
      className,
      typeName: typ.name,
      modelName: mdl.name,
      brandName: brd.name,
      simperCodeName: null,
      departmentId: null,
      departmentName: null,
      serial,
      engineBrand: "",
      description: "",
      ftw: false,
      active: true,
    });
    const file = new File(
      [
        new Uint8Array(
          await unitWorkbook([
            existing(c("D"), "via import"),
            existing(c("E"), ""),
          ])
        ),
      ],
      "units.xlsx"
    );
    const form = new FormData();
    form.set("file", file);
    const res = await app.handle(
      new Request("http://localhost/units/import", {
        method: "POST",
        headers: { cookie: manage },
        body: form,
      })
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ created: 1, updated: 1 });
    const after = await own();
    expect(after.slice(0, 2).sort()).toEqual([c("D"), c("E")]);
    made.units.push(...(await list(`q=${fresh}`)).rows.map((r) => r.id));
    expect(after[after.length - 1]).toBe(c("C"));
  });

  test("a Unit Status change leaves the unit's place unchanged", async () => {
    const before = await own();
    const last = before[before.length - 2]!; // active, not at the top
    const res = await send("POST", `/unit-status/${last}`, manage, {
      status: "breakdown",
      reason: `${tag} uji`,
    });
    expect(res.status).toBe(200);
    expect(await own()).toEqual(before);
  });

  test("a Fleet Setting write leaves the units' places unchanged", async () => {
    const before = await own();
    const [leader, member] = before
      .filter((c) => c !== before[before.length - 1])
      .slice(-2) as [string, string];
    const ids = await db
      .select({ id: schema.units.id, code: schema.units.code })
      .from(schema.units)
      .where(inArray(schema.units.code, [leader, member]));
    const idOf = (c: string) => ids.find((u) => u.code === c)!.id;
    const res = await send("POST", "/fleets", manage, {
      leaderUnitId: idOf(leader),
      unitIds: [idOf(member)],
      workArea: "ZZ AREA UJI",
    });
    expect(res.status).toBe(201);
    made.fleets.push(((await res.json()) as { id: string }).id);
    expect(await own()).toEqual(before);
  });

  test("a unit whose updated_at is the migration backfill orders by created_at", async () => {
    const t = (m: number) => new Date(Date.UTC(2020, 0, 1, 0, m));
    const key = `${tag}-BF`;
    for (const [s, m] of [
      ["1", 1],
      ["2", 3],
      ["3", 2],
    ] as const) {
      const id = await addUnit(`BF${s}`);
      await db
        .update(schema.units)
        .set({ createdAt: t(m), updatedAt: t(m) })
        .where(eq(schema.units.id, id));
    }
    const rows = (await list(`q=${key}&pageSize=25`)).rows.map((r) => r.code);
    expect(rows).toEqual([code("BF2"), code("BF3"), code("BF1")]);
  });
});

/*
 * Status Unit is where a status changes, with a reason kept as history; the
 * register only reports it (#203). A client still sending the old flags is
 * not refused — they just do nothing.
 */
describe("the register does not set a unit's status", () => {
  test("a unit created or edited with status flags stays ready", async () => {
    const code = `${tag}STS`;
    const created = await send("POST", "/units", manage, {
      code,
      classId: classA.id,
      typeId: typ.id,
      modelId: mdl.id,
      brandId: brd.id,
      breakdown: true,
      standby: true,
    });
    expect(created.status).toBe(201);
    const unit = (await created.json()) as {
      id: string;
      breakdown: boolean;
      standby: boolean;
    };
    made.units.push(unit.id);
    expect(unit).toMatchObject({ breakdown: false, standby: false });

    const edited = await send("PATCH", `/units/${code}`, manage, {
      serial: "baru",
      breakdown: true,
      standby: true,
    });
    expect(edited.status).toBe(200);
    expect(await edited.json()).toMatchObject({
      serial: "baru",
      breakdown: false,
      standby: false,
    });
  });
});

describe("GET /units/export", () => {
  test("exports the set the search and filters match", async () => {
    const res = await send(
      "GET",
      `/units/export?q=${tag}FIND&ftw=in.yes`,
      viewOnly
    );
    expect(res.status).toBe(200);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await res.arrayBuffer());
    const ws = wb.worksheets[0]!;
    const codes: string[] = [];
    ws.eachRow((row, n) => {
      if (n > 1) codes.push(String(row.getCell(1).value));
    });
    expect(codes).toEqual([code("S1")]);
  });
});

describe("migration 0075 backfill", () => {
  test("the UPDATE in the migration orders existing units by created_at", async () => {
    const text = readFileSync(
      new URL(
        "../../../../drizzle/0075_minor_marvel_apes.sql",
        import.meta.url
      ),
      "utf8"
    );
    const update = text
      .split("--> statement-breakpoint")
      .map((part) =>
        part
          .split("\n")
          .filter((line) => !line.trim().startsWith("--"))
          .join("\n")
          .trim()
      )
      .find((part) => part.startsWith("UPDATE"));
    expect(update).toBeDefined();

    const rollback = new Error("rollback");
    let ordered: string[] = [];
    // The statement is unscoped (every unit), so it runs in a transaction that
    // is always rolled back and leaves the dev rows as they were.
    await db
      .transaction(async (tx) => {
        const base = new Date("2020-01-01T00:00:00Z").getTime();
        // Created oldest to newest, but updated_at says the opposite, as the
        // column's DEFAULT now() would for rows that existed before it.
        const stamps = [0, 1, 2].map((i) => ({
          created: new Date(base + i * 86_400_000),
          updated: new Date(base + (10 - i) * 86_400_000),
        }));
        for (const [i, at] of stamps.entries())
          await tx.insert(schema.units).values({
            code: code(`M${i}`),
            classId: classA.id,
            typeId: typ.id,
            modelId: mdl.id,
            brandId: brd.id,
            createdAt: at.created,
            updatedAt: at.updated,
          });
        await tx.execute(sql.raw(update!));
        const rows = await tx
          .select({
            code: schema.units.code,
            updatedAt: schema.units.updatedAt,
          })
          .from(schema.units)
          .where(sql`${schema.units.code} like ${`${tag}-M%`}`)
          .orderBy(schema.units.updatedAt);
        ordered = rows.map((r) => r.code);
        expect(rows.map((r) => r.updatedAt.getTime())).toEqual(
          stamps.map((a) => a.created.getTime())
        );
        throw rollback;
      })
      .catch((error) => {
        if (error !== rollback) throw error;
      });
    expect(ordered).toEqual([code("M0"), code("M1"), code("M2")]);
  });
});
