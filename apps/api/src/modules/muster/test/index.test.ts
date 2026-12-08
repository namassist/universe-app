/**
 * The allocation schedule — CRUD, and the column that makes a night half
 * possible.
 *
 * The route had no tests at all before the schedule grew a second shift. What
 * is pinned here is mostly what `shift` must do: survive a round trip, be
 * absent rather than invented when the caller says nothing, and be clearable
 * without being confused with "unchanged".
 *
 * Needs the dev Postgres and Redis:
 *   bun --env-file=.env test src/modules/muster/test/index.test.ts
 */

import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  setSystemTime,
  test,
} from "bun:test";
import { Elysia } from "elysia";
import { DEFAULT_SOUND_OFFSET } from "@universe/contracts";
import { and, eq, inArray } from "drizzle-orm";

import { createSession, SESSION_COOKIE } from "../../auth/service";
import { db, schema } from "../../../db/index";
import {
  lastSchedulerTick,
  opsKey,
  recordStageRun,
} from "../../operations-center/service";
import { redis } from "../../../libs/redis";
import { localDate } from "../scheduler";
import { timelineRoutes } from "../index";

const app = new Elysia().use(timelineRoutes);

const uid = () => crypto.randomUUID().slice(0, 8);
const tag = `ZZ Uji Tahap ${uid()}`;

const made = {
  users: [] as string[],
  roles: [] as string[],
  stages: [] as string[],
  sounds: [] as string[],
};

let admin: { cookie: string };
let viewer: { cookie: string };
let soundId = "";

type Stage = {
  id: string;
  name: string;
  at: string;
  action: string;
  shift: "day" | "night" | null;
  active: boolean;
  soundId: string | null;
  soundOffsetMinutes: number;
  createdAt: string;
};

async function makeUser(mode: "view" | "manage") {
  const [role] = await db
    .insert(schema.roles)
    .values({ slug: `zz-timeline-${uid()}`, name: tag, scope: "all" })
    .returning({ id: schema.roles.id });
  made.roles.push(role!.id);
  await db
    .insert(schema.rolePermissions)
    .values([{ roleId: role!.id, menuSlug: "timeline", mode }]);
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

async function create(body: Record<string, unknown>, cookie = admin.cookie) {
  const response = await send("POST", "/timeline", cookie, {
    name: `${tag} ${uid()}`,
    at: "04:45",
    action: "other",
    ...body,
  });
  if (response.status === 201) {
    const row = (await response.clone().json()) as Stage;
    made.stages.push(row.id);
  }
  return response;
}

beforeAll(async () => {
  // modules/muster/test/scheduler.test.ts disconnects the shared client in its teardown, and bun
  // runs every file in one process.
  if (redis.status === "end") await redis.connect();
  admin = await makeUser("manage");
  viewer = await makeUser("view");

  const [sound] = await db
    .insert(schema.sounds)
    .values({
      name: `${tag} bunyi`,
      fileName: `${uid()}.mp3`,
      mimeType: "audio/mpeg",
      sizeBytes: 1,
    })
    .returning({ id: schema.sounds.id });
  soundId = sound!.id;
  made.sounds.push(sound!.id);
});

afterAll(async () => {
  if (made.stages.length)
    await db
      .delete(schema.timelineStages)
      .where(inArray(schema.timelineStages.id, made.stages));
  if (made.sounds.length)
    await db
      .delete(schema.sounds)
      .where(inArray(schema.sounds.id, made.sounds));
  if (made.users.length)
    await db.delete(schema.users).where(inArray(schema.users.id, made.users));
  if (made.roles.length)
    await db.delete(schema.roles).where(inArray(schema.roles.id, made.roles));
});

/* ----------------------------------------------------------------- reset */

describe("re-arming a shift mid-muster", () => {
  test("says nothing was armed when no bus-depart stage governs the shift", async () => {
    /* The windows end at bus departure, so without one there is nothing to
       hold open — and the route must say so rather than opening a window with
       no end, which is the one thing collection must never do. Deactivated
       for the length of this test so it cannot depend on the seed, and so no
       real collection loop starts inside the test process. */
    const governing = await db
      .select({ id: schema.timelineStages.id })
      .from(schema.timelineStages)
      .where(
        and(
          eq(schema.timelineStages.action, "bus-depart"),
          eq(schema.timelineStages.shift, "day"),
          eq(schema.timelineStages.active, true)
        )
      );
    if (governing.length)
      await db
        .update(schema.timelineStages)
        .set({ active: false })
        .where(
          inArray(
            schema.timelineStages.id,
            governing.map((row) => row.id)
          )
        );
    try {
      const response = await send("POST", "/timeline/reset/day", admin.cookie);
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({
        shift: "day",
        collectUntil: null,
        listenUntil: null,
      });
    } finally {
      if (governing.length)
        await db
          .update(schema.timelineStages)
          .set({ active: true })
          .where(
            inArray(
              schema.timelineStages.id,
              governing.map((row) => row.id)
            )
          );
    }
  });

  test("view may not re-arm anything", async () => {
    const response = await send("POST", "/timeline/reset/day", viewer.cookie);
    expect(response.status).toBe(403);
  });

  test("a shift outside the vocabulary is refused", async () => {
    const response = await send("POST", "/timeline/reset/sore", admin.cookie);
    expect(response.status).toBe(422);
  });
});

/* ----------------------------------------------------------------- sound */

describe("the sound a stage announces itself with", () => {
  test("is optional, survives a round trip, and can be cleared", async () => {
    // Silent unless somebody says otherwise: every stage on the wall today.
    const silent = (await (await create({})).json()) as Stage;
    expect(silent.soundId).toBeNull();

    const loud = (await (await create({ soundId })).json()) as Stage;
    expect(loud.soundId).toBe(soundId);

    const cleared = await send("PATCH", `/timeline/${loud.id}`, admin.cookie, {
      soundId: null,
    });
    expect(cleared.status).toBe(200);
    expect(((await cleared.json()) as Stage).soundId).toBeNull();
  });

  test("a patch about the time leaves the sound alone", async () => {
    const stage = (await (await create({ soundId })).json()) as Stage;
    const renamed = await send("PATCH", `/timeline/${stage.id}`, admin.cookie, {
      at: "06:30",
    });
    expect(((await renamed.json()) as Stage).soundId).toBe(soundId);
  });

  test("a sound that does not exist is refused", async () => {
    const response = await create({ soundId: crypto.randomUUID() });
    expect(response.status).toBe(422);
  });
});

describe("when a stage's sound plays (owner, 2026-10-10)", () => {
  test("is two minutes before unless somebody says otherwise", async () => {
    const stage = (await (await create({ soundId })).json()) as Stage;
    expect(stage.soundOffsetMinutes).toBe(DEFAULT_SOUND_OFFSET);
  });

  test("any whole minute from five before to five after round-trips", async () => {
    for (const offset of [-5, 0, 5]) {
      const stage = (await (
        await create({ soundId, soundOffsetMinutes: offset })
      ).json()) as Stage;
      expect(stage.soundOffsetMinutes).toBe(offset);
    }
  });

  test("outside five minutes either way, or not a whole minute, is refused", async () => {
    for (const offset of [-6, 6, 1.5]) {
      const response = await create({ soundId, soundOffsetMinutes: offset });
      expect(response.status).toBe(422);
    }
  });

  test("an edit that omits it leaves it alone", async () => {
    const stage = (await (
      await create({ soundId, soundOffsetMinutes: 4 })
    ).json()) as Stage;
    const renamed = await send("PATCH", `/timeline/${stage.id}`, admin.cookie, {
      name: `${tag} ${uid()}`,
    });
    expect(((await renamed.json()) as Stage).soundOffsetMinutes).toBe(4);
  });

  test("an edit can move it", async () => {
    const stage = (await (await create({ soundId })).json()) as Stage;
    const moved = await send("PATCH", `/timeline/${stage.id}`, admin.cookie, {
      soundOffsetMinutes: -5,
    });
    expect(moved.status).toBe(200);
    expect(((await moved.json()) as Stage).soundOffsetMinutes).toBe(-5);
  });
});

/* ------------------------------------------------------------------ CRUD */

describe("schedule CRUD", () => {
  test("creates a stage and reads it back on the list", async () => {
    const response = await create({
      at: "17:15",
      action: "finger-in",
      shift: "night",
    });
    expect(response.status).toBe(201);
    const created = (await response.json()) as Stage;
    expect(created.at).toBe("17:15");

    const list = (await (
      await send("GET", "/timeline", admin.cookie)
    ).json()) as Stage[];
    expect(list.some((s) => s.id === created.id)).toBe(true);
  });

  test("refuses a name that is only whitespace", async () => {
    expect((await create({ name: "   " })).status).toBe(422);
  });

  test("refuses a time that is not a time", async () => {
    expect((await create({ at: "25:00" })).status).toBe(422);
  });

  test("refuses an action outside the vocabulary", async () => {
    expect((await create({ action: "bikin-kopi" })).status).toBe(422);
  });

  test("edits a stage's time", async () => {
    const created = (await (await create({ at: "05:15" })).json()) as Stage;
    const response = await send(
      "PATCH",
      `/timeline/${created.id}`,
      admin.cookie,
      {
        at: "05:20",
      }
    );
    expect(response.status).toBe(200);
    expect(((await response.json()) as Stage).at).toBe("05:20");
  });

  test("deletes a stage, and says so only once", async () => {
    const created = (await (await create({})).json()) as Stage;
    expect(
      (await send("DELETE", `/timeline/${created.id}`, admin.cookie)).status
    ).toBe(200);
    expect(
      (await send("DELETE", `/timeline/${created.id}`, admin.cookie)).status
    ).toBe(404);
  });
});

/* ----------------------------------------------------------------- shift */

describe("the shift a stage governs", () => {
  test("round-trips day and night", async () => {
    for (const shift of ["day", "night"] as const) {
      const created = (await (await create({ shift })).json()) as Stage;
      expect(created.shift).toBe(shift);
    }
  });

  test("is null when the caller says nothing — never invented", async () => {
    // The whole reason `action` is required on this route: an optional enum
    // injects its first value. `shift` is optional, so it must prove it does
    // not quietly become "day".
    const created = (await (await create({})).json()) as Stage;
    expect(created.shift).toBeNull();
  });

  test("refuses a shift outside the vocabulary", async () => {
    expect((await create({ shift: "sore" })).status).toBe(422);
  });

  test("an edit that omits shift leaves it alone", async () => {
    const created = (await (await create({ shift: "night" })).json()) as Stage;
    const patched = (await (
      await send("PATCH", `/timeline/${created.id}`, admin.cookie, {
        at: "18:00",
      })
    ).json()) as Stage;
    expect(patched.shift).toBe("night");
  });

  test("an explicit null clears it — distinct from omitting it", async () => {
    const created = (await (await create({ shift: "night" })).json()) as Stage;
    const patched = (await (
      await send("PATCH", `/timeline/${created.id}`, admin.cookie, {
        shift: null,
      })
    ).json()) as Stage;
    expect(patched.shift).toBeNull();
  });

  test("two stages carry the same action at different times", async () => {
    // The point of the column: the night's finger-in deadline is the same kind
    // of thing as the day's, and telling them apart must not mean comparing
    // clocks.
    const day = (await (
      await create({ at: "05:15", action: "finger-in", shift: "day" })
    ).json()) as Stage;
    const night = (await (
      await create({ at: "17:15", action: "finger-in", shift: "night" })
    ).json()) as Stage;
    expect(day.action).toBe(night.action);
    expect(day.shift).not.toBe(night.shift);
  });
});

/* ------------------------------------------------------------------ auth */

describe("who may edit the schedule", () => {
  test("refuses an anonymous caller", async () => {
    expect((await send("GET", "/timeline")).status).toBe(401);
  });

  test("a view grant reads but does not write", async () => {
    expect((await send("GET", "/timeline", viewer.cookie)).status).toBe(200);
    expect((await create({}, viewer.cookie)).status).toBe(403);
  });
});

/* ------------------------------------------------------- ordering rules */

/**
 * The two edits that can quietly wreck a morning.
 *
 * A board built before the tap deadline judges people who were still entitled
 * to arrive — and because the stage is claimed once it fires, the wrong board
 * is the one the yard uses until the bus leaves. A pull that opens after its
 * own deadline has a window of nothing, which is how the readings tables went
 * back to standing still.
 *
 * Refused rather than warned: both are misconfigurations with no reading under
 * which they are what somebody meant.
 */
describe("a stage cannot be put out of order", () => {
  const message = async (response: Response) =>
    ((await response.json()) as { message: string }).message;

  test("the board cannot be built before the tap deadline", async () => {
    // The seeded day `finger-in` is 05:25.
    const response = await create({
      at: "05:20",
      action: "spare-validate",
      shift: "day",
    });

    expect(response.status).toBe(422);
    expect(await message(response)).toContain("05:25");
  });

  test("and can be built after it", async () => {
    const response = await create({
      at: "05:40",
      action: "spare-validate",
      shift: "day",
    });
    expect(response.status).toBe(201);
  });

  test("an edit is held to the same rule as a creation", async () => {
    const made = await create({
      at: "05:41",
      action: "spare-validate",
      shift: "day",
    });
    const stage = (await made.json()) as Stage;

    const response = await send(
      "PATCH",
      `/timeline/${stage.id}`,
      admin.cookie,
      {
        at: "05:10",
      }
    );

    expect(response.status).toBe(422);
  });

  test("a pull cannot open after the deadline it runs until", async () => {
    const response = await create({
      at: "05:40",
      action: "finger-ingest",
      shift: "day",
    });

    expect(response.status).toBe(422);
    const said = await message(response);
    expect(said).toContain("Batas finger in");
    expect(said).toMatch(/\d\d:\d\d/);
  });

  /* A stage governing neither shift is the `other` marker, which sits outside
     the muster's order entirely — validating it against a shift's gates would
     invent a relationship nobody stated. */
  test("a stage with no shift is not held to any of it", async () => {
    const response = await create({ at: "05:10", action: "other" });
    expect(response.status).toBe(201);
  });

  /* Deactivating is how a stage is taken out of the schedule, and a stage out
     of the schedule cannot be out of order. */
  test("an inactive stage is not compared against", async () => {
    const response = await create({
      at: "05:20",
      action: "spare-validate",
      shift: "day",
      active: false,
    });
    expect(response.status).toBe(201);
  });
});

/* ------------------------------------------------- a gate already passed */

/*
 * The owner's rule (2026-09-23): a stage may change only before the running
 * muster reaches it. A delete, or a patch that changes what a stage *is*
 * (action, shift), is a change too — deleting today's `finger-in` at 05:40, or
 * turning it into `other`, stops the board and every slip for the shift just
 * as surely as moving it.
 *
 * The clock is pinned to 05:40 local, inside the day muster the seed opens at
 * 04:00 (`shift-start`), so these depend on the seeded timeline.
 */
describe("a gate the running muster has passed", () => {
  const at = (clock: string) => {
    const [hours, minutes] = clock.split(":").map(Number);
    const day = new Date();
    day.setHours(hours!, minutes!, 0, 0);
    return day;
  };

  afterEach(() => setSystemTime());

  const passedDayStage = async () => {
    setSystemTime(at("05:00"));
    const created = (await (
      await create({ at: "05:25", shift: "day" })
    ).json()) as Stage;
    setSystemTime(at("05:40"));
    return created;
  };

  const stillThere = async (id: string) =>
    (
      await db
        .select({ id: schema.timelineStages.id })
        .from(schema.timelineStages)
        .where(eq(schema.timelineStages.id, id))
    ).length === 1;

  test("cannot be deleted, and is still there afterwards", async () => {
    const created = await passedDayStage();
    const response = await send(
      "DELETE",
      `/timeline/${created.id}`,
      admin.cookie
    );
    expect(response.status).toBe(422);
    expect(((await response.json()) as { code: string }).code).toBe(
      "stage_passed"
    );
    expect(await stillThere(created.id)).toBe(true);
  });

  test("cannot change its action or its shift", async () => {
    const created = await passedDayStage();
    for (const body of [{ action: "ftw-deadline" }, { shift: "night" }]) {
      const response = await send(
        "PATCH",
        `/timeline/${created.id}`,
        admin.cookie,
        body
      );
      expect(response.status).toBe(422);
      expect(((await response.json()) as { code: string }).code).toBe(
        "stage_passed"
      );
    }
  });

  test("may still have its sound moved — it governs nobody", async () => {
    const created = await passedDayStage();
    const response = await send(
      "PATCH",
      `/timeline/${created.id}`,
      admin.cookie,
      { soundId, soundOffsetMinutes: 3 }
    );
    expect(response.status).toBe(200);
  });

  test("may still be renamed or given a sound", async () => {
    const created = await passedDayStage();
    const response = await send(
      "PATCH",
      `/timeline/${created.id}`,
      admin.cookie,
      { name: `${tag} ganti nama ${uid()}`, soundId }
    );
    expect(response.status).toBe(200);
  });

  test("may be renamed from a form that echoes every field back", async () => {
    // The Timeline menu sends the whole row on save, unchanged fields
    // included, so only a value that actually differs counts as a change.
    const created = await passedDayStage();
    const response = await send(
      "PATCH",
      `/timeline/${created.id}`,
      admin.cookie,
      {
        name: `${tag} ganti nama ${uid()}`,
        at: created.at,
        action: created.action,
        shift: created.shift,
        active: created.active,
        soundId: created.soundId,
      }
    );
    expect(response.status).toBe(200);
  });

  test("a stage still ahead in the muster can be deleted", async () => {
    setSystemTime(at("05:40"));
    const created = (await (
      await create({ at: "05:50", shift: "day" })
    ).json()) as Stage;
    expect(
      (await send("DELETE", `/timeline/${created.id}`, admin.cookie)).status
    ).toBe(200);
  });

  test("another shift's stage, or one governing none, can be deleted", async () => {
    setSystemTime(at("05:40"));
    for (const body of [{ at: "17:10", shift: "night" }, { at: "05:10" }]) {
      const created = (await (await create(body)).json()) as Stage;
      expect(
        (await send("DELETE", `/timeline/${created.id}`, admin.cookie)).status
      ).toBe(200);
    }
  });
});

/**
 * The running muster as the phone's Superadmin monitor reads it (docs/prd.md,
 * Mobile app → Superadmin: "Timeline: monitor only"). The same stage log the
 * Operations Center reads, behind the person's `timeline` view rather than
 * the ops password.
 *
 * The run recorded here is today's, so it is taken out of the log afterwards,
 * entry for entry, rather than left on the Operations Center for three days.
 */
describe("the running muster, for the phone's monitor", () => {
  const recorded: string[] = [];
  const date = localDate(new Date());

  afterAll(async () => {
    for (const line of recorded)
      await redis.lrem(opsKey(`stages:${date}`), 0, line);
  });

  test("lists each stage on its muster's date with its last run and the scheduler's heartbeat", async () => {
    /* A stage governing neither shift sits on today's muster. */
    const created = (await (await create({ at: "00:01" })).json()) as Stage;
    const at = new Date();
    const stage = {
      id: created.id,
      name: created.name,
      action: "other" as const,
      shift: null,
    };
    await recordStageRun({ date, stage, note: "Uji monitor", ok: false, at });
    recorded.push(
      JSON.stringify({
        at: at.toISOString(),
        date,
        stageId: stage.id,
        name: stage.name,
        action: stage.action,
        shift: stage.shift,
        ok: false,
        note: "Uji monitor",
      })
    );

    const response = await send("GET", "/timeline/runs", viewer.cookie);
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      schedulerLastTick: string | null;
      stages: Array<Record<string, unknown>>;
    };
    expect(body.schedulerLastTick).toBe(await lastSchedulerTick());
    expect(body.stages.find((s) => s.id === created.id)).toMatchObject({
      at: "00:01",
      date,
      due: true,
      fired: false,
      lastRun: { ok: false, note: "Uji monitor" },
    });
  });

  test("needs a session and the timeline menu", async () => {
    expect((await send("GET", "/timeline/runs")).status).toBe(401);

    const [role] = await db
      .insert(schema.roles)
      .values({ slug: `zz-timeline-${uid()}`, name: tag, scope: "all" })
      .returning({ id: schema.roles.id });
    made.roles.push(role!.id);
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
    const response = await send(
      "GET",
      "/timeline/runs",
      `${SESSION_COOKIE}=${session.id}`
    );
    expect(response.status).toBe(403);
  });
});
