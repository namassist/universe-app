/**
 * Unit status — the derived reading, the flag-rewriting transition, and the
 * location that resolves through fleet membership.
 *
 * Needs the dev Postgres and Redis:
 *   bun --env-file=.env test src/modules/fleet/test/unit-status.test.ts
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Elysia } from "elysia";
import { eq, inArray } from "drizzle-orm";

import { createSession, SESSION_COOKIE } from "../../auth/service";
import { db, schema } from "../../../db/index";
import { redis } from "../../../libs/redis";
import { unitStatusRoutes } from "../unit-status";

const app = new Elysia().use(unitStatusRoutes);

const uid = () => crypto.randomUUID().slice(0, 8);
const tag = `ZZ Uji Status ${uid()}`;

const made = {
  users: [] as string[],
  roles: [] as string[],
  fleets: [] as string[],
  history: [] as string[],
  units: [] as string[],
  catalogueIds: {
    cls: "",
    typ: "",
    mdl: "",
    brd: "",
  },
};

type Signed = { cookie: string; id: string; name: string };
let admin: Signed;
let viewer: Signed;
/** Signed in, with a grant that is not this menu's. */
let stranger: Signed;

let digger = { id: "", code: "" };
let hauler = { id: "", code: "" };
let loner = { id: "", code: "" };
let retired = { id: "", code: "" };

/* ------------------------------------------------------------- fixtures */

async function makeUser(
  mode: "view" | "manage",
  menuSlug = "unit-status"
): Promise<Signed> {
  const [role] = await db
    .insert(schema.roles)
    .values({ slug: `zz-status-${uid()}`, name: tag, scope: "all" })
    .returning({ id: schema.roles.id });
  made.roles.push(role!.id);
  await db
    .insert(schema.rolePermissions)
    .values([{ roleId: role!.id, menuSlug, mode }]);
  const [user] = await db
    .insert(schema.users)
    .values({
      email: `zz-${uid()}@uji.local`,
      name: `${tag} ${mode} ${uid()}`,
      passwordHash: "x",
      roleId: role!.id,
      mustChangePassword: false,
    })
    .returning({ id: schema.users.id, name: schema.users.name });
  made.users.push(user!.id);
  const session = await createSession("user", user!.id, "cookie");
  return {
    cookie: `${SESSION_COOKIE}=${session.id}`,
    id: user!.id,
    name: user!.name,
  };
}

async function makeUnit(
  code: string,
  extra: Partial<{ active: boolean }> = {}
) {
  const { cls, typ, mdl, brd } = made.catalogueIds;
  const [row] = await db
    .insert(schema.units)
    .values({
      code,
      classId: cls,
      typeId: typ,
      modelId: mdl,
      brandId: brd,
      ...extra,
    })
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

type Row = {
  id: string;
  code: string;
  status: "ready" | "standby" | "breakdown";
  location: string | null;
  updatedAt: string | null;
};

async function listRows(): Promise<Row[]> {
  const response = await send("GET", "/unit-status", admin.cookie);
  expect(response.status).toBe(200);
  return (await response.json()) as Row[];
}

const rowOf = (rows: Row[], unit: { code: string }) =>
  rows.find((r) => r.code === unit.code);

beforeAll(async () => {
  // modules/muster/test/scheduler.test.ts disconnects the shared client in its teardown, and bun
  // runs every file in one process.
  if (redis.status === "end") await redis.connect();

  admin = await makeUser("manage");
  viewer = await makeUser("view");
  stranger = await makeUser("view", "database-unit");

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
  made.catalogueIds = {
    cls: cls!.id,
    typ: typ!.id,
    mdl: mdl!.id,
    brd: brd!.id,
  };

  digger = await makeUnit(`ZZSX1${uid()}`);
  hauler = await makeUnit(`ZZSD1${uid()}`);
  loner = await makeUnit(`ZZSL1${uid()}`);
  retired = await makeUnit(`ZZSR1${uid()}`, { active: false });

  const [fleet] = await db
    .insert(schema.fleets)
    .values({ leaderUnitId: digger.id })
    .returning({ id: schema.fleets.id });
  made.fleets.push(fleet!.id);
  await db
    .insert(schema.fleetUnits)
    .values([{ fleetId: fleet!.id, unitId: hauler.id }]);
  /* The area is the unit's own since 2026-09-04, and a formation's members all
     carry the same one — which is what this screen reads back. */
  await db
    .update(schema.units)
    .set({ workArea: `${tag} PIT` })
    .where(inArray(schema.units.id, [digger.id, hauler.id]));
});

afterAll(async () => {
  await listFixtures.remove();
  await filterFixtures.remove();
  await sortFixtures.remove();
  if (made.units.length)
    await db
      .delete(schema.unitStatusHistory)
      .where(inArray(schema.unitStatusHistory.unitId, made.units));
  if (made.fleets.length)
    await db
      .delete(schema.fleets)
      .where(inArray(schema.fleets.id, made.fleets));
  if (made.units.length)
    await db.delete(schema.units).where(inArray(schema.units.id, made.units));
  const { cls, typ, mdl, brd } = made.catalogueIds;
  await db.delete(schema.unitClasses).where(eq(schema.unitClasses.id, cls));
  await db.delete(schema.unitTypes).where(eq(schema.unitTypes.id, typ));
  await db.delete(schema.unitModels).where(eq(schema.unitModels.id, mdl));
  await db.delete(schema.unitBrands).where(eq(schema.unitBrands.id, brd));
  if (made.users.length)
    await db.delete(schema.users).where(inArray(schema.users.id, made.users));
  if (made.roles.length)
    await db.delete(schema.roles).where(inArray(schema.roles.id, made.roles));
});

/* ------------------------------------------------------------- the reading */

describe("the list derives status and reads each unit own location", () => {
  test("a fresh unit is ready, never changed, and carries its own location", async () => {
    const rows = await listRows();

    // Both units of the formation carry the same area, because that is the
    // rule the write enforces; a unit nobody put anywhere has none.
    expect(rowOf(rows, digger)).toMatchObject({
      status: "ready",
      location: `${tag} PIT`,
      updatedAt: null,
    });
    expect(rowOf(rows, hauler)).toMatchObject({ location: `${tag} PIT` });
    // What the phone draws each unit as: its class, type and the type's kind.
    expect(rowOf(rows, digger)).toMatchObject({
      className: expect.any(String),
      typeName: expect.any(String),
      unitKind: expect.stringMatching(/^[a-z]+(-[a-z]+)*$/),
    });
    expect(rowOf(rows, loner)).toMatchObject({
      status: "ready",
      location: null,
    });

    // An inactive unit has no operational status to report.
    expect(rowOf(rows, retired)).toBeUndefined();
  });

  test("breakdown outranks standby however the flags were left", async () => {
    // Both flags set — a state no transition writes, but one legacy data
    // could hold. The reading must still pick the worse answer.
    await db
      .update(schema.units)
      .set({ standby: true, breakdown: true })
      .where(eq(schema.units.id, loner.id));
    const rows = await listRows();
    expect(rowOf(rows, loner)?.status).toBe("breakdown");
  });
});

/* ---------------------------------------------------------- the transition */

describe("a status change rewrites both flags and leaves a trail", () => {
  test("view may read and not write", async () => {
    const response = await send(
      "POST",
      `/unit-status/${hauler.code}`,
      viewer.cookie,
      { status: "breakdown", reason: "x" }
    );
    expect(response.status).toBe(403);
  });

  test("a change requires a reason", async () => {
    const response = await send(
      "POST",
      `/unit-status/${hauler.code}`,
      admin.cookie,
      { status: "breakdown", reason: "   " }
    );
    expect(response.status).toBe(422);
  });

  test("an unknown code is not found", async () => {
    const response = await send(
      "POST",
      `/unit-status/ZZ-NOPE-${uid()}`,
      admin.cookie,
      { status: "ready", reason: "x" }
    );
    expect(response.status).toBe(404);
  });

  test("transitions cannot compound — each writes both flags", async () => {
    const change = (status: string, reason: string) =>
      send("POST", `/unit-status/${loner.code}`, admin.cookie, {
        status,
        reason,
      });

    // The unit enters with both flags set (previous test). breakdown →
    // standby → ready must end with both clear, not with leftovers.
    expect((await change("standby", "menunggu operator")).status).toBe(200);
    let [flags] = await db
      .select({
        standby: schema.units.standby,
        breakdown: schema.units.breakdown,
      })
      .from(schema.units)
      .where(eq(schema.units.id, loner.id));
    expect(flags).toEqual({ standby: true, breakdown: false });

    expect((await change("ready", "operator ditemukan")).status).toBe(200);
    [flags] = await db
      .select({
        standby: schema.units.standby,
        breakdown: schema.units.breakdown,
      })
      .from(schema.units)
      .where(eq(schema.units.id, loner.id));
    expect(flags).toEqual({ standby: false, breakdown: false });

    const rows = await listRows();
    expect(rowOf(rows, loner)?.status).toBe("ready");
    expect(rowOf(rows, loner)?.updatedAt).not.toBeNull();
  });

  test("the history answers newest first, with the reasons", async () => {
    const response = await send(
      "GET",
      `/unit-status/${loner.code}/history`,
      viewer.cookie
    );
    expect(response.status).toBe(200);
    const rows = (await response.json()) as {
      status: string;
      reason: string;
      actorName: string | null;
      createdAt: string;
    }[];
    expect(rows.length).toBe(2);
    expect(rows[0]).toMatchObject({
      status: "ready",
      reason: "operator ditemukan",
      actorName: admin.name,
    });
    expect(rows[1]).toMatchObject({
      status: "standby",
      reason: "menunggu operator",
      actorName: admin.name,
    });
    expect(rows[0]!.createdAt >= rows[1]!.createdAt).toBe(true);
  });

  test("a unit with no history has none, not an error", async () => {
    const response = await send(
      "GET",
      `/unit-status/${digger.code}/history`,
      admin.cookie
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual([]);
  });
});

/* ------------------------------------------------------------ the actor */

describe("each change keeps who made it (#204)", () => {
  async function historyOf(code: string) {
    const response = await send(
      "GET",
      `/unit-status/${code}/history`,
      viewer.cookie
    );
    expect(response.status).toBe(200);
    return (await response.json()) as {
      status: string;
      reason: string;
      actorName: string | null;
    }[];
  }

  test("a change written before actors were kept names nobody", async () => {
    const unit = await makeUnit(`ZZSA1${uid()}`);
    await db
      .insert(schema.unitStatusHistory)
      .values({ unitId: unit.id, status: "breakdown", reason: "lama" });

    expect(await historyOf(unit.code)).toEqual([
      expect.objectContaining({ reason: "lama", actorName: null }),
    ]);
  });

  test("removing the user who made a change keeps the change and their name", async () => {
    const unit = await makeUnit(`ZZSA2${uid()}`);
    const leaver = await makeUser("manage");
    const response = await send(
      "POST",
      `/unit-status/${unit.code}`,
      leaver.cookie,
      {
        status: "breakdown",
        reason: "hidrolik bocor",
      }
    );
    expect(response.status).toBe(200);

    await db.delete(schema.users).where(eq(schema.users.id, leaver.id));

    expect(await historyOf(unit.code)).toEqual([
      expect.objectContaining({
        status: "breakdown",
        reason: "hidrolik bocor",
        actorName: leaver.name,
      }),
    ]);
    /* The user reference is what goes; nothing on the HTTP side exposes it,
       so the row is read for it. */
    const [row] = await db
      .select({ actorUserId: schema.unitStatusHistory.actorUserId })
      .from(schema.unitStatusHistory)
      .where(eq(schema.unitStatusHistory.unitId, unit.id));
    expect(row!.actorUserId).toBeNull();
  });
});

/* --------------------------------------------------------- the refusals */

describe("a status change is refused on the field it is about", () => {
  const change = (code: string, status: string, reason: string) =>
    send("POST", `/unit-status/${code}`, admin.cookie, { status, reason });

  const trail = async (code: string) =>
    (await (
      await send("GET", `/unit-status/${code}/history`, admin.cookie)
    ).json()) as { status: string; reason: string }[];

  test("a blank reason, on `reason`", async () => {
    const unit = await makeUnit(`ZZSC0${uid()}`);
    const response = await change(unit.code, "breakdown", "   ");
    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({
      code: "validation_failed",
      issues: [
        { field: "reason", message: "Alasan perubahan status wajib diisi" },
      ],
    });
    expect(await trail(unit.code)).toEqual([]);
  });

  test("the status the unit already has, on `status`, leaving no trace", async () => {
    const unit = await makeUnit(`ZZSC1${uid()}`);

    // Never changed, so it reads ready.
    const fresh = await change(unit.code, "ready", "masih jalan");
    expect(fresh.status).toBe(422);
    expect(await fresh.json()).toMatchObject({
      code: "status_unchanged",
      field: "status",
    });
    expect(await trail(unit.code)).toEqual([]);

    expect((await change(unit.code, "breakdown", "ban pecah")).status).toBe(
      200
    );
    const again = await change(unit.code, "breakdown", "masih pecah");
    expect(again.status).toBe(422);
    expect(await again.json()).toMatchObject({
      code: "status_unchanged",
      field: "status",
    });
    expect(await trail(unit.code)).toMatchObject([
      { status: "breakdown", reason: "ban pecah" },
    ]);
  });

  test("two saves of one unit at once record one change", async () => {
    const unit = await makeUnit(`ZZSC2${uid()}`);
    const answers = await Promise.all(
      Array.from({ length: 6 }, () => change(unit.code, "standby", "sekaligus"))
    );
    expect(answers.map((a) => a.status).sort()).toEqual([
      200, 422, 422, 422, 422, 422,
    ]);
    expect(await trail(unit.code)).toHaveLength(1);
  });
});

/* --------------------------------------------------------- the one unit */

describe("one unit is read for the history drawer", () => {
  const read = (code: string, cookie = viewer.cookie) =>
    send("GET", `/unit-status/${encodeURIComponent(code)}`, cookie);

  test("an active unit answers its row, as the list shows it", async () => {
    const response = await read(hauler.code);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(
      rowOf(await listRows(), hauler) as Row
    );
  });

  test("a changed unit answers its latest status and when", async () => {
    const row = (await (await read(loner.code)).json()) as Row;
    expect(row).toMatchObject({ code: loner.code, status: "ready" });
    expect(row.updatedAt).not.toBeNull();
  });

  test("a code is read from the path decoded", async () => {
    const odd = await makeUnit(`ZZS/ ?#${uid()}`);
    const response = await read(odd.code);
    expect(await response.json()).toMatchObject({ code: odd.code });
  });

  test("an unknown and an inactive unit are not found", async () => {
    for (const code of [`ZZ-NOPE-${uid()}`, retired.code]) {
      const response = await read(code);
      expect(response.status).toBe(404);
      expect(await response.json()).toMatchObject({ code: "unit_not_found" });
    }
  });

  /* Postgres cannot hold a NUL, so no unit has one in its code: the answer is
     "no such unit", never a 500. It is not stripped, or a write would land on
     the unit the rest of the code names. */
  test("a code with a NUL byte names no unit, on any of the three routes", async () => {
    const path = `/unit-status/${hauler.code}%00`;
    for (const response of [
      await send("GET", path, viewer.cookie),
      await send("GET", `${path}/history`, viewer.cookie),
      await send("POST", path, admin.cookie, {
        status: "breakdown",
        reason: "tidak boleh tercatat",
      }),
    ]) {
      expect(response.status).toBe(404);
      expect(await response.json()).toMatchObject({ code: "unit_not_found" });
    }
  });

  test("it needs the unit-status grant", async () => {
    expect((await read(hauler.code, "")).status).toBe(401);
    expect((await read(hauler.code, stranger.cookie)).status).toBe(403);
  });

  test("the history still answers for an inactive unit", async () => {
    const response = await send(
      "GET",
      `/unit-status/${retired.code}/history`,
      viewer.cookie
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual([]);
  });
});

/* --------------------------------------------------------- the web's list */

type ListPage = {
  rows: (Row & { modelName: string; brandName: string })[];
  total: number;
  page: number;
  pageSize: number;
  ready: number;
  breakdown: number;
  standby: number;
  readAt: string;
};

/**
 * Twelve active units and one inactive under a tag of their own, so a search
 * for the tag holds these rows and nothing the seed or another test left. In
 * the default order: B and D broken down, C standing by, then the nine ready
 * ones by code.
 */
const listFixtures = (() => {
  const L = `ZZSLIST${uid().toUpperCase()}`;
  const code = (suffix: string) => `${L}-${suffix}`;
  const ids = {
    units: [] as string[],
    cls: "",
    typ: "",
    mdl: "",
    brd: "",
  };
  const ready = ["A", "E", "G", "H", "I", "J", "K", "L", "M"];

  return {
    tag: L,
    code,
    ready,
    model: `${L} Hauler 785`,
    brand: `${L} Komatsu`,
    /* Without the tag, so the location search proves it reads the location. */
    area: `Pit Utara ${uid()}`,
    async create() {
      const [cls] = await db
        .insert(schema.unitClasses)
        .values({ name: `${L} CLASS` })
        .returning({ id: schema.unitClasses.id });
      const [typ] = await db
        .insert(schema.unitTypes)
        .values({ name: `${L} TYPE` })
        .returning({ id: schema.unitTypes.id });
      const [mdl] = await db
        .insert(schema.unitModels)
        .values({ name: this.model })
        .returning({ id: schema.unitModels.id });
      const [brd] = await db
        .insert(schema.unitBrands)
        .values({ name: this.brand })
        .returning({ id: schema.unitBrands.id });
      ids.cls = cls!.id;
      ids.typ = typ!.id;
      ids.mdl = mdl!.id;
      ids.brd = brd!.id;

      // Inserted out of order, so the answer's order is the query's own.
      const units: {
        suffix: string;
        breakdown?: boolean;
        standby?: boolean;
        active?: boolean;
        workArea?: string;
      }[] = [
        ...ready.map((suffix) => ({ suffix })).reverse(),
        { suffix: "D", breakdown: true },
        { suffix: "C", standby: true, workArea: this.area },
        { suffix: "F", breakdown: true, active: false },
        // Both flags: reads as breakdown, everywhere the status is used.
        { suffix: "B", breakdown: true, standby: true },
      ];
      for (const { suffix, ...extra } of units) {
        const [row] = await db
          .insert(schema.units)
          .values({
            code: code(suffix),
            classId: ids.cls,
            typeId: ids.typ,
            modelId: ids.mdl,
            brandId: ids.brd,
            ...extra,
          })
          .returning({ id: schema.units.id });
        ids.units.push(row!.id);
      }
    },
    async remove() {
      if (ids.units.length)
        await db
          .delete(schema.units)
          .where(inArray(schema.units.id, ids.units));
      if (!ids.cls) return;
      await db
        .delete(schema.unitClasses)
        .where(eq(schema.unitClasses.id, ids.cls));
      await db.delete(schema.unitTypes).where(eq(schema.unitTypes.id, ids.typ));
      await db
        .delete(schema.unitModels)
        .where(eq(schema.unitModels.id, ids.mdl));
      await db
        .delete(schema.unitBrands)
        .where(eq(schema.unitBrands.id, ids.brd));
    },
  };
})();

async function page(query: string, cookie = viewer.cookie): Promise<ListPage> {
  const response = await send("GET", `/unit-status/list?${query}`, cookie);
  expect(response.status).toBe(200);
  return (await response.json()) as ListPage;
}

/** A page of this block's own units, by their tag. */
const tagged = (extra = "") =>
  page(`q=${listFixtures.tag}${extra ? `&${extra}` : ""}`);
const suffixes = (p: ListPage) =>
  p.rows.map((r) => r.code.slice(listFixtures.tag.length + 1));

describe("the web's list is paged by the server", () => {
  beforeAll(() => listFixtures.create());

  test("the default page holds ten rows, and there is no unbounded mode", async () => {
    const first = await page("");
    expect(first).toMatchObject({ page: 1, pageSize: 10 });
    expect(first.rows).toHaveLength(10);
    expect(first.total).toBeGreaterThanOrEqual(12);

    expect(await tagged()).toMatchObject({ total: 12, page: 1, pageSize: 10 });

    for (const bad of ["pageSize=101", "pageSize=0", "page=0"]) {
      const response = await send(
        "GET",
        `/unit-status/list?${bad}`,
        viewer.cookie
      );
      expect(response.status).toBe(422);
    }
  });

  test("a page carries the rows of the phone's list, in its shape", async () => {
    const [row] = (await tagged("pageSize=5")).rows;
    const phone = await listRows();
    expect(row).toEqual(rowOf(phone, row!) as ListPage["rows"][number]);
  });

  test("a page past the end is empty, with the true total", async () => {
    const past = await tagged("page=9&pageSize=5");
    expect(past).toMatchObject({ rows: [], total: 12, page: 9 });
    // Far past any OFFSET the database can take, still an empty page.
    expect(await tagged("page=100000000000000000")).toMatchObject({
      rows: [],
      total: 12,
    });
  });

  test("an inactive unit is never listed", async () => {
    const all = await tagged("pageSize=25");
    expect(suffixes(all)).not.toContain("F");
    expect(await page(`q=${listFixtures.code("F")}`)).toMatchObject({
      rows: [],
      total: 0,
    });
  });
});

describe("the web's list is searched by the server", () => {
  const found = async (q: string) =>
    (await page(`q=${encodeURIComponent(q)}&pageSize=25`)).total;

  test("by code, model, brand and location, ignoring case", async () => {
    const one = await page(`q=${listFixtures.code("C").toLowerCase()}`);
    expect(suffixes(one)).toEqual(["C"]);
    expect(await found(listFixtures.model.toLowerCase())).toBe(12);
    expect(await found(listFixtures.brand.toUpperCase())).toBe(12);
    const inArea = await page(
      `q=${encodeURIComponent(listFixtures.area.slice(4))}`
    );
    expect(suffixes(inArea)).toEqual(["C"]);
  });

  test("by the model · brand the row shows", async () => {
    expect(await found(`${listFixtures.model} · ${listFixtures.brand}`)).toBe(
      12
    );
  });

  test("a term that looks like a pattern is meant literally", async () => {
    expect(await found(`${listFixtures.tag}-_`)).toBe(0);
    expect(await found(`${listFixtures.tag}%A`)).toBe(0);
  });

  /* Postgres refuses a NUL in a text value, so none is ever sent to it. */
  test("a NUL byte in the term is dropped", async () => {
    expect(await found(`${listFixtures.tag}\0`)).toBe(12);
  });
});

describe("the web's list is narrowed by the Status filter", () => {
  const picked = async (filter: string) => {
    const result = await tagged(`pageSize=25&status=${filter}`);
    return suffixes(result).sort();
  };
  const all = ["A", "B", "C", "D", ...listFixtures.ready.slice(1)].sort();

  test("any of, over the status each unit reads as", async () => {
    // B holds both flags: broken down, never standing by.
    expect(await picked("in.breakdown")).toEqual(["B", "D"]);
    expect(await picked("in.standby")).toEqual(["C"]);
    expect(await picked("in.ready")).toEqual([...listFixtures.ready]);
    expect(await picked("in.breakdown,standby")).toEqual(["B", "C", "D"]);
  });

  test("none of", async () => {
    expect(await picked("notin.ready")).toEqual(["B", "C", "D"]);
    expect(await picked("notin.breakdown,standby")).toEqual([
      ...listFixtures.ready,
    ]);
  });

  test("a malformed value narrows nothing", async () => {
    for (const bad of ["breakdown", "in.broken", "empty", "like.ready"])
      expect(await picked(bad)).toEqual(all);
  });

  test("the total is the filtered set's", async () => {
    expect(await tagged("status=notin.ready&pageSize=5")).toMatchObject({
      total: 3,
    });
  });
});

describe("the web's list reads worst first", () => {
  const inOrder = ["B", "D", "C", ...listFixtures.ready];

  test("breakdown, then standby, then ready, each by code", async () => {
    expect(suffixes(await tagged("pageSize=25"))).toEqual(inOrder);
  });

  test("the pages cut that order without overlap or gap", async () => {
    const pages = [];
    for (const n of [1, 2, 3])
      pages.push(...suffixes(await tagged(`page=${n}&pageSize=5`)));
    expect(pages).toEqual(inOrder);
  });
});

describe("the web's list counts the filtered set", () => {
  const counts = async (query: string) => {
    const { ready, breakdown, standby } = await tagged(query);
    return { ready, breakdown, standby };
  };

  test("over every match, not the page", async () => {
    const all = { ready: 9, breakdown: 2, standby: 1 };
    expect(await counts("pageSize=5")).toEqual(all);
    expect(await counts("pageSize=5&page=3")).toEqual(all);
    expect(await counts("pageSize=5&page=9")).toEqual(all);
  });

  test("narrowed with the rows", async () => {
    expect(await counts("status=in.breakdown")).toEqual({
      ready: 0,
      breakdown: 2,
      standby: 0,
    });
    expect(await counts("status=notin.ready")).toEqual({
      ready: 0,
      breakdown: 2,
      standby: 1,
    });
  });

  test("a view nothing matches counts nothing", async () => {
    expect(await page(`q=${listFixtures.tag}-NOPE`)).toMatchObject({
      rows: [],
      total: 0,
      ready: 0,
      breakdown: 0,
      standby: 0,
    });
  });
});

describe("the web's list says when it was read", () => {
  test("readAt is the server's clock at the read", async () => {
    const before = Date.now();
    const { readAt } = await tagged();
    const at = Date.parse(readAt);
    expect(new Date(at).toISOString()).toBe(readAt);
    expect(at).toBeGreaterThanOrEqual(before);
    expect(at).toBeLessThanOrEqual(Date.now());
  });
});

describe("the web's list needs the unit-status grant", () => {
  test("401 without a session", async () => {
    const response = await send("GET", "/unit-status/list", "");
    expect(response.status).toBe(401);
  });

  test("403 without the grant", async () => {
    const response = await send("GET", "/unit-status/list", stranger.cookie);
    expect(response.status).toBe(403);
  });
});

describe("the phone's list is not the web's", () => {
  test("it takes no paging and answers every active unit at once", async () => {
    const response = await send(
      "GET",
      "/unit-status?pageSize=5&status=in.breakdown",
      viewer.cookie
    );
    const rows = (await response.json()) as Row[];
    expect(Array.isArray(rows)).toBe(true);
    for (const suffix of ["A", "B", "C", "D", "M"])
      expect(rowOf(rows, { code: listFixtures.code(suffix) })).toBeDefined();
    expect(rowOf(rows, { code: listFixtures.code("F") })).toBeUndefined();
  });
});

/* ----------------------------------------------- the web's list: the pills */

/**
 * Four units under a tag of their own, one of each Peran and two of each type
 * and class: L leads a formation H hauls for, S is a support unit, N is in no
 * fleet.
 */
const filterFixtures = (() => {
  const P = `ZZSPILL${uid().toUpperCase()}`;
  const ids = {
    units: [] as string[],
    fleets: [] as string[],
    cls: [] as string[],
    typ: [] as string[],
    mdl: "",
    brd: "",
  };

  return {
    tag: P,
    ids,
    async create() {
      for (const n of [1, 2]) {
        const [cls] = await db
          .insert(schema.unitClasses)
          .values({ name: `${P} CLASS ${n}` })
          .returning({ id: schema.unitClasses.id });
        const [typ] = await db
          .insert(schema.unitTypes)
          .values({ name: `${P} TYPE ${n}` })
          .returning({ id: schema.unitTypes.id });
        ids.cls.push(cls!.id);
        ids.typ.push(typ!.id);
      }
      const [mdl] = await db
        .insert(schema.unitModels)
        .values({ name: `${P} MODEL` })
        .returning({ id: schema.unitModels.id });
      const [brd] = await db
        .insert(schema.unitBrands)
        .values({ name: `${P} BRAND` })
        .returning({ id: schema.unitBrands.id });
      ids.mdl = mdl!.id;
      ids.brd = brd!.id;

      const [c1, c2] = ids.cls;
      const [t1, t2] = ids.typ;
      const units = [
        { suffix: "L", classId: c1!, typeId: t1! },
        { suffix: "H", classId: c1!, typeId: t2! },
        { suffix: "S", classId: c2!, typeId: t2!, fleetSupport: true },
        { suffix: "N", classId: c2!, typeId: t1!, breakdown: true },
      ];
      for (const { suffix, ...extra } of units) {
        const [row] = await db
          .insert(schema.units)
          .values({
            code: `${P}-${suffix}`,
            modelId: ids.mdl,
            brandId: ids.brd,
            ...extra,
          })
          .returning({ id: schema.units.id });
        ids.units.push(row!.id);
      }
      const [leader, hauler] = ids.units;
      const [fleet] = await db
        .insert(schema.fleets)
        .values({ leaderUnitId: leader! })
        .returning({ id: schema.fleets.id });
      ids.fleets.push(fleet!.id);
      await db
        .insert(schema.fleetUnits)
        .values({ fleetId: fleet!.id, unitId: hauler! });
    },
    async remove() {
      if (ids.fleets.length)
        await db
          .delete(schema.fleets)
          .where(inArray(schema.fleets.id, ids.fleets));
      if (ids.units.length)
        await db
          .delete(schema.units)
          .where(inArray(schema.units.id, ids.units));
      if (!ids.cls.length) return;
      await db
        .delete(schema.unitClasses)
        .where(inArray(schema.unitClasses.id, ids.cls));
      await db
        .delete(schema.unitTypes)
        .where(inArray(schema.unitTypes.id, ids.typ));
      await db
        .delete(schema.unitModels)
        .where(eq(schema.unitModels.id, ids.mdl));
      await db
        .delete(schema.unitBrands)
        .where(eq(schema.unitBrands.id, ids.brd));
    },
  };
})();

/** Which of the pill fixtures a filter leaves, by suffix, in code order. */
const narrowedTo = async (filters: string) => {
  const result = await page(`q=${filterFixtures.tag}&pageSize=25&${filters}`);
  return result.rows
    .map((r) => r.code.slice(filterFixtures.tag.length + 1))
    .sort();
};

describe("the web's list is narrowed by the Jenis, Kelas and Peran pills", () => {
  beforeAll(() => filterFixtures.create());

  test("Jenis: any of and none of the unit types", async () => {
    const [t1, t2] = filterFixtures.ids.typ;
    expect(await narrowedTo(`type=in.${t1}`)).toEqual(["L", "N"]);
    expect(await narrowedTo(`type=in.${t1},${t2}`)).toEqual([
      "H",
      "L",
      "N",
      "S",
    ]);
    expect(await narrowedTo(`type=notin.${t1}`)).toEqual(["H", "S"]);
  });

  test("Kelas: any of and none of the unit classes", async () => {
    const [c1, c2] = filterFixtures.ids.cls;
    expect(await narrowedTo(`class=in.${c2}`)).toEqual(["N", "S"]);
    expect(await narrowedTo(`class=notin.${c2}`)).toEqual(["H", "L"]);
    expect(await narrowedTo(`class=notin.${c1},${c2}`)).toEqual([]);
  });

  test("a value that is no catalogue id narrows nothing", async () => {
    const all = ["H", "L", "N", "S"];
    for (const bad of ["type=in.truck", "class=notin.x", "type=empty"])
      expect(await narrowedTo(bad)).toEqual(all);
  });

  test("the pills combine with AND, and the total and counts follow", async () => {
    const [t1] = filterFixtures.ids.typ;
    const [, c2] = filterFixtures.ids.cls;
    expect(await narrowedTo(`type=in.${t1}&class=in.${c2}`)).toEqual(["N"]);
    expect(
      await page(`q=${filterFixtures.tag}&type=in.${t1}&status=in.breakdown`)
    ).toMatchObject({ total: 1, breakdown: 1, ready: 0, standby: 0 });
    expect(await page(`q=${filterFixtures.tag}&class=in.${c2}`)).toMatchObject({
      total: 2,
      breakdown: 1,
      ready: 1,
      standby: 0,
    });
  });
});

describe("the web's list is narrowed by Peran", () => {
  test("Formasi holds a formation's leader and its hauler", async () => {
    expect(await narrowedTo("role=in.formation")).toEqual(["H", "L"]);
  });

  test("Support holds the support unit, Tanpa fleet the unit in neither", async () => {
    expect(await narrowedTo("role=in.support")).toEqual(["S"]);
    expect(await narrowedTo("role=in.none")).toEqual(["N"]);
  });

  test("a unit in a formation is never support, whatever its flag says", async () => {
    const [, hauler] = filterFixtures.ids.units;
    const flag = (fleetSupport: boolean) =>
      db
        .update(schema.units)
        .set({ fleetSupport })
        .where(eq(schema.units.id, hauler!));
    await flag(true);
    expect(await narrowedTo("role=in.support")).toEqual(["S"]);
    expect(await narrowedTo("role=in.formation")).toEqual(["H", "L"]);
    await flag(false);
  });

  test("any of several, and none of", async () => {
    expect(await narrowedTo("role=in.support,none")).toEqual(["N", "S"]);
    expect(await narrowedTo("role=notin.formation")).toEqual(["N", "S"]);
    expect(await narrowedTo("role=notin.support")).toEqual(["H", "L", "N"]);
    expect(await narrowedTo("role=notin.formation,support,none")).toEqual([]);
  });

  test("a value that is no role narrows nothing", async () => {
    for (const bad of ["role=formation", "role=in.spare", "role=empty"])
      expect(await narrowedTo(bad)).toEqual(["H", "L", "N", "S"]);
  });
});

/* ----------------------------------------- the web's list: Update terakhir */

/**
 * Seven units under a tag of their own. A changed twice (the 5th is its
 * latest), C and D changed at the same moment, E and F never did. F is broken
 * down, so the default order would read it first.
 */
const sortFixtures = (() => {
  const U = `ZZSSORT${uid().toUpperCase()}`;
  const ids = { units: [] as string[], cls: "", typ: "", mdl: "", brd: "" };
  const changes: Record<string, number[]> = {
    A: [1, 5],
    B: [4],
    C: [2],
    D: [2],
    E: [],
    F: [],
    G: [3],
  };

  return {
    tag: U,
    async create() {
      const [cls] = await db
        .insert(schema.unitClasses)
        .values({ name: `${U} CLASS` })
        .returning({ id: schema.unitClasses.id });
      const [typ] = await db
        .insert(schema.unitTypes)
        .values({ name: `${U} TYPE` })
        .returning({ id: schema.unitTypes.id });
      const [mdl] = await db
        .insert(schema.unitModels)
        .values({ name: `${U} MODEL` })
        .returning({ id: schema.unitModels.id });
      const [brd] = await db
        .insert(schema.unitBrands)
        .values({ name: `${U} BRAND` })
        .returning({ id: schema.unitBrands.id });
      ids.cls = cls!.id;
      ids.typ = typ!.id;
      ids.mdl = mdl!.id;
      ids.brd = brd!.id;

      // Inserted out of order, so a tie is broken by the query's own key.
      for (const suffix of Object.keys(changes).reverse()) {
        const [row] = await db
          .insert(schema.units)
          .values({
            code: `${U}-${suffix}`,
            classId: ids.cls,
            typeId: ids.typ,
            modelId: ids.mdl,
            brandId: ids.brd,
            breakdown: suffix === "F",
          })
          .returning({ id: schema.units.id });
        ids.units.push(row!.id);
        for (const day of changes[suffix]!)
          await db.insert(schema.unitStatusHistory).values({
            unitId: row!.id,
            status: "ready",
            reason: "uji urutan",
            createdAt: new Date(`2026-09-0${day}T08:00:00.000Z`),
          });
      }
    },
    async remove() {
      if (ids.units.length) {
        await db
          .delete(schema.unitStatusHistory)
          .where(inArray(schema.unitStatusHistory.unitId, ids.units));
        await db
          .delete(schema.units)
          .where(inArray(schema.units.id, ids.units));
      }
      if (!ids.cls) return;
      await db
        .delete(schema.unitClasses)
        .where(eq(schema.unitClasses.id, ids.cls));
      await db.delete(schema.unitTypes).where(eq(schema.unitTypes.id, ids.typ));
      await db
        .delete(schema.unitModels)
        .where(eq(schema.unitModels.id, ids.mdl));
      await db
        .delete(schema.unitBrands)
        .where(eq(schema.unitBrands.id, ids.brd));
    },
  };
})();

describe("the web's list sorts by Update terakhir", () => {
  const sorted = async (query = "") => {
    const result = await page(`q=${sortFixtures.tag}&pageSize=25&${query}`);
    return result.rows.map((r) => r.code.slice(sortFixtures.tag.length + 1));
  };
  const newest = ["A", "B", "G", "C", "D", "E", "F"];

  beforeAll(() => sortFixtures.create());

  test("by the latest change, newest first, unchanged units last", async () => {
    expect(await sorted("sort=updated.desc")).toEqual(newest);
  });

  test("reversed, the unchanged units stay last and ties keep their order", async () => {
    expect(await sorted("sort=updated.asc")).toEqual([
      "C",
      "D",
      "G",
      "B",
      "A",
      "E",
      "F",
    ]);
  });

  test("the pages cut that order without overlap or gap", async () => {
    const pages = [];
    for (const n of [1, 2])
      pages.push(
        ...(
          await page(
            `q=${sortFixtures.tag}&sort=updated.desc&page=${n}&pageSize=5`
          )
        ).rows.map((r) => r.code.slice(sortFixtures.tag.length + 1))
      );
    expect(pages).toEqual(newest);
  });

  test("no sort, or a malformed one, is the default order", async () => {
    const worstFirst = ["F", "A", "B", "C", "D", "E", "G"];
    expect(await sorted()).toEqual(worstFirst);
    for (const bad of ["updated", "updated.up", "code.asc"])
      expect(await sorted(`sort=${bad}`)).toEqual(worstFirst);
  });
});
