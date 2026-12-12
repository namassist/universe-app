/**
 * The display registry's newer half: how long a screen dwells on one subject,
 * and which formations it is pointed at.
 *
 * The pairing and heartbeat halves are exercised through the display routes;
 * what is pinned here is the fleet-pick contract, because its rules are the
 * kind that fail silently — a pick stored on a screen that will never read it
 * looks configured and does nothing.
 *
 *   bun --env-file=.env test src/modules/muster/test/devices.test.ts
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
import { eq, inArray } from "drizzle-orm";

import {
  createSession,
  DEVICE_COOKIE,
  SESSION_COOKIE,
} from "../../auth/service";
import { db, schema } from "../../../db/index";
import {
  SPARE_DEVICE_ID,
  SPARE_DEVICE_NAME,
  SUPPORT_DEVICE_ID,
  SUPPORT_DEVICE_NAME,
} from "@universe/contracts";
import { redis } from "../../../libs/redis";
import { devicesRoutes, displayRoutes, effectiveRunTexts } from "../devices";
import { deviceUnitScope } from "../../allocation/actual";

const app = new Elysia().use(devicesRoutes).use(displayRoutes);
const uid = () => crypto.randomUUID().slice(0, 8);
const tag = `ZZ Display ${uid()}`;

const made = {
  users: [] as string[],
  roles: [] as string[],
  devices: [] as string[],
  fleets: [] as string[],
  units: [] as string[],
  areas: [] as string[],
  catalogues: [] as {
    table: "unitClasses" | "unitTypes" | "unitModels" | "unitBrands";
    id: string;
  }[],
};

/**
 * Five formations of this suite's own.
 *
 * Borrowing whatever the dev database happened to hold was a mistake: these
 * tests are about how many formations a screen may carry, and the answer
 * changed the day somebody disbanded a fleet — a failure that says nothing
 * about the code under test.
 */
async function makeFleets(count: number): Promise<string[]> {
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
  made.catalogues.push(
    { table: "unitClasses", id: cls!.id },
    { table: "unitTypes", id: typ!.id },
    { table: "unitModels", id: mdl!.id },
    { table: "unitBrands", id: brd!.id }
  );
  const ids: string[] = [];
  for (let i = 0; i < count; i++) {
    const [unit] = await db
      .insert(schema.units)
      .values({
        code: `ZZF${uid().toUpperCase()}`,
        classId: cls!.id,
        typeId: typ!.id,
        modelId: mdl!.id,
        brandId: brd!.id,
      })
      .returning({ id: schema.units.id });
    made.units.push(unit!.id);
    const [fleet] = await db
      .insert(schema.fleets)
      .values({ leaderUnitId: unit!.id })
      .returning({ id: schema.fleets.id });
    made.fleets.push(fleet!.id);
    ids.push(fleet!.id);
  }
  return ids;
}

/** The ids the layout tests pick from — created once, in beforeAll. */
let fixtureFleets: string[] = [];
let admin: { cookie: string };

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

/**
 * Every wall of a kind, following the list's pages: the list is paged and has
 * no unbounded mode, so a test that wants all of them walks it.
 */
async function listAll(kind = "fleet", cookie = admin.cookie, query = "") {
  const rows: unknown[] = [];
  for (let page = 1; ; page++) {
    const res = await send(
      "GET",
      `/devices?kind=${kind}&page=${page}&pageSize=100${query}`,
      cookie
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { rows: unknown[]; total: number };
    rows.push(...body.rows);
    if (!body.rows.length || rows.length >= body.total) return rows;
  }
}

/** A signed-in user holding exactly these display grants. */
async function holder(grants: Record<string, "view" | "manage">) {
  const [role] = await db
    .insert(schema.roles)
    .values({ slug: `zz-disp-${uid()}`, name: tag, scope: "all" })
    .returning({ id: schema.roles.id });
  made.roles.push(role!.id);
  await db.insert(schema.rolePermissions).values(
    Object.entries(grants).map(([menuSlug, mode]) => ({
      roleId: role!.id,
      menuSlug,
      mode,
    }))
  );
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

/** A device id nothing else in the dev database will collide with. */
const newId = () => {
  const id = `ZZD${uid().toUpperCase()}`;
  made.devices.push(id);
  return id;
};

beforeAll(async () => {
  if (redis.status === "end") await redis.connect();
  const [role] = await db
    .insert(schema.roles)
    .values({ slug: `zz-disp-${uid()}`, name: tag, scope: "all" })
    .returning({ id: schema.roles.id });
  made.roles.push(role!.id);
  await db.insert(schema.rolePermissions).values([
    { roleId: role!.id, menuSlug: "display-fleet", mode: "manage" },
    { roleId: role!.id, menuSlug: "display-fitwork", mode: "manage" },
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
  admin = { cookie: `${SESSION_COOKIE}=${session.id}` };

  fixtureFleets = await makeFleets(5);
});

afterAll(async () => {
  // Devices first: `device_fleets` cascades from both sides, so the picks go
  // with whichever end is deleted, but the fleets must outlive nothing.
  if (made.devices.length)
    await db
      .delete(schema.devices)
      .where(inArray(schema.devices.id, made.devices));
  if (made.users.length)
    await db.delete(schema.users).where(inArray(schema.users.id, made.users));
  if (made.roles.length)
    await db.delete(schema.roles).where(inArray(schema.roles.id, made.roles));
  if (made.fleets.length)
    await db
      .delete(schema.fleets)
      .where(inArray(schema.fleets.id, made.fleets));
  if (made.units.length)
    await db.delete(schema.units).where(inArray(schema.units.id, made.units));
  for (const { table, id } of made.catalogues)
    await db.delete(schema[table]).where(eq(schema[table].id, id));
});

describe("the support wall exists on its own and stays fixed", () => {
  test("listing brings it into being, once", async () => {
    /* Part of the product rather than something somebody set up: the yard
       always has support units, so the screen for them is there the first time
       anybody opens the menu. */
    const rows = (await listAll()) as { id: string; name: string }[];
    const support = rows.find((r) => r.id === SUPPORT_DEVICE_ID);
    expect(support?.name).toBe(SUPPORT_DEVICE_NAME);

    // A second call must not clobber a dwell somebody has since set.
    await send("PATCH", `/devices/${SUPPORT_DEVICE_ID}`, admin.cookie, {
      rotateSeconds: 45,
    });
    await send("GET", "/devices?kind=fleet", admin.cookie);
    const again = (await listAll()) as { id: string; rotateSeconds: number }[];
    expect(again.find((r) => r.id === SUPPORT_DEVICE_ID)?.rotateSeconds).toBe(
      45
    );
  });

  test("its dwell is editable and everything else is refused", async () => {
    const ok = await send(
      "PATCH",
      `/devices/${SUPPORT_DEVICE_ID}`,
      admin.cookie,
      {
        rotateSeconds: 20,
      }
    );
    expect(ok.status).toBe(200);

    for (const body of [
      { name: "Bukan Support" },
      { layout: "monitor-2" },
      { fleetIds: [crypto.randomUUID()] },
    ]) {
      const refused = await send(
        "PATCH",
        `/devices/${SUPPORT_DEVICE_ID}`,
        admin.cookie,
        body
      );
      /* Refused rather than ignored: what this screen shows is decided by
         which screen it is, so there is no version of the request that could
         have been meant. */
      expect(refused.status).toBe(422);
      expect(await refused.json()).toMatchObject({ code: "device_locked" });
    }
  });

  test("it cannot be deleted, and its id cannot be taken", async () => {
    const gone = await send(
      "DELETE",
      `/devices/${SUPPORT_DEVICE_ID}`,
      admin.cookie
    );
    expect(gone.status).toBe(422);

    const taken = await send("POST", "/devices", admin.cookie, {
      id: SUPPORT_DEVICE_ID,
      name: "Palsu",
      kind: "fleet",
    });
    expect(taken.status).toBe(422);
    expect(await taken.json()).toMatchObject({ code: "reserved_id" });
  });
});

describe("the spare wall exists on its own and stays fixed, like support", () => {
  test("listing brings it into being, once", async () => {
    /* Part of the product rather than something somebody set up: the yard
       always has support units, so the screen for them is there the first time
       anybody opens the menu. */
    const rows = (await listAll()) as { id: string; name: string }[];
    const spareWall = rows.find((r) => r.id === SPARE_DEVICE_ID);
    expect(spareWall?.name).toBe(SPARE_DEVICE_NAME);

    // A second call must not clobber a dwell somebody has since set.
    await send("PATCH", `/devices/${SPARE_DEVICE_ID}`, admin.cookie, {
      rotateSeconds: 45,
    });
    await send("GET", "/devices?kind=fleet", admin.cookie);
    const again = (await listAll()) as { id: string; rotateSeconds: number }[];
    expect(again.find((r) => r.id === SPARE_DEVICE_ID)?.rotateSeconds).toBe(45);
  });

  test("its dwell is editable and everything else is refused", async () => {
    const ok = await send(
      "PATCH",
      `/devices/${SPARE_DEVICE_ID}`,
      admin.cookie,
      {
        rotateSeconds: 20,
      }
    );
    expect(ok.status).toBe(200);

    for (const body of [
      { name: "Bukan Spare" },
      { layout: "monitor-2" },
      { fleetIds: [crypto.randomUUID()] },
    ]) {
      const refused = await send(
        "PATCH",
        `/devices/${SPARE_DEVICE_ID}`,
        admin.cookie,
        body
      );
      /* Refused rather than ignored: what this screen shows is decided by
         which screen it is, so there is no version of the request that could
         have been meant. */
      expect(refused.status).toBe(422);
      expect(await refused.json()).toMatchObject({ code: "device_locked" });
    }
  });

  test("it cannot be deleted, and its id cannot be taken", async () => {
    const gone = await send(
      "DELETE",
      `/devices/${SPARE_DEVICE_ID}`,
      admin.cookie
    );
    expect(gone.status).toBe(422);

    const taken = await send("POST", "/devices", admin.cookie, {
      id: SPARE_DEVICE_ID,
      name: "Palsu",
      kind: "fleet",
    });
    expect(taken.status).toBe(422);
    expect(await taken.json()).toMatchObject({ code: "reserved_id" });
  });
});

describe("how long a screen dwells", () => {
  test("defaults to thirty seconds when the caller says nothing", async () => {
    const res = await send("POST", "/devices", admin.cookie, {
      id: newId(),
      name: tag,
      kind: "fleet",
    });
    expect(res.status).toBe(201);
    expect(
      ((await res.json()) as { rotateSeconds: number }).rotateSeconds
    ).toBe(30);
  });

  test("takes the caller's own duration", async () => {
    const id = newId();
    await send("POST", "/devices", admin.cookie, {
      id,
      name: tag,
      kind: "fleet",
      rotateSeconds: 45,
    });
    const res = await send("PATCH", `/devices/${id}`, admin.cookie, {
      rotateSeconds: 8,
    });
    expect(
      ((await res.json()) as { rotateSeconds: number }).rotateSeconds
    ).toBe(8);
  });

  test("refuses a duration nothing could be read at", async () => {
    const res = await send("POST", "/devices", admin.cookie, {
      id: newId(),
      name: tag,
      kind: "fleet",
      rotateSeconds: 1,
    });
    expect(res.status).toBe(422);
  });
});

describe("which formations a screen shows", () => {
  test("starts unscoped, which means every fleet", async () => {
    const res = await send("POST", "/devices", admin.cookie, {
      id: newId(),
      name: tag,
      kind: "fleet",
    });
    expect(((await res.json()) as { fleetIds: string[] }).fleetIds).toEqual([]);
  });

  test("refuses a pick on a screen that is not a fleet wall", async () => {
    // Storing it would leave a setting that looks configured and does nothing:
    // no other kiosk reads `device_fleets`.
    const res = await send("POST", "/devices", admin.cookie, {
      id: newId(),
      name: tag,
      kind: "fitwork",
      fleetIds: [crypto.randomUUID()],
    });
    expect(res.status).toBe(422);
  });

  test("refuses a fleet that no longer exists", async () => {
    const res = await send("POST", "/devices", admin.cookie, {
      id: newId(),
      name: tag,
      kind: "fleet",
      fleetIds: [crypto.randomUUID()],
    });
    expect(res.status).toBe(422);
    expect(((await res.json()) as { code: string }).code).toBe(
      "fleet_not_found"
    );
  });

  test("an empty list hands the screen back to every fleet", async () => {
    const id = newId();
    await send("POST", "/devices", admin.cookie, {
      id,
      name: tag,
      kind: "fleet",
    });
    // Absent and empty are different on purpose: absent leaves the picks
    // alone, empty is how a scoped screen is widened again.
    const res = await send("PATCH", `/devices/${id}`, admin.cookie, {
      fleetIds: [],
    });
    expect(res.status).toBe(200);
    expect(((await res.json()) as { fleetIds: string[] }).fleetIds).toEqual([]);
    const rows = await db
      .select()
      .from(schema.deviceFleets)
      .where(eq(schema.deviceFleets.deviceId, id));
    expect(rows).toHaveLength(0);
  });
});

describe("how a screen spends itself", () => {
  test("is a slideshow unless the caller says otherwise", async () => {
    // Every wall registered before the column existed is one, so the default
    // has to be the behaviour they already have.
    const res = await send("POST", "/devices", admin.cookie, {
      id: newId(),
      name: tag,
      kind: "fleet",
    });
    expect(((await res.json()) as { layout: string }).layout).toBe("slideshow");
  });

  test("can be turned into a monitor and back", async () => {
    const id = newId();
    await send("POST", "/devices", admin.cookie, {
      id,
      name: tag,
      kind: "fleet",
      layout: "monitor-2",
    });
    const back = await send("PATCH", `/devices/${id}`, admin.cookie, {
      layout: "slideshow",
    });
    expect(((await back.json()) as { layout: string }).layout).toBe(
      "slideshow"
    );
  });

  test("a patch about something else leaves a monitor a monitor", async () => {
    // `t.UnionEnum` fills an omitted field with its first member, so a rename
    // arrived carrying `layout: "slideshow"` and turned the wall back into one.
    const id = newId();
    await send("POST", "/devices", admin.cookie, {
      id,
      name: tag,
      kind: "fleet",
      layout: "monitor-2",
    });
    const res = await send("PATCH", `/devices/${id}`, admin.cookie, {
      name: `${tag} renamed`,
    });
    expect(((await res.json()) as { layout: string }).layout).toBe("monitor-2");
  });

  test("can be a four-formation monitor", async () => {
    // A control room sits close to its screen and wants the whole shift on
    // it; the two-formation monitor stays for walls read from further away.
    const id = newId();
    const made = await send("POST", "/devices", admin.cookie, {
      id,
      name: tag,
      kind: "fleet",
      layout: "monitor-4",
    });
    expect(((await made.json()) as { layout: string }).layout).toBe(
      "monitor-4"
    );
    const back = await send("PATCH", `/devices/${id}`, admin.cookie, {
      layout: "monitor-2",
    });
    expect(((await back.json()) as { layout: string }).layout).toBe(
      "monitor-2"
    );
  });

  test("the old unsized monitor value is refused", async () => {
    const res = await send("POST", "/devices", admin.cookie, {
      id: newId(),
      name: tag,
      kind: "fleet",
      layout: "monitor",
    });
    expect(res.status).toBe(422);
  });

  test("takes more formations than fit one page", async () => {
    // A monitor is not a smaller slideshow: it shows four at a time and pages
    // through the rest, so nothing here is capped. The cap that used to live
    // in this test was a misreading of the requirement.
    const id = newId();
    const res = await send("POST", "/devices", admin.cookie, {
      id,
      name: tag,
      kind: "fleet",
      layout: "monitor-2",
      fleetIds: fixtureFleets,
    });
    expect(res.status).toBe(201);
    expect(
      ((await res.json()) as { fleetIds: string[] }).fleetIds
    ).toHaveLength(5);
  });

  test("switching an existing screen to monitor keeps every pick", async () => {
    // Layout and picks are independent: changing one must not silently drop
    // the other, which is what a cap here would have done.
    const id = newId();
    await send("POST", "/devices", admin.cookie, {
      id,
      name: tag,
      kind: "fleet",
      fleetIds: fixtureFleets,
    });
    const res = await send("PATCH", `/devices/${id}`, admin.cookie, {
      layout: "monitor-2",
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { layout: string; fleetIds: string[] };
    expect(body.layout).toBe("monitor-2");
    expect(body.fleetIds).toHaveLength(5);
  });

  test("stores the picks in the order they were given", async () => {
    // Pick order is the quadrant a monitor draws a pit in, and the sequence a
    // slideshow rotates through. Alphabetical would overrule both.
    const picked = [fixtureFleets[2]!, fixtureFleets[0]!, fixtureFleets[1]!];
    const id = newId();
    const res = await send("POST", "/devices", admin.cookie, {
      id,
      name: tag,
      kind: "fleet",
      layout: "monitor-2",
      fleetIds: picked,
    });
    expect(res.status).toBe(201);
    const rows = (await listAll()) as { id: string; fleetIds: string[] }[];
    expect(rows.find((r) => r.id === id)!.fleetIds).toEqual(picked);
  });
});

describe("which card a fleet screen draws", () => {
  type Row = { cardLayout: string; layout: string; name: string };

  test("is the portrait overlay unless the caller says otherwise", async () => {
    // The overlay is the card every wall already drew, so an existing screen
    // must not change its look because the column arrived.
    const res = await send("POST", "/devices", admin.cookie, {
      id: newId(),
      name: tag,
      kind: "fleet",
    });
    expect(((await res.json()) as Row).cardLayout).toBe("overlay");
  });

  test("can be set to identity-first and back", async () => {
    const id = newId();
    const made = await send("POST", "/devices", admin.cookie, {
      id,
      name: tag,
      kind: "fleet",
      cardLayout: "identity",
    });
    expect(((await made.json()) as Row).cardLayout).toBe("identity");
    const back = await send("PATCH", `/devices/${id}`, admin.cookie, {
      cardLayout: "overlay",
    });
    expect(((await back.json()) as Row).cardLayout).toBe("overlay");
  });

  test("a patch about something else leaves it alone", async () => {
    // `t.UnionEnum` fills an omitted field with its first member; a rename
    // must not quietly put an identity-first wall back on the overlay.
    const id = newId();
    await send("POST", "/devices", admin.cookie, {
      id,
      name: tag,
      kind: "fleet",
      cardLayout: "identity",
    });
    const res = await send("PATCH", `/devices/${id}`, admin.cookie, {
      name: `${tag} renamed`,
    });
    expect(((await res.json()) as Row).cardLayout).toBe("identity");
  });

  test("is editable on the built-in support wall", async () => {
    // The support wall is fixed in what it shows, not in how a card looks.
    try {
      const res = await send(
        "PATCH",
        `/devices/${SUPPORT_DEVICE_ID}`,
        admin.cookie,
        { cardLayout: "identity" }
      );
      expect(res.status).toBe(200);
      expect(((await res.json()) as Row).cardLayout).toBe("identity");
    } finally {
      await send("PATCH", `/devices/${SUPPORT_DEVICE_ID}`, admin.cookie, {
        cardLayout: "overlay",
      });
    }
  });
});

/**
 * How many rows a built-in wall's slide holds (owner, 2026-10-06): the six by
 * two every wall drew, or six by three — eighteen cards a turn, for a yard
 * whose support gear or spare crew would otherwise take many turns to show.
 */
describe("how many rows a built-in wall's slide holds", () => {
  type Row = { slideGrid: string };

  test("is two unless somebody chose three", async () => {
    // Two rows is what every wall drew before the setting existed.
    const fresh = await send("POST", "/devices", admin.cookie, {
      id: newId(),
      name: tag,
      kind: "fleet",
    });
    expect(((await fresh.json()) as Row).slideGrid).toBe("6x2");
  });

  for (const id of [SUPPORT_DEVICE_ID, SPARE_DEVICE_ID]) {
    test(`${id} can be set to three rows and back`, async () => {
      try {
        const three = await send("PATCH", `/devices/${id}`, admin.cookie, {
          slideGrid: "6x3",
        });
        expect(three.status).toBe(200);
        expect(((await three.json()) as Row).slideGrid).toBe("6x3");

        // A dwell change must not quietly put the wall back on two rows.
        const dwell = await send("PATCH", `/devices/${id}`, admin.cookie, {
          rotateSeconds: 25,
        });
        expect(((await dwell.json()) as Row).slideGrid).toBe("6x3");
      } finally {
        const back = await send("PATCH", `/devices/${id}`, admin.cookie, {
          slideGrid: "6x2",
        });
        expect(((await back.json()) as Row).slideGrid).toBe("6x2");
      }
    });
  }

  test("a formation wall is refused three rows", async () => {
    /* A formation holds at most eleven units, so a third row would be blank
       on every turn — and shrink every card to make room for it. */
    const id = newId();
    await send("POST", "/devices", admin.cookie, {
      id,
      name: tag,
      kind: "fleet",
    });
    const refused = await send("PATCH", `/devices/${id}`, admin.cookie, {
      slideGrid: "6x3",
    });
    expect(refused.status).toBe(422);
    expect(await refused.json()).toMatchObject({
      code: "slide_grid_built_in_only",
    });
  });
});

/**
 * What the ticker actually shows once hazards are rows rather than a sentence.
 *
 * Eight locations stored one a row is right for the ticket and for the admin
 * who adds them; scrolled past one at a time it would be eight fragments, none
 * of them saying what they are. So the wall gets the joined sentence, in the
 * place the first of them held.
 */
describe("the running text a wall receives", () => {
  const runTag = `ZZ ${crypto.randomUUID().slice(0, 8)}`;
  const runRows: string[] = [];

  const addText = async (
    text: string,
    kind: "hazard" | "safety" | "general"
  ) => {
    const [row] = await db
      .insert(schema.runTexts)
      .values({ text, color: "Oranye", kind })
      .returning({ id: schema.runTexts.id });
    runRows.push(row!.id);
  };

  afterAll(async () => {
    if (runRows.length)
      await db
        .delete(schema.runTexts)
        .where(inArray(schema.runTexts.id, runRows));
  });

  test("joins the hazards into one line and leaves the rest alone", async () => {
    await addText(`${runTag} PIT`, "hazard");
    await addText(`${runTag} pengumuman`, "general");
    await addText(`${runTag} KASTURI ATAS`, "hazard");

    const shown = (await effectiveRunTexts(null)).map((r) => r.text);
    const ours = shown.filter((t) => t.includes(runTag));

    expect(ours).toEqual([
      `Lokasi berbahaya: ${runTag} PIT, ${runTag} KASTURI ATAS`,
      `${runTag} pengumuman`,
    ]);
  });

  /* The joined line sits where the first hazard was, so a location added last
     does not jump ahead of an announcement that was already running. */
  test("keeps the first hazard's place in the run", async () => {
    const shown = (await effectiveRunTexts(null)).map((r) => r.text);
    const joined = shown.findIndex((t) => t.startsWith("Lokasi berbahaya:"));
    const notice = shown.findIndex((t) => t === `${runTag} pengumuman`);
    expect(joined).toBeLessThan(notice);
  });
});

/*
 * Owner, 2026-11-05: a fleet wall may show units picked one by one instead of
 * formations — only units in Fleet Setting, at least one, always a slideshow.
 */
describe("a wall pointed at units", () => {
  type Device = {
    id: string;
    subject: "fleet" | "unit";
    unitIds: string[];
    fleetIds: string[];
    layout: string;
    slideGrid: string;
  };
  /** Leaders of this suite's formations: in Fleet Setting by being one. */
  let leaders: string[] = [];
  let support = "";
  let noFleet = "";
  let inactive = "";

  async function unit(values: { fleetSupport?: boolean; active?: boolean }) {
    const of = (table: (typeof made.catalogues)[number]["table"]) =>
      made.catalogues.find((c) => c.table === table)!.id;
    const [row] = await db
      .insert(schema.units)
      .values({
        code: `ZZU${uid().toUpperCase()}`,
        classId: of("unitClasses"),
        typeId: of("unitTypes"),
        modelId: of("unitModels"),
        brandId: of("unitBrands"),
        workArea: `${tag} AREA`,
        ...values,
      })
      .returning({ id: schema.units.id });
    made.units.push(row!.id);
    return row!.id;
  }

  beforeAll(async () => {
    const rows = await db
      .select({ id: schema.fleets.id, leader: schema.fleets.leaderUnitId })
      .from(schema.fleets)
      .where(inArray(schema.fleets.id, fixtureFleets));
    leaders = fixtureFleets.map((f) => rows.find((r) => r.id === f)!.leader!);
    support = await unit({ fleetSupport: true });
    noFleet = await unit({});
    inactive = await unit({ fleetSupport: true, active: false });
  });

  const create = (body: Record<string, unknown>) =>
    send("POST", "/devices", admin.cookie, {
      id: newId(),
      name: `${tag} unit wall`,
      kind: "fleet",
      ...body,
    });

  test("a new wall is about formations unless told otherwise", async () => {
    const res = await create({});
    expect(res.status).toBe(201);
    expect(await res.json()).toMatchObject({ subject: "fleet", unitIds: [] });
  });

  test("keeps the picked units in the order given, from formations and support", async () => {
    const res = await create({
      subject: "unit",
      unitIds: [support, leaders[2], leaders[0]],
    });
    expect(res.status).toBe(201);
    const made = (await res.json()) as Device;
    expect(made.subject).toBe("unit");
    expect(made.unitIds).toEqual([support, leaders[2]!, leaders[0]!]);

    const listed = (await listAll()) as Device[];
    expect(listed.find((d) => d.id === made.id)?.unitIds).toEqual([
      support,
      leaders[2]!,
      leaders[0]!,
    ]);
  });

  test("needs at least one unit", async () => {
    const res = await create({ subject: "unit", unitIds: [] });
    expect(res.status).toBe(422);
    expect(await res.json()).toMatchObject({ code: "units_required" });
    expect((await create({ subject: "unit" })).status).toBe(422);
  });

  test("refuses a unit outside Fleet Setting, inactive, or unknown", async () => {
    for (const stray of [noFleet, inactive, crypto.randomUUID()]) {
      const res = await create({
        subject: "unit",
        unitIds: [leaders[0], stray],
      });
      expect(res.status).toBe(422);
      expect(await res.json()).toMatchObject({
        code: "unit_not_in_fleet_setting",
      });
    }
  });

  test("a refused wall is not created", async () => {
    const id = newId();
    const res = await send("POST", "/devices", admin.cookie, {
      id,
      name: `${tag} unit wall`,
      kind: "fleet",
      subject: "unit",
      unitIds: [noFleet],
    });
    expect(res.status).toBe(422);
    const [row] = await db
      .select({ id: schema.devices.id })
      .from(schema.devices)
      .where(eq(schema.devices.id, id));
    expect(row).toBeUndefined();
  });

  test("fleets on a unit wall, or units on a fleet wall, are refused", async () => {
    const mixed = await create({
      subject: "unit",
      unitIds: [leaders[0]],
      fleetIds: [fixtureFleets[0]],
    });
    expect(mixed.status).toBe(422);
    expect(await mixed.json()).toMatchObject({ code: "subject_mismatch" });

    const units = await create({ unitIds: [leaders[0]] });
    expect(units.status).toBe(422);
    expect(await units.json()).toMatchObject({ code: "subject_mismatch" });
  });

  test("is always a slideshow", async () => {
    const res = await create({
      subject: "unit",
      unitIds: [leaders[0]],
      layout: "monitor-2",
    });
    expect(res.status).toBe(422);
    expect(await res.json()).toMatchObject({
      code: "unit_wall_slideshow_only",
    });

    const wall = (await (
      await create({ subject: "unit", unitIds: [leaders[0]] })
    ).json()) as Device;
    const patched = await send("PATCH", `/devices/${wall.id}`, admin.cookie, {
      layout: "monitor-4",
    });
    expect(patched.status).toBe(422);
    expect(await patched.json()).toMatchObject({
      code: "unit_wall_slideshow_only",
    });
  });

  test("may take three rows, which a formation wall may not", async () => {
    const created = await create({
      subject: "unit",
      unitIds: [leaders[0]],
      slideGrid: "6x3",
    });
    expect(created.status).toBe(201);
    expect(await created.json()).toMatchObject({ slideGrid: "6x3" });

    const formation = await create({ slideGrid: "6x3" });
    expect(formation.status).toBe(422);
    expect(await formation.json()).toMatchObject({
      code: "slide_grid_built_in_only",
    });
  });

  test("switching what a wall is about clears the other picks", async () => {
    const wall = (await (
      await create({ fleetIds: [fixtureFleets[1], fixtureFleets[0]] })
    ).json()) as Device;

    const toUnits = await send("PATCH", `/devices/${wall.id}`, admin.cookie, {
      subject: "unit",
      unitIds: [leaders[3]],
    });
    expect(toUnits.status).toBe(200);
    expect(await toUnits.json()).toMatchObject({
      subject: "unit",
      unitIds: [leaders[3]],
      fleetIds: [],
    });
    const fleetRows = await db
      .select()
      .from(schema.deviceFleets)
      .where(eq(schema.deviceFleets.deviceId, wall.id));
    expect(fleetRows).toHaveLength(0);

    const back = await send("PATCH", `/devices/${wall.id}`, admin.cookie, {
      subject: "fleet",
    });
    expect(back.status).toBe(200);
    expect(await back.json()).toMatchObject({
      subject: "fleet",
      unitIds: [],
      fleetIds: [],
    });
  });

  test("leaving the units out of an edit keeps them", async () => {
    const wall = (await (
      await create({ subject: "unit", unitIds: [leaders[1], support] })
    ).json()) as Device;
    const renamed = await send("PATCH", `/devices/${wall.id}`, admin.cookie, {
      name: `${tag} renamed`,
      rotateSeconds: 20,
    });
    expect(renamed.status).toBe(200);
    expect(await renamed.json()).toMatchObject({
      unitIds: [leaders[1], support],
    });

    const reordered = await send("PATCH", `/devices/${wall.id}`, admin.cookie, {
      unitIds: [support, leaders[1]],
    });
    expect(await reordered.json()).toMatchObject({
      unitIds: [support, leaders[1]],
    });

    const emptied = await send("PATCH", `/devices/${wall.id}`, admin.cookie, {
      unitIds: [],
    });
    expect(emptied.status).toBe(422);
    expect(await emptied.json()).toMatchObject({ code: "units_required" });
  });

  test("the built-in walls and other kinds cannot be pointed at units", async () => {
    await send("GET", "/devices?kind=fleet", admin.cookie);
    for (const id of [SUPPORT_DEVICE_ID, SPARE_DEVICE_ID]) {
      const res = await send("PATCH", `/devices/${id}`, admin.cookie, {
        subject: "unit",
        unitIds: [leaders[0]],
      });
      expect(res.status).toBe(422);
      expect(await res.json()).toMatchObject({ code: "device_locked" });
    }

    const fitwork = await create({
      kind: "fitwork",
      subject: "unit",
      unitIds: [leaders[0]],
    });
    expect(fitwork.status).toBe(422);
    expect(await fitwork.json()).toMatchObject({ code: "validation_failed" });
  });

  test("a deleted unit leaves the wall's picks", async () => {
    const gone = await unit({ fleetSupport: true });
    const wall = (await (
      await create({ subject: "unit", unitIds: [gone, leaders[4]] })
    ).json()) as Device;
    await db.delete(schema.units).where(eq(schema.units.id, gone));
    const listed = (await listAll()) as Device[];
    expect(listed.find((d) => d.id === wall.id)?.unitIds).toEqual([
      leaders[4]!,
    ]);
  });

  test("a pick that leaves Fleet Setting drops off the screen quietly", async () => {
    const leaving = await unit({ fleetSupport: true });
    const wall = (await (
      await create({ subject: "unit", unitIds: [leaving, leaders[1]] })
    ).json()) as Device;
    expect(await deviceUnitScope(wall.id)).toEqual([leaving, leaders[1]!]);

    await db
      .update(schema.units)
      .set({ fleetSupport: false })
      .where(eq(schema.units.id, leaving));
    expect(await deviceUnitScope(wall.id)).toEqual([leaders[1]!]);
    /* The pick itself stays, so the admin page can flag it. */
    const listed = (await listAll()) as Device[];
    expect(listed.find((d) => d.id === wall.id)?.unitIds).toEqual([
      leaving,
      leaders[1]!,
    ]);
  });

  test("a refused edit leaves the wall as it was", async () => {
    /* Review, 2026-11-05: the subject switch used to be written before the
       fleet picks were checked, so a 422 still turned the wall over. */
    const wall = (await (
      await create({ subject: "unit", unitIds: [leaders[2], support] })
    ).json()) as Device;
    const res = await send("PATCH", `/devices/${wall.id}`, admin.cookie, {
      subject: "fleet",
      fleetIds: [crypto.randomUUID()],
    });
    expect(res.status).toBe(422);
    expect(await res.json()).toMatchObject({ code: "fleet_not_found" });
    const listed = (await listAll()) as Device[];
    expect(listed.find((d) => d.id === wall.id)).toMatchObject({
      subject: "unit",
      unitIds: [leaders[2], support],
    });
  });

  test("a formation wall refused for its fleets is not created", async () => {
    const id = newId();
    const res = await send("POST", "/devices", admin.cookie, {
      id,
      name: `${tag} fleet wall`,
      kind: "fleet",
      fleetIds: [crypto.randomUUID()],
    });
    expect(res.status).toBe(422);
    const [row] = await db
      .select({ id: schema.devices.id })
      .from(schema.devices)
      .where(eq(schema.devices.id, id));
    expect(row).toBeUndefined();
  });

  test("names every pick by its code, stale or not", async () => {
    const [supportCodeRow] = await db
      .select({ code: schema.units.code })
      .from(schema.units)
      .where(eq(schema.units.id, support));
    const supportCode = supportCodeRow!.code;
    const [noFleetCodeRow] = await db
      .select({ code: schema.units.code })
      .from(schema.units)
      .where(eq(schema.units.id, noFleet));
    const noFleetCode = noFleetCodeRow!.code;
    const wall = (await (
      await create({ subject: "unit", unitIds: [support] })
    ).json()) as Device & { unitCodes: string[] };
    expect(wall.unitCodes).toEqual([supportCode]);

    /* A pick gone stale — written straight to the table, as Fleet Setting
       changing under a saved wall would leave it — keeps its name. */
    await db
      .insert(schema.deviceUnits)
      .values({ deviceId: wall.id, unitId: noFleet, sortOrder: 1 });
    const listed = (await listAll()) as (Device & { unitCodes: string[] })[];
    expect(listed.find((d) => d.id === wall.id)?.unitCodes).toEqual([
      supportCode,
      noFleetCode,
    ]);
  });

  test("the picker offers what Fleet Setting holds, and nothing else", async () => {
    const res = await send("GET", "/devices/fleet-units", admin.cookie);
    expect(res.status).toBe(200);
    const units = (await res.json()) as {
      id: string;
      code: string;
      groupKind: "fleet" | "support";
      leaderCode: string | null;
      area: string | null;
    }[];
    const ids = new Set(units.map((u) => u.id));
    for (const id of leaders) expect(ids.has(id)).toBe(true);
    expect(ids.has(support)).toBe(true);
    expect(ids.has(noFleet)).toBe(false);
    expect(ids.has(inactive)).toBe(false);

    expect(units.find((u) => u.id === support)).toMatchObject({
      groupKind: "support",
      leaderCode: null,
      area: `${tag} AREA`,
    });
    const lead = units.find((u) => u.id === leaders[0])!;
    expect(lead.groupKind).toBe("fleet");
    expect(lead.leaderCode).toBe(lead.code);
  });

  test("the picker needs the display-fleet menu", async () => {
    expect((await send("GET", "/devices/fleet-units")).status).toBe(401);
  });
});

/*
 * The list shows the wall an admin changed most recently first and the
 * switched-off walls last (#160). Only an admin's act is a change: what a TV
 * does on its own, and what happens to its picks in Fleet Setting, never
 * reorders the list. Observed through the list's order alone.
 */
describe("which wall the list shows first", () => {
  const mine: string[] = [];

  /** This describe's own walls, in the order the list returns them. */
  async function order() {
    const rows = (await listAll()) as { id: string }[];
    return rows.map((r) => r.id).filter((id) => mine.includes(id));
  }

  async function make(body: Record<string, unknown> = {}) {
    const id = newId();
    mine.push(id);
    const res = await send("POST", "/devices", admin.cookie, {
      id,
      name: `${tag} urut`,
      kind: "fleet",
      ...body,
    });
    expect(res.status).toBe(201);
    return id;
  }

  /** Walls placed straight in the table with the stamps they should carry. */
  async function place(
    values: { name: string; createdAt: Date; updatedAt: Date; id?: string },
    active = true
  ) {
    const id = values.id ?? newId();
    if (values.id) made.devices.push(id);
    mine.push(id);
    await db.insert(schema.devices).values({
      id,
      name: values.name,
      kind: "fleet",
      active,
      createdAt: values.createdAt,
      updatedAt: values.updatedAt,
    });
    return id;
  }

  const patch = (id: string, body: Record<string, unknown>) =>
    send("PATCH", `/devices/${id}`, admin.cookie, body);

  test("a wall just created comes first", async () => {
    const a = await make();
    const b = await make();
    expect(await order()).toEqual([b, a]);
  });

  test("a wall just edited moves up, whatever the edit", async () => {
    const a = await make();
    const b = await make();
    expect((await patch(a, { name: `${tag} diubah` })).status).toBe(200);
    expect((await order()).slice(0, 2)).toEqual([a, b]);
    expect((await patch(b, { rotateSeconds: 44 })).status).toBe(200);
    expect((await order()).slice(0, 2)).toEqual([b, a]);
  });

  test("an edit of only the picks counts, and so does one that changes nothing", async () => {
    const a = await make();
    const b = await make();
    expect((await patch(a, { fleetIds: [fixtureFleets[0]!] })).status).toBe(
      200
    );
    expect((await order()).slice(0, 2)).toEqual([a, b]);
    expect((await patch(b, {})).status).toBe(200);
    expect((await order()).slice(0, 2)).toEqual([b, a]);
  });

  test("an edit of only the running texts counts", async () => {
    const a = await make();
    const b = await make();
    const res = await patch(a, {
      runTexts: [{ text: `${tag} teks`, color: "Oranye" }],
    });
    expect(res.status).toBe(200);
    expect((await order()).slice(0, 2)).toEqual([a, b]);
  });

  test("switched-off walls sit last, however recent", async () => {
    const a = await make();
    const b = await make();
    expect((await patch(b, { active: false })).status).toBe(200);
    const c = await make();
    const inactiveFirst = await order();
    expect(inactiveFirst.slice(-1)).toEqual([b]);
    expect(inactiveFirst.indexOf(c)).toBeLessThan(inactiveFirst.indexOf(a));
    // Switching it back on counts as a change: it returns at the very top.
    expect((await patch(b, { active: true })).status).toBe(200);
    expect((await order())[0]).toBe(b);
  });

  test("among the switched-off, the latest change comes first", async () => {
    const a = await make({ active: false });
    const b = await make({ active: false });
    const off = async () => (await order()).filter((id) => [a, b].includes(id));
    expect(await off()).toEqual([b, a]);
    expect((await patch(a, { rotateSeconds: 33 })).status).toBe(200);
    expect(await off()).toEqual([a, b]);
  });

  test("issuing a pairing link counts as a change", async () => {
    const a = await make();
    const b = await make();
    const res = await send("POST", `/devices/${a}/pairing`, admin.cookie);
    expect(res.status).toBe(200);
    expect((await order()).slice(0, 2)).toEqual([a, b]);
  });

  test("a wall's own heartbeat does not move it", async () => {
    const a = await make();
    const b = await make();
    const session = await createSession("device", a, "cookie");
    const read = await send(
      "GET",
      "/display/fleet",
      `${DEVICE_COOKIE}=${session.id}`
    );
    expect(read.status).toBe(200);
    expect((await order()).slice(0, 2)).toEqual([b, a]);
  });

  test("a TV consuming its pairing link does not move its wall", async () => {
    const a = await make();
    const link = (await (
      await send("POST", `/devices/${a}/pairing`, admin.cookie)
    ).json()) as { url: string };
    const b = await make();
    const token = link.url.split("/").pop()!;
    const used = await send("GET", `/devices/pair/${token}`);
    expect(used.status).toBe(302);
    expect((await order()).slice(0, 2)).toEqual([b, a]);
  });

  test("listing, which makes the built-in walls when missing, moves nothing", async () => {
    const a = await make();
    const built = [SUPPORT_DEVICE_ID, SPARE_DEVICE_ID];
    const listed = async () =>
      ((await listAll()) as { id: string }[]).map((r) => r.id);
    const before = await listed();
    const after = await listed();
    expect(after).toEqual(before);
    // The wall made after them is above them, the built-ins unpinned.
    for (const id of built)
      expect(after.indexOf(a)).toBeLessThan(after.indexOf(id));
  });

  test("a formation gone in Fleet Setting does not move the wall that showed it", async () => {
    /* The last of the suite's own formations; no later test reads it. */
    const gone = fixtureFleets[4]!;
    const a = await make({ fleetIds: [gone] });
    const b = await make();
    await db.delete(schema.fleets).where(eq(schema.fleets.id, gone));
    const shown = (await listAll()) as { id: string; fleetIds: string[] }[];
    expect(shown.find((r) => r.id === a)?.fleetIds).toEqual([]);
    expect((await order()).slice(0, 2)).toEqual([b, a]);
  });

  test("equal updates fall back to the latest creation, then name, then id", async () => {
    const at = new Date("2001-01-01T00:00:00Z");
    const later = new Date("2001-01-02T00:00:00Z");
    const old = await place({ name: "AAA", createdAt: at, updatedAt: at });
    const young = await place({ name: "ZZZ", createdAt: later, updatedAt: at });
    const beta = await place({ name: "BBB", createdAt: at, updatedAt: at });
    const dupA = await place({
      id: `ZZD0${uid().toUpperCase()}`,
      name: "BBB",
      createdAt: at,
      updatedAt: at,
    });
    const dupB = await place({
      id: `ZZD1${uid().toUpperCase()}`,
      name: "BBB",
      createdAt: at,
      updatedAt: at,
    });
    const idsBBB = [beta, dupA, dupB].sort();
    expect(
      (await order()).filter((id) => [old, young, ...idsBBB].includes(id))
    ).toEqual([young, old, ...idsBBB]);
  });

  test("a later update beats a later creation", async () => {
    const early = new Date("2002-01-01T00:00:00Z");
    const mid = new Date("2002-01-02T00:00:00Z");
    const late = new Date("2002-01-03T00:00:00Z");
    const edited = await place({
      name: "X",
      createdAt: early,
      updatedAt: late,
    });
    const created = await place({ name: "X", createdAt: mid, updatedAt: mid });
    const off = await place(
      { name: "X", createdAt: late, updatedAt: late },
      false
    );
    expect(
      (await order()).filter((id) => [edited, created, off].includes(id))
    ).toEqual([edited, created, off]);
  });
});

/*
 * The list is paged by the server (ADR-0012): `{ rows, total, page, pageSize }`,
 * never the whole table, with a search on the wall's name and ID and the Status
 * filter in the shared grammar (ADR-0013) (#161).
 */
describe("the paged wall list", () => {
  const pageTag = `${tag} halaman`;
  const mine: string[] = [];
  type Page = {
    rows: { id: string; name: string; active: boolean; kind: string }[];
    total: number;
    page: number;
    pageSize: number;
  };

  const get = (query: string, cookie = admin.cookie) =>
    send("GET", `/devices?${query}`, cookie);
  const pageOf = async (query: string, cookie = admin.cookie) => {
    const res = await get(query, cookie);
    expect(res.status).toBe(200);
    return (await res.json()) as Page;
  };
  const q = (extra = "") =>
    `kind=fleet&q=${encodeURIComponent(pageTag)}${extra}`;

  /** Walls placed straight in the table, so their order is the one asked for. */
  async function place(name: string, values: Record<string, unknown> = {}) {
    const id = newId();
    mine.push(id);
    await db.insert(schema.devices).values({
      id,
      name,
      kind: "fleet",
      ...values,
    });
    return id;
  }

  beforeAll(async () => {
    // Twelve walls, newest first: 01 is the latest change, 12 the oldest.
    for (let i = 1; i <= 12; i++) {
      const at = new Date(Date.UTC(2003, 0, 1, 12 - i));
      await place(`${pageTag} ${String(i).padStart(2, "0")}`, {
        createdAt: at,
        updatedAt: at,
        // Every third wall is switched off.
        active: i % 3 !== 0,
      });
    }
  });

  test("answers rows, the true total, the page and its size", async () => {
    const body = await pageOf(q());
    expect(body.total).toBe(12);
    expect(body.page).toBe(1);
    expect(body.pageSize).toBe(10);
    expect(body.rows).toHaveLength(10);
  });

  test("keeps today's row shape", async () => {
    const [row] = (await pageOf(q("&pageSize=5"))).rows;
    expect(Object.keys(row!).sort()).toEqual(
      [
        "active",
        "cardLayout",
        "createdAt",
        "fleetIds",
        "id",
        "kind",
        "lastSeenAt",
        "lastSeenLabel",
        "layout",
        "name",
        "online",
        "rotateSeconds",
        "slideGrid",
        "sound",
        "subject",
        "unitCodes",
        "unitIds",
      ].sort()
    );
  });

  test("pages never overlap and add up to the whole, switched-off walls last", async () => {
    const seen: string[] = [];
    for (let page = 1; page <= 3; page++) {
      const body = await pageOf(q(`&pageSize=5&page=${page}`));
      expect(body.page).toBe(page);
      expect(body.pageSize).toBe(5);
      expect(body.rows).toHaveLength(page === 3 ? 2 : 5);
      seen.push(...body.rows.map((r) => r.name.slice(-2)));
    }
    // Active walls newest first (01, 02, 04, ...), then the switched-off.
    expect(seen).toEqual([
      "01",
      "02",
      "04",
      "05",
      "07",
      "08",
      "10",
      "11",
      "03",
      "06",
      "09",
      "12",
    ]);
  });

  test("a page past the end answers no rows and the true total", async () => {
    const body = await pageOf(q("&page=9"));
    expect(body.rows).toEqual([]);
    expect(body.total).toBe(12);
    expect(body.page).toBe(9);
  });

  test("refuses a missing kind, a page below one and a size beyond the cap", async () => {
    expect((await get("")).status).toBe(422);
    expect((await get("kind=fleet&page=0")).status).toBe(422);
    expect((await get("kind=fleet&pageSize=101")).status).toBe(422);
    expect((await get("kind=bogus")).status).toBe(422);
  });

  test("searches the name, ignoring case", async () => {
    const body = await pageOf(
      `kind=fleet&q=${encodeURIComponent(pageTag.toUpperCase() + " 07")}`
    );
    expect(body.rows.map((r) => r.name)).toEqual([`${pageTag} 07`]);
    expect(body.total).toBe(1);
  });

  test("searches the ID, ignoring case", async () => {
    const id = await place(`${tag} tanpa kata kunci`);
    const body = await pageOf(
      `kind=fleet&q=${encodeURIComponent(id.toLowerCase())}`
    );
    expect(body.rows.map((r) => r.id)).toEqual([id]);
  });

  test("a search means its characters literally", async () => {
    const odd = await place(`${tag} 100% (a_b)`);
    const percent = await pageOf(
      `kind=fleet&q=${encodeURIComponent("100% (a_b)")}`
    );
    expect(percent.rows.map((r) => r.id)).toEqual([odd]);
    const wild = await pageOf(`kind=fleet&q=${encodeURIComponent("a%b")}`);
    expect(wild.rows.map((r) => r.id)).not.toContain(odd);
  });

  test("lists one kind, never another's", async () => {
    const body = await pageOf(q("&pageSize=25"));
    expect(body.rows.every((r) => r.kind === "fleet")).toBe(true);
    const att = await pageOf(`kind=fitwork&q=${encodeURIComponent(pageTag)}`);
    expect(att.total).toBe(0);
  });

  describe("the Status filter", () => {
    const names = (body: Page) => body.rows.map((r) => r.name.slice(-2)).sort();

    test("in: only the walls with one of the listed statuses", async () => {
      const off = await pageOf(q("&status=in.inactive&pageSize=25"));
      expect(off.total).toBe(4);
      expect(off.rows.every((r) => !r.active)).toBe(true);
      const on = await pageOf(q("&status=in.active&pageSize=25"));
      expect(on.total).toBe(8);
      expect(on.rows.every((r) => r.active)).toBe(true);
    });

    test("notin: the walls without it, so none of is the other one", async () => {
      const notOff = await pageOf(q("&status=notin.inactive&pageSize=25"));
      expect(names(notOff)).toEqual(
        names(await pageOf(q("&status=in.active&pageSize=25")))
      );
      expect((await pageOf(q("&status=notin.active"))).total).toBe(4);
    });

    test("both values narrow nothing, and notin of both is empty", async () => {
      expect((await pageOf(q("&status=in.active,inactive"))).total).toBe(12);
      expect((await pageOf(q("&status=notin.active,inactive"))).total).toBe(0);
    });

    test("the total counts the filtered rows, and a filter returns to what matches", async () => {
      const body = await pageOf(q("&status=in.inactive&pageSize=5&page=1"));
      expect(body.total).toBe(4);
      expect(body.rows).toHaveLength(4);
    });

    test("a malformed or unknown value is ignored, like any unknown parameter", async () => {
      for (const bad of [
        "status=bogus",
        "status=in.bogus",
        "status=in.",
        "status=empty",
        "status=between.1,2",
        "color=red",
      ])
        expect((await pageOf(q(`&${bad}`))).total).toBe(12);
    });
  });
});

describe("the other wall filters", () => {
  const filterTag = `${tag} filtros`;
  const mine: Record<string, string> = {};
  let now = Date.now();
  type Row = { id: string; online: boolean; active: boolean };
  type Page = { rows: Row[]; total: number };

  const pageOf = async (query: string, cookie = admin.cookie) => {
    const res = await send("GET", `/devices?${query}`, cookie);
    expect(res.status).toBe(200);
    return (await res.json()) as Page;
  };
  const q = (extra = "", kind = "fleet") =>
    `kind=${kind}&q=${encodeURIComponent(filterTag)}&pageSize=25${extra}`;
  /** The fixture walls a query returns, by their letters. */
  const lettersOf = (page: Page) =>
    Object.entries(mine)
      .filter(([, id]) => page.rows.some((r) => r.id === id))
      .map(([letter]) => letter)
      .sort()
      .join("");
  const letters = async (extra: string) => lettersOf(await pageOf(q(extra)));

  async function place(letter: string, values: Record<string, unknown>) {
    const id = newId();
    mine[letter] = id;
    await db.insert(schema.devices).values({
      id,
      name: `${filterTag} ${letter}`,
      kind: "fleet",
      ...values,
    });
  }
  const ago = (seconds: number) => new Date(now - seconds * 1000);

  beforeAll(async () => {
    now = Date.now();
    // A: online, sound, slideshow, overlay.
    await place("A", { lastSeenAt: ago(60), sound: true });
    // B: seen five minutes ago: offline. Monitor 2, identity.
    await place("B", {
      lastSeenAt: ago(300),
      layout: "monitor-2",
      cardLayout: "identity",
    });
    // C: never seen. Monitor 4, sound.
    await place("C", { layout: "monitor-4", sound: true });
    // D: switched off, however fresh its heartbeat: the badge says offline.
    await place("D", { active: false, lastSeenAt: ago(10) });
    // E: a unit wall, just inside the window.
    await place("E", { subject: "unit", lastSeenAt: ago(179) });
    // F: just outside it.
    await place("F", { lastSeenAt: ago(181), cardLayout: "identity" });
  });

  describe("Koneksi", () => {
    test("in online: the walls the badge calls online", async () => {
      expect(await letters("&connection=in.online")).toBe("AE");
    });

    test("in offline: never seen, long unseen, and switched off", async () => {
      expect(await letters("&connection=in.offline")).toBe("BCDF");
    });

    test("notin is the other value, and both or neither narrow as expected", async () => {
      expect(await letters("&connection=notin.online")).toBe("BCDF");
      expect(await letters("&connection=notin.offline")).toBe("AE");
      expect(await letters("&connection=in.online,offline")).toBe("ABCDEF");
      expect(await letters("&connection=notin.online,offline")).toBe("");
    });

    test("agrees with the row's own online flag, on every row", async () => {
      const online = await pageOf(q("&connection=in.online"));
      expect(online.rows.every((r) => r.online)).toBe(true);
      const offline = await pageOf(q("&connection=in.offline"));
      expect(offline.rows.every((r) => !r.online)).toBe(true);
    });

    test("is judged at each request: a wall that goes quiet leaves Online", async () => {
      const id = mine.A!;
      expect(await letters("&connection=in.online")).toContain("A");
      await db
        .update(schema.devices)
        .set({ lastSeenAt: ago(600) })
        .where(eq(schema.devices.id, id));
      expect(await letters("&connection=in.online")).not.toContain("A");
      await db
        .update(schema.devices)
        .set({ lastSeenAt: ago(60) })
        .where(eq(schema.devices.id, id));
    });

    test("the boundary is the badge's: under three minutes is online, three minutes is not", async () => {
      const at = new Date();
      setSystemTime(at);
      try {
        const edge = at.getTime() - 3 * 60 * 1000;
        await place("G", { lastSeenAt: new Date(edge + 1) });
        await place("H", { lastSeenAt: new Date(edge) });
        const online = await pageOf(q("&connection=in.online"));
        const offline = await pageOf(q("&connection=in.offline"));
        expect(online.rows.some((r) => r.id === mine.G)).toBe(true);
        expect(online.rows.some((r) => r.id === mine.H)).toBe(false);
        expect(offline.rows.some((r) => r.id === mine.H)).toBe(true);
        expect(offline.rows.some((r) => r.id === mine.G)).toBe(false);
        // The rows say the same of themselves.
        const all = await pageOf(q());
        expect(all.rows.find((r) => r.id === mine.G)!.online).toBe(true);
        expect(all.rows.find((r) => r.id === mine.H)!.online).toBe(false);
      } finally {
        setSystemTime();
        await db
          .delete(schema.devices)
          .where(inArray(schema.devices.id, [mine.G!, mine.H!]));
        delete mine.G;
        delete mine.H;
      }
    });
  });

  describe("Suara", () => {
    test("in yes / in no", async () => {
      expect(await letters("&sound=in.yes")).toBe("AC");
      expect(await letters("&sound=in.no")).toBe("BDEF");
    });

    test("notin is the other value", async () => {
      expect(await letters("&sound=notin.yes")).toBe("BDEF");
      expect(await letters("&sound=notin.no")).toBe("AC");
      expect(await letters("&sound=in.yes,no")).toBe("ABCDEF");
      expect(await letters("&sound=notin.yes,no")).toBe("");
    });
  });

  describe("Subjek", () => {
    test("in fleet (Formasi) / in unit", async () => {
      expect(await letters("&subject=in.fleet")).toBe("ABCDF");
      expect(await letters("&subject=in.unit")).toBe("E");
    });

    test("notin is the other value", async () => {
      expect(await letters("&subject=notin.unit")).toBe("ABCDF");
      expect(await letters("&subject=notin.fleet")).toBe("E");
    });
  });

  describe("Layout", () => {
    test("in: any of the listed layouts", async () => {
      expect(await letters("&layout=in.monitor-2")).toBe("B");
      expect(await letters("&layout=in.monitor-2,monitor-4")).toBe("BC");
      expect(await letters("&layout=in.slideshow")).toBe("ADEF");
    });

    test("notin: none of the listed layouts", async () => {
      expect(await letters("&layout=notin.slideshow")).toBe("BC");
      expect(await letters("&layout=notin.monitor-2,monitor-4")).toBe("ADEF");
    });
  });

  describe("Tampilan kartu", () => {
    test("in overlay / in identity", async () => {
      expect(await letters("&cardLayout=in.identity")).toBe("BF");
      expect(await letters("&cardLayout=in.overlay")).toBe("ACDE");
    });

    test("notin is the other value", async () => {
      expect(await letters("&cardLayout=notin.identity")).toBe("ACDE");
      expect(await letters("&cardLayout=notin.overlay")).toBe("BF");
    });
  });

  test("filters on different fields combine with AND, and the total counts the result", async () => {
    const both = await pageOf(
      q("&connection=in.online&sound=in.yes&layout=in.slideshow")
    );
    expect(lettersOf(both)).toBe("A");
    expect(both.total).toBe(1);
    const status = await pageOf(q("&status=in.active&connection=in.offline"));
    expect(lettersOf(status)).toBe("BCF");
  });

  test("a malformed value, or an operator the field does not take, is ignored", async () => {
    for (const bad of [
      "connection=bogus",
      "connection=in.bogus",
      "connection=empty",
      "sound=in.",
      "sound=in.maybe",
      "subject=between.1,2",
      "layout=in.monitor-9",
      "cardLayout=notempty",
    ])
      expect(await letters(`&${bad}`)).toBe("ABCDEF");
  });

  describe("on Display Attendance", () => {
    let attOnly: { cookie: string };
    const attMine: string[] = [];

    beforeAll(async () => {
      attOnly = await holder({ "display-attendance": "manage" });
      const rows = [
        { n: "on", seen: ago(30), sound: true },
        { n: "off", seen: null, sound: false },
      ];
      for (const r of rows) {
        const id = newId();
        attMine.push(id);
        await db.insert(schema.devices).values({
          id,
          name: `${filterTag} absen ${r.n}`,
          kind: "att",
          lastSeenAt: r.seen,
          sound: r.sound,
        });
      }
    });

    const attQuery = (extra: string) =>
      `kind=att&q=${encodeURIComponent(`${filterTag} absen`)}${extra}`;
    const names = async (extra: string) =>
      (await pageOf(attQuery(extra), attOnly.cookie)).rows
        .map((r) => r.id)
        .sort();

    test("Koneksi and Suara filter the attendance walls", async () => {
      const [on, off] = attMine as [string, string];
      expect(await names("&connection=in.online")).toEqual([on]);
      expect(await names("&connection=in.offline")).toEqual([off]);
      expect(await names("&sound=in.yes")).toEqual([on]);
      expect(await names("&sound=notin.yes")).toEqual([off]);
    });

    test("Subjek, Layout and Tampilan kartu are fleet-only: sent here, they are ignored", async () => {
      const every = [...attMine].sort();
      expect(await names("")).toEqual(every);
      expect(await names("&subject=in.unit")).toEqual(every);
      expect(await names("&layout=in.monitor-4")).toEqual(every);
      expect(await names("&cardLayout=in.identity")).toEqual(every);
      expect(await names("&layout=notin.slideshow")).toEqual(every);
    });
  });
});

/*
 * Each kind's list is governed by the grant on its own menu: a role holding
 * only Display Attendance never reads, lists or learns the IDs of the fleet
 * walls, and the reverse (#161).
 */
describe("the wall list and next-ID per kind's grant", () => {
  let attOnly: { cookie: string };
  let fleetOnly: { cookie: string };
  let fleetView: { cookie: string };
  let attWall = "";

  beforeAll(async () => {
    attOnly = await holder({ "display-attendance": "manage" });
    fleetOnly = await holder({ "display-fleet": "manage" });
    fleetView = await holder({ "display-fleet": "view" });
    attWall = newId();
    await db.insert(schema.devices).values({
      id: attWall,
      name: `${tag} absen`,
      kind: "att",
    });
  });

  test("a holder of only the attendance grant lists attendance walls", async () => {
    const res = await send("GET", "/devices?kind=att", attOnly.cookie);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { rows: { id: string }[] };
    expect(body.rows.map((r) => r.id)).toContain(attWall);
  });

  test("and cannot list fleet walls, nor ask what the next fleet ID is", async () => {
    const list = await send("GET", "/devices?kind=fleet", attOnly.cookie);
    expect(list.status).toBe(403);
    expect(await list.json()).toMatchObject({ code: "forbidden" });
    const next = await send(
      "GET",
      "/devices/next-id?kind=fleet",
      attOnly.cookie
    );
    expect(next.status).toBe(403);
  });

  test("a holder of only the fleet grant lists fleet walls and not attendance walls", async () => {
    expect(
      (await send("GET", "/devices?kind=fleet", fleetOnly.cookie)).status
    ).toBe(200);
    const att = await send("GET", "/devices?kind=att", fleetOnly.cookie);
    expect(att.status).toBe(403);
    expect(
      (await send("GET", "/devices/next-id?kind=att", fleetOnly.cookie)).status
    ).toBe(403);
    const body = (await (
      await send("GET", "/devices?kind=att", attOnly.cookie)
    ).json()) as { rows: { id: string }[] };
    expect(body.rows.length).toBeGreaterThan(0);
  });

  test("a viewer lists the walls but is not offered a new ID", async () => {
    expect(
      (await send("GET", "/devices?kind=fleet", fleetView.cookie)).status
    ).toBe(200);
    expect(
      (await send("GET", "/devices/next-id?kind=fleet", fleetView.cookie))
        .status
    ).toBe(403);
  });

  test("nobody signed in reads neither", async () => {
    expect((await send("GET", "/devices?kind=fleet")).status).toBe(401);
    expect((await send("GET", "/devices/next-id?kind=fleet")).status).toBe(401);
  });
});

/*
 * The next ID is the kind's prefix, the highest number in use plus one, two
 * digits at least. The pure rule has its own tests (device-id.test.ts); here
 * the route is read through the table it reads.
 */
describe("the next wall ID", () => {
  const next = async (kind: string, cookie = admin.cookie) => {
    const res = await send("GET", `/devices/next-id?kind=${kind}`, cookie);
    expect(res.status).toBe(200);
    return ((await res.json()) as { id: string }).id;
  };

  test("is the prefix, the highest number in use plus one", async () => {
    // Numbers this far up are in nobody's way, so the answer is known.
    for (const n of [61, 64, 62])
      await db.insert(schema.devices).values({
        id: `DSP-F${n}`,
        name: `${tag} nomor ${n}`,
        kind: "fleet",
      });
    made.devices.push("DSP-F61", "DSP-F64", "DSP-F62");
    // The gap at 63 is not filled: the highest wins.
    expect(await next("fleet")).toBe("DSP-F65");
  });

  test("moves on when the suggested wall is created, and grows past two digits", async () => {
    const id = await next("fleet");
    const res = await send("POST", "/devices", admin.cookie, {
      id,
      name: `${tag} disarankan`,
      kind: "fleet",
    });
    expect(res.status).toBe(201);
    made.devices.push(id);
    const after = await next("fleet");
    expect(Number(after.replace("DSP-F", ""))).toBe(
      Number(id.replace("DSP-F", "")) + 1
    );
    made.devices.push("DSP-F99");
    await db
      .insert(schema.devices)
      .values({ id: "DSP-F99", name: `${tag} sembilan`, kind: "fleet" });
    expect(await next("fleet")).toBe("DSP-F100");
  });

  test("answers each kind under its own prefix", async () => {
    expect(await next("fitwork")).toMatch(/^DSP-W\d{2,}$/);
  });

  test("requires a kind it knows", async () => {
    expect((await send("GET", "/devices/next-id", admin.cookie)).status).toBe(
      422
    );
    expect(
      (await send("GET", "/devices/next-id?kind=bogus", admin.cookie)).status
    ).toBe(422);
  });
});

/*
 * A wall and its running texts are read in one request and saved in one
 * request, in one transaction (#162): a failed save never leaves a wall
 * without its texts, and a refused new wall can be retried.
 */
describe("a wall and its running texts in one request", () => {
  type Text = { text: string; color: string };
  type Wall = { id: string; runTexts: Text[]; fleetIds: string[] };
  const own = (suffix: string): Text => ({
    text: `${tag} ${suffix}`,
    color: "Oranye",
  });
  const create = (body: Record<string, unknown>) =>
    send("POST", "/devices", admin.cookie, {
      name: tag,
      kind: "fleet",
      ...body,
    });
  const patch = (id: string, body: Record<string, unknown>) =>
    send("PATCH", `/devices/${id}`, admin.cookie, body);
  const read = async (id: string, cookie = admin.cookie) =>
    send("GET", `/devices/${id}`, cookie);
  const textsOf = async (id: string) =>
    (
      await db
        .select({ text: schema.deviceRunTexts.text })
        .from(schema.deviceRunTexts)
        .where(eq(schema.deviceRunTexts.deviceId, id))
    ).map((r) => r.text);
  const wallRows = async (id: string) =>
    db.select().from(schema.devices).where(eq(schema.devices.id, id));
  const attWall = async () => {
    const id = newId();
    await db
      .insert(schema.devices)
      .values({ id, name: `${tag} att`, kind: "att" });
    return id;
  };

  /** A caller who holds one display menu and nothing else. */
  async function holderOf(slug: "display-attendance" | "display-fleet") {
    const [role] = await db
      .insert(schema.roles)
      .values({ slug: `zz-disp-${uid()}`, name: tag, scope: "all" })
      .returning({ id: schema.roles.id });
    made.roles.push(role!.id);
    await db
      .insert(schema.rolePermissions)
      .values({ roleId: role!.id, menuSlug: slug, mode: "manage" });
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

  describe("reading one wall", () => {
    test("brings its running texts in screen order, with its picks", async () => {
      const id = newId();
      const created = await create({
        id,
        fleetIds: [fixtureFleets[1]!, fixtureFleets[0]!],
        runTexts: [own("satu"), { text: `${tag} dua`, color: "Cyan" }],
      });
      expect(created.status).toBe(201);
      const res = await read(id);
      expect(res.status).toBe(200);
      const wall = (await res.json()) as Wall;
      expect(wall.id).toBe(id);
      expect(wall.fleetIds).toEqual([fixtureFleets[1]!, fixtureFleets[0]!]);
      expect(wall.runTexts).toEqual([
        own("satu"),
        { text: `${tag} dua`, color: "Cyan" },
      ]);
    });

    test("a wall with no texts of its own reads an empty list", async () => {
      const id = newId();
      await create({ id });
      expect(((await (await read(id)).json()) as Wall).runTexts).toEqual([]);
    });

    test("is a 404 for an id nothing holds", async () => {
      const res = await read(`ZZD${uid().toUpperCase()}`);
      expect(res.status).toBe(404);
      expect(await res.json()).toMatchObject({ code: "device_not_found" });
    });

    test("needs a signed-in caller", async () => {
      const id = newId();
      await create({ id });
      expect((await send("GET", `/devices/${id}`)).status).toBe(401);
    });

    test("is a 404 for a kind the caller's grants do not cover, either way round", async () => {
      const fleetWall = newId();
      await create({ id: fleetWall });
      const attId = await attWall();
      const attendanceOnly = await holderOf("display-attendance");
      const fleetOnly = await holderOf("display-fleet");

      expect((await read(attId, attendanceOnly)).status).toBe(200);
      expect((await read(fleetWall, attendanceOnly)).status).toBe(404);
      expect((await read(fleetWall, fleetOnly)).status).toBe(200);
      expect((await read(attId, fleetOnly)).status).toBe(404);
    });

    test("is a read: it does not stamp the wall", async () => {
      const id = newId();
      await create({ id });
      const [before] = await wallRows(id);
      await read(id);
      const [after] = await wallRows(id);
      expect(after!.updatedAt.getTime()).toBe(before!.updatedAt.getTime());
    });
  });

  describe("saving", () => {
    test("a create writes the wall and its texts together", async () => {
      const id = newId();
      const res = await create({
        id,
        runTexts: [own("a"), own("b"), { text: "   ", color: "Oranye" }],
      });
      expect(res.status).toBe(201);
      // Blank lines are dropped, the rest keep their order.
      expect(await textsOf(id)).toEqual([`${tag} a`, `${tag} b`]);
      expect(((await (await read(id)).json()) as Wall).runTexts).toEqual([
        own("a"),
        own("b"),
      ]);
    });

    test("an edit replaces the texts, and absent leaves them alone", async () => {
      const id = newId();
      await create({ id, runTexts: [own("lama")] });
      expect((await patch(id, { rotateSeconds: 40 })).status).toBe(200);
      expect(await textsOf(id)).toEqual([`${tag} lama`]);
      expect(
        (await patch(id, { runTexts: [own("baru 1"), own("baru 2")] })).status
      ).toBe(200);
      expect(await textsOf(id)).toEqual([`${tag} baru 1`, `${tag} baru 2`]);
    });

    test("an empty list returns the wall to the master texts", async () => {
      const id = newId();
      await create({ id, runTexts: [own("sendiri")] });
      expect((await effectiveRunTexts(id)).map((r) => r.text)).toEqual([
        `${tag} sendiri`,
      ]);
      expect((await patch(id, { runTexts: [] })).status).toBe(200);
      expect(await textsOf(id)).toEqual([]);
      expect(await effectiveRunTexts(id)).toEqual(
        await effectiveRunTexts(null)
      );
    });

    test("an edit of the texts alone stamps the wall", async () => {
      const id = newId();
      await create({ id });
      const [before] = await wallRows(id);
      await Bun.sleep(5);
      expect((await patch(id, { runTexts: [own("saja")] })).status).toBe(200);
      const [after] = await wallRows(id);
      expect(after!.updatedAt.getTime()).toBeGreaterThan(
        before!.updatedAt.getTime()
      );
    });

    test("a built-in wall takes texts of its own, and nothing else changes", async () => {
      const res = await patch(SUPPORT_DEVICE_ID, {
        runTexts: [own("support")],
      });
      expect(res.status).toBe(200);
      expect(await textsOf(SUPPORT_DEVICE_ID)).toEqual([`${tag} support`]);
      expect((await patch(SUPPORT_DEVICE_ID, { runTexts: [] })).status).toBe(
        200
      );
    });

    test("an attendance wall saves with its texts for the attendance holder", async () => {
      const attendanceOnly = await holderOf("display-attendance");
      const id = newId();
      const res = await send("POST", "/devices", attendanceOnly, {
        id,
        name: tag,
        kind: "att",
        runTexts: [own("att")],
      });
      expect(res.status).toBe(201);
      expect(await textsOf(id)).toEqual([`${tag} att`]);
      // ...and the fleet kind stays out of reach, with texts or without.
      const refused = await send("POST", "/devices", attendanceOnly, {
        id: newId(),
        name: tag,
        kind: "fleet",
        runTexts: [own("x")],
      });
      expect(refused.status).toBe(403);
      const wall = newId();
      await create({ id: wall });
      expect(
        (
          await send("PATCH", `/devices/${wall}`, attendanceOnly, {
            runTexts: [own("x")],
          })
        ).status
      ).toBe(403);
      expect(await textsOf(wall)).toEqual([]);
    });

    test("an edit refused for its picks leaves the texts as they were", async () => {
      const id = newId();
      await create({ id, runTexts: [own("tetap")] });
      const res = await patch(id, {
        subject: "unit",
        runTexts: [own("tidak masuk")],
      });
      expect(res.status).toBe(422);
      expect(await textsOf(id)).toEqual([`${tag} tetap`]);
    });
  });

  describe("a refused create leaves nothing behind", () => {
    test("an ID already in use keeps the other wall's texts and adds none", async () => {
      const id = newId();
      await create({ id, runTexts: [own("asli")] });
      const again = await create({ id, runTexts: [own("tabrakan")] });
      expect(again.status).toBe(409);
      expect(await textsOf(id)).toEqual([`${tag} asli`]);
    });

    test("a reserved ID leaves no wall and no texts", async () => {
      const res = await create({
        id: SPARE_DEVICE_ID,
        runTexts: [own("reserved")],
      });
      expect(res.status).toBe(422);
      expect(await textsOf(SPARE_DEVICE_ID)).not.toContain(`${tag} reserved`);
    });

    test("refused picks leave no wall and no texts, and the retry succeeds", async () => {
      const id = newId();
      const refused = await create({
        id,
        subject: "unit",
        runTexts: [own("gagal")],
      });
      expect(refused.status).toBe(422);
      expect(await wallRows(id)).toHaveLength(0);
      expect(await textsOf(id)).toEqual([]);

      const retried = await create({ id, runTexts: [own("ulang")] });
      expect(retried.status).toBe(201);
      expect(await textsOf(id)).toEqual([`${tag} ulang`]);
    });

    test("a formation that no longer exists leaves no wall and no texts", async () => {
      const id = newId();
      const refused = await create({
        id,
        fleetIds: [crypto.randomUUID()],
        runTexts: [own("gagal")],
      });
      expect(refused.status).toBe(422);
      expect(await refused.json()).toMatchObject({ code: "fleet_not_found" });
      expect(await wallRows(id)).toHaveLength(0);
      expect(await textsOf(id)).toEqual([]);
    });
  });

  describe("the separate running-text routes are gone", () => {
    test("neither the read nor the write of a wall's texts answers", async () => {
      const id = newId();
      await create({ id });
      expect(
        (await send("GET", `/devices/${id}/run-texts`, admin.cookie)).status
      ).toBe(404);
      expect(
        (
          await send("PUT", `/devices/${id}/run-texts`, admin.cookie, {
            runTexts: [own("x")],
          })
        ).status
      ).toBe(404);
      expect(await textsOf(id)).toEqual([]);
    });
  });

  describe("a refusal names the field it belongs to", () => {
    type Refused = {
      code: string;
      issues: { field: string; message: string }[];
    };
    const fieldsOf = async (res: Response) => {
      expect(res.status).toBe(422);
      const body = (await res.json()) as Refused;
      expect(body.code).toBe("validation_failed");
      return body.issues.map((i) => i.field);
    };

    test("an empty ID", async () => {
      expect(await fieldsOf(await create({ id: "" }))).toEqual(["id"]);
    });

    test("an ID of nothing but spaces", async () => {
      expect(await fieldsOf(await create({ id: "   " }))).toEqual(["id"]);
    });

    test("an empty name, on a create and on an edit", async () => {
      expect(await fieldsOf(await create({ id: newId(), name: "" }))).toEqual([
        "name",
      ]);
      const id = newId();
      await create({ id });
      expect(await fieldsOf(await patch(id, { name: "" }))).toEqual(["name"]);
      expect(await fieldsOf(await patch(id, { name: "  " }))).toEqual(["name"]);
    });

    test("a dwell out of range, on both sides and on both routes", async () => {
      for (const rotateSeconds of [2, 601])
        expect(
          await fieldsOf(await create({ id: newId(), rotateSeconds }))
        ).toEqual(["rotateSeconds"]);
      const id = newId();
      await create({ id });
      expect(await fieldsOf(await patch(id, { rotateSeconds: 1 }))).toEqual([
        "rotateSeconds",
      ]);
    });

    test("a unit pick that is no unit, as one field and not one per entry", async () => {
      expect(
        await fieldsOf(
          await create({
            id: newId(),
            subject: "unit",
            unitIds: ["bukan-uuid", "juga-bukan"],
          })
        )
      ).toEqual(["unitIds"]);
    });
  });
});
