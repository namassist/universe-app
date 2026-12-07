/**
 * The ID card scan: what a card answers, and whose card a person may read.
 *
 * The assembly is tested through the route rather than under it, because what
 * is worth being wrong about here is the scope — a screen that resolves any
 * NIK is a way to read the register, and that is decided in the where clause.
 *
 * Needs the dev Postgres and Redis:
 *   bun --env-file=.env test src/modules/ticket/test/id-card.test.ts
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Elysia, getSchemaValidator } from "elysia";
import { and, eq, inArray, ne } from "drizzle-orm";

import {
  createSession,
  DEVICE_COOKIE,
  SESSION_COOKIE,
} from "../../auth/service";
import { currentShift, type ShiftNow } from "../../../current-shift";
import { db, schema } from "../../../db/index";
import { shiftGates } from "../../../stage-time";
import { deletePhoto, writePhoto } from "../../../libs/storage";
import { idCardRoutes } from "../id-card";
import { IdCardSchema } from "../../../libs/schemas";

const app = new Elysia().use(idCardRoutes);

const uid = () => crypto.randomUUID().slice(0, 8);
const tag = `ZZ Uji Kartu ${uid()}`;
const digits = () =>
  `9${String(Math.floor(Math.random() * 1e9)).padStart(9, "0")}`;

const made = {
  users: [] as string[],
  roles: [] as string[],
  devices: [] as string[],
  employees: [] as string[],
  simperTypes: [] as string[],
};

/** Two people in two departments — the whole point of the scope test. */
const nikA = digits();
const nikB = digits();
const photoFile = `zz-kartu-${uid()}.jpg`;

const get = (
  path: string,
  cookie?: string,
  headers: Record<string, string> = {}
) =>
  app.handle(
    new Request(`http://localhost${path}`, {
      headers: cookie ? { cookie, ...headers } : headers,
    })
  );

/* An account's NIK is unique, so a reader with one is made once and reused. */
const readers = new Map<string, string>();

async function makeUser(scope: "all" | "dept", nik?: string) {
  const key = `${scope}|${nik ?? ""}`;
  if (nik && readers.has(key)) return readers.get(key)!;
  const [role] = await db
    .insert(schema.roles)
    .values({ slug: `zz-kartu-${uid()}`, name: tag, scope })
    .returning({ id: schema.roles.id });
  made.roles.push(role!.id);
  await db
    .insert(schema.rolePermissions)
    .values([{ roleId: role!.id, menuSlug: "scan-id", mode: "view" }]);
  const [user] = await db
    .insert(schema.users)
    .values({
      email: `zz-${uid()}@uji.local`,
      name: tag,
      passwordHash: "x",
      roleId: role!.id,
      nik: nik ?? null,
      mustChangePassword: false,
    })
    .returning({ id: schema.users.id });
  made.users.push(user!.id);
  const session = await createSession("user", user!.id, "cookie");
  const cookie = `${SESSION_COOKIE}=${session.id}`;
  if (nik) readers.set(key, cookie);
  return cookie;
}

beforeAll(async () => {
  const [seed] = await db
    .select({
      companyId: schema.employees.companyId,
      positionId: schema.employees.positionId,
      departmentId: schema.employees.departmentId,
    })
    .from(schema.employees)
    .limit(1);
  const [simperType] = await db
    .insert(schema.simperTypes)
    .values({ name: `${tag} Permanen` })
    .returning({ id: schema.simperTypes.id });
  made.simperTypes.push(simperType!.id);
  /* A department that is genuinely not the first one's, so "somebody else's
     card" is a real case rather than two rows that happen to share one. */
  const [otherDept] = await db
    .select({ id: schema.departments.id })
    .from(schema.departments)
    .where(ne(schema.departments.id, seed!.departmentId))
    .limit(1);
  const rows = await db
    .insert(schema.employees)
    .values([
      {
        ...seed!,
        nik: nikA,
        name: `${tag} A`,
        photoFileName: photoFile,
        simperTypeId: simperType!.id,
        simperNo: "SMP-2024-00871",
        simperExp: "2027-03-31",
      },
      { ...seed!, nik: nikB, name: `${tag} B`, departmentId: otherDept!.id },
    ])
    .returning({ id: schema.employees.id });
  made.employees.push(...rows.map((r) => r.id));
  await writePhoto(photoFile, new Uint8Array([0xff, 0xd8, 0xff]).buffer);
});

afterAll(async () => {
  if (made.employees.length)
    await db
      .delete(schema.employees)
      .where(inArray(schema.employees.id, made.employees));
  if (made.simperTypes.length)
    await db
      .delete(schema.simperTypes)
      .where(inArray(schema.simperTypes.id, made.simperTypes));
  if (made.users.length)
    await db.delete(schema.users).where(inArray(schema.users.id, made.users));
  if (made.roles.length)
    await db.delete(schema.roles).where(inArray(schema.roles.id, made.roles));
  if (made.devices.length)
    await db
      .delete(schema.devices)
      .where(inArray(schema.devices.id, made.devices));
  await deletePhoto(photoFile);
});

describe("who may read a card", () => {
  test("no session gets 401", async () => {
    expect((await get(`/id-card/${nikA}`)).status).toBe(401);
    expect((await get(`/id-card/${nikA}/photo`)).status).toBe(401);
  });

  test("a paired screen is not a reader: kiosks never reach the register", async () => {
    const id = `ZZK${uid().toUpperCase()}`;
    await db.insert(schema.devices).values({ id, name: tag, kind: "att" });
    made.devices.push(id);
    const session = await createSession("device", id, "cookie");
    const cookie = `${DEVICE_COOKIE}=${session.id}`;
    expect((await get(`/id-card/${nikA}`, cookie)).status).toBe(403);
    expect((await get(`/id-card/${nikA}/photo`, cookie)).status).toBe(403);
  });

  test("a scope of all reads any card", async () => {
    const cookie = await makeUser("all");
    expect((await get(`/id-card/${nikA}`, cookie)).status).toBe(200);
    expect((await get(`/id-card/${nikB}`, cookie)).status).toBe(200);
  });

  /* A Manajer is scoped to his own department (owner, 2026-09-20): his own
     people resolve, everybody else's card is a 404 — the same 404 as a NIK
     that does not exist, because which is which is not his to learn. */
  test("a department scope reads its own people and nobody else's", async () => {
    const cookie = await makeUser("dept", nikA);
    expect((await get(`/id-card/${nikA}`, cookie)).status).toBe(200);
    expect((await get(`/id-card/${nikB}`, cookie)).status).toBe(404);
    expect((await get(`/id-card/${nikB}/photo`, cookie)).status).toBe(404);
  });

  test("a NIK nobody holds is a 404, whatever the scope", async () => {
    const cookie = await makeUser("all");
    expect((await get(`/id-card/${digits()}`, cookie)).status).toBe(404);
  });
});

describe("what the card says", () => {
  test("who the person is, and where the muster put them", async () => {
    const cookie = await makeUser("all");
    const body = (await (await get(`/id-card/${nikA}`, cookie)).json()) as {
      nik: string;
      name: string;
      photoFile: string | null;
      department: string | null;
      position: string | null;
      simper: string[];
      roster: string | null;
      upcomingRoster: unknown[];
      unitClassName: string | null;
      unitTypeName: string | null;
      unitKind: string | null;
      shift: string | null;
      unit: string | null;
      area: string | null;
      bus: string | null;
      checkInAt: string | null;
    };
    expect(body.nik).toBe(nikA);
    expect(body.name).toBe(`${tag} A`);
    expect(body.photoFile).toBe(photoFile);
    expect(body.department).not.toBeNull();
    expect(body.position).not.toBeNull();
    /* Nothing was arranged for this person today, and the card invents
       nothing: no roster, no seat, no tap. */
    expect(body.roster).toBeNull();
    expect(body.upcomingRoster).toEqual([]);
    expect(body.unit).toBeNull();
    // No unit, so nothing to draw: SPARE and nothing have no identity.
    expect([body.unitClassName, body.unitTypeName, body.unitKind]).toEqual([
      null,
      null,
      null,
    ]);
    expect(body.checkInAt).toBeNull();
  });

  /* The card itself, as the Profil screen shows it: its number, its type by
     name, one expiry for every code on it. */
  test("the SIMPER card the person holds", async () => {
    const cookie = await makeUser("all");
    const body = (await (await get(`/id-card/${nikA}`, cookie)).json()) as {
      simperNo: string | null;
      simperTypeName: string | null;
      simperExp: string | null;
    };
    expect(body.simperNo).toBe("SMP-2024-00871");
    expect(body.simperTypeName).toBe(`${tag} Permanen`);
    expect(body.simperExp).toBe("2027-03-31");
  });

  test("no SIMPER card on file reads as nulls, not blanks", async () => {
    const cookie = await makeUser("all");
    const body = (await (await get(`/id-card/${nikB}`, cookie)).json()) as {
      simperNo: string | null;
      simperTypeName: string | null;
      simperExp: string | null;
    };
    expect(body.simperNo).toBeNull();
    expect(body.simperTypeName).toBeNull();
    expect(body.simperExp).toBeNull();
  });

  /* A ready path for the phone, which has no business assembling one from a
     stored file name; the file name rides along so a replaced photo is a new
     URL. */
  test("where the photo is fetched from, or null without one", async () => {
    const cookie = await makeUser("all");
    const withPhoto = (await (
      await get(`/id-card/${nikA}`, cookie)
    ).json()) as {
      photoUrl: string | null;
    };
    expect(withPhoto.photoUrl).toBe(
      `/v1/id-card/${nikA}/photo?v=${encodeURIComponent(photoFile)}`
    );
    const without = (await (await get(`/id-card/${nikB}`, cookie)).json()) as {
      photoUrl: string | null;
    };
    expect(without.photoUrl).toBeNull();
  });

  test("a card is read by its digits, however the barcode wrote them", async () => {
    const cookie = await makeUser("all");
    // Leading zeros and a prefix are what the cards carry; the register holds
    // the plain number.
    const res = await get(`/id-card/KBE-UDU-000${nikA}`, cookie);
    expect(res.status).toBe(200);
    expect(((await res.json()) as { nik: string }).nik).toBe(nikA);
  });

  test("the photo of somebody the reader may see", async () => {
    const cookie = await makeUser("all");
    const res = await get(`/id-card/${nikA}/photo`, cookie);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("image/");
  });
});

/*
 * Every card a reader may open, for scanning without signal (2026-12-02).
 * What matters is that it is the per-card route many times over — the same
 * people, the same shape, the same words — and that a phone re-checking an
 * unchanged list is told so without downloading it again.
 */
describe("the list for scanning offline", () => {
  type CardList = { generatedAt: string; cards: Record<string, unknown>[] };
  const list = async (res: Response): Promise<CardList> =>
    res.headers.get("content-encoding") === "gzip"
      ? JSON.parse(
          new TextDecoder().decode(
            Bun.gunzipSync(new Uint8Array(await res.arrayBuffer()))
          )
        )
      : ((await res.json()) as CardList);
  const niksOf = (body: CardList) => body.cards.map((c) => c.nik as string);

  test("no session gets 401, and a paired screen is not a reader", async () => {
    expect((await get("/id-card/")).status).toBe(401);
    const id = `ZZK${uid().toUpperCase()}`;
    await db.insert(schema.devices).values({ id, name: tag, kind: "att" });
    made.devices.push(id);
    const session = await createSession("device", id, "cookie");
    expect(
      (await get("/id-card/", `${DEVICE_COOKIE}=${session.id}`)).status
    ).toBe(403);
  });

  test("every card in the shape of the per-card route, in NIK order", async () => {
    const cookie = await makeUser("all");
    const res = await get("/id-card/", cookie);
    expect(res.status).toBe(200);
    const body = await list(res);
    expect(Number.isNaN(Date.parse(body.generatedAt))).toBe(false);
    expect(niksOf(body)).toContain(nikA);
    expect(niksOf(body)).toContain(nikB);
    expect(niksOf(body)).toEqual([...niksOf(body)].sort());
    /* The body leaves as bytes, past Elysia's response check, so the shape
       is held to the schema here. */
    const shape = getSchemaValidator(IdCardSchema)!;
    for (const card of body.cards) expect(shape.Check(card)).toBe(true);
    for (const nik of [nikA, nikB]) {
      const one = (await (
        await get(`/id-card/${nik}`, cookie)
      ).json()) as Record<string, unknown>;
      expect(body.cards.find((c) => c.nik === nik)).toEqual(one);
    }
  });

  test("a department scope lists its own people and nobody else's", async () => {
    const cookie = await makeUser("dept", nikA);
    const body = await list(await get("/id-card/", cookie));
    expect(niksOf(body)).toContain(nikA);
    expect(niksOf(body)).not.toContain(nikB);
    const own = body.cards.find((c) => c.nik === nikA)!.department;
    expect(body.cards.every((c) => c.department === own)).toBe(true);
  });

  test("a scope that resolves to nobody is an empty list, not a 404", async () => {
    const cookie = await makeUser("dept", digits());
    const res = await get("/id-card/", cookie);
    expect(res.status).toBe(200);
    expect((await list(res)).cards).toEqual([]);
  });

  test("an unchanged list answers 304, and a changed one a new ETag", async () => {
    const cookie = await makeUser("dept", nikA);
    const first = await get("/id-card/", cookie);
    const etag = first.headers.get("etag")!;
    expect(etag).toMatch(/^W\/"[0-9a-f]+"$/);
    expect(first.headers.get("cache-control")).toBe("private, no-cache");

    /* `generatedAt` moves on every request; the tag must not. */
    const again = await get("/id-card/", cookie, { "if-none-match": etag });
    expect(again.status).toBe(304);
    expect(await again.text()).toBe("");
    expect(again.headers.get("etag")).toBe(etag);

    await db
      .update(schema.employees)
      .set({ name: `${tag} A diganti` })
      .where(eq(schema.employees.nik, nikA));
    try {
      const changed = await get("/id-card/", cookie, { "if-none-match": etag });
      expect(changed.status).toBe(200);
      expect(changed.headers.get("etag")).not.toBe(etag);
    } finally {
      await db
        .update(schema.employees)
        .set({ name: `${tag} A` })
        .where(eq(schema.employees.nik, nikA));
    }
  });

  test("gzip when the phone accepts it, plain when it does not", async () => {
    const cookie = await makeUser("dept", nikA);
    const zipped = await get("/id-card/", cookie, {
      "accept-encoding": "gzip, deflate",
    });
    expect(zipped.headers.get("content-encoding")).toBe("gzip");
    expect(zipped.headers.get("vary")).toContain("accept-encoding");
    const plain = await get("/id-card/", cookie);
    expect(plain.headers.get("content-encoding")).toBeNull();
    expect(zipped.headers.get("etag")).toBe(plain.headers.get("etag"));
    expect((await list(zipped)).cards).toEqual((await list(plain)).cards);
  });
});

/*
 * The shift a card is about is the scanned person's own, not the site's
 * (2026-11-30). A night operator scanned at 15:12, while the site still ran
 * the day shift, read "Shift D", SPARE and the day board's ride — on the same
 * minute their own Home said N and their planned unit.
 *
 * The running shift is read here as the route reads it, so the test holds at
 * any hour of the day.
 */
describe("which shift the card is about", () => {
  const nikNext = digits();
  const nikOff = digits();
  /* An Operator DT on standby, rostered to the running shift (2026-12-01). */
  const nikStandby = digits();
  /* Gone from the site, and off today: the card read "off" and nothing said
     they no longer work here (mobile, 2026-12-02). */
  const nikGone = digits();
  let running: ShiftNow;
  let next: ShiftNow;
  let positionId: string;
  let rosterId: string;

  beforeAll(async () => {
    const now = currentShift(new Date(), await shiftGates());
    if (!now) throw new Error("the dev timeline names no running shift");
    running = now;
    next =
      running.shift === "day"
        ? { date: running.date, shift: "night" }
        : {
            date: new Date(Date.parse(`${running.date}T00:00:00Z`) + 86_400_000)
              .toISOString()
              .slice(0, 10),
            shift: "day",
          };

    const [seed] = await db
      .select({
        companyId: schema.employees.companyId,
        departmentId: schema.employees.departmentId,
      })
      .from(schema.employees)
      .limit(1);
    const [position] = await db
      .insert(schema.positions)
      .values({
        name: `${tag} Operator`,
        departmentId: seed!.departmentId,
        fleetAllocation: true,
      })
      .returning({ id: schema.positions.id });
    positionId = position!.id;
    const people = await db
      .insert(schema.employees)
      .values(
        [nikNext, nikOff, nikStandby, nikGone].map((nik) => ({
          ...seed!,
          positionId,
          nik,
          name: `${tag} ${nik}`,
          status:
            nik === nikStandby
              ? ("standby" as const)
              : nik === nikGone
                ? ("nonaktif" as const)
                : ("aktif" as const),
        }))
      )
      .returning({ id: schema.employees.id, nik: schema.employees.nik });
    made.employees.push(...people.map((p) => p.id));
    const idOf = (nik: string) => people.find((p) => p.nik === nik)!.id;

    /* A month nobody else's document holds, so the one-in-force rule is not
       tripped; `roster_days` is read by date, not by the document's month. */
    const [roster] = await db
      .insert(schema.rosterDocuments)
      .values({
        departmentId: seed!.departmentId,
        month: "1997-01-01",
        fileName: `${tag}.xlsx`,
      })
      .returning({ id: schema.rosterDocuments.id });
    rosterId = roster!.id;
    const code = (s: ShiftNow): "D" | "N" => (s.shift === "day" ? "D" : "N");
    await db.insert(schema.rosterDays).values([
      /* Rostered to the shift after the running one, and to nothing else. */
      {
        documentId: rosterId,
        employeeId: idOf(nikNext),
        date: next.date,
        code: code(next),
      },
      /* Rostered and in an allocated position, but on standby. */
      {
        documentId: rosterId,
        employeeId: idOf(nikStandby),
        date: running.date,
        code: code(running),
      },
      /* Off today, and no longer working here at all. */
      {
        documentId: rosterId,
        employeeId: idOf(nikGone),
        date: running.date,
        code: "OFF" as const,
      },
      /* Off on both: the board never takes them. */
      {
        documentId: rosterId,
        employeeId: idOf(nikOff),
        date: running.date,
        code: "OFF" as const,
      },
      ...(next.date === running.date
        ? []
        : [
            {
              documentId: rosterId,
              employeeId: idOf(nikOff),
              date: next.date,
              code: "OFF" as const,
            },
          ]),
    ]);
  });

  afterAll(async () => {
    if (rosterId)
      await db
        .delete(schema.rosterDocuments)
        .where(eq(schema.rosterDocuments.id, rosterId));
    const ids = made.employees.splice(0);
    if (ids.length)
      await db
        .delete(schema.employees)
        .where(inArray(schema.employees.id, ids));
    if (positionId)
      await db
        .delete(schema.positions)
        .where(eq(schema.positions.id, positionId));
  });

  type Card = {
    shift: string | null;
    roster: string | null;
    unit: string | null;
    unitSource: string | null;
    unitReason: string | null;
    area: string | null;
    bus: string | null;
  };

  test("a person rostered to the next shift is read on it, as their Home is", async () => {
    const cookie = await makeUser("all");
    const body = (await (
      await get(`/id-card/${nikNext}`, cookie)
    ).json()) as Card;
    expect(body.shift).toBe(next.shift);
    expect(body.roster).toBe(next.shift === "day" ? "D" : "N");
    /* No plan seat was arranged, so they are where the spares come from —
       decided only once that shift's board exists. */
    const [board] = await db
      .select({ id: schema.fleetActualDocuments.id })
      .from(schema.fleetActualDocuments)
      .where(
        and(
          eq(schema.fleetActualDocuments.date, next.date),
          eq(schema.fleetActualDocuments.shift, next.shift)
        )
      )
      .limit(1);
    expect(body.unit).toBe("SPARE");
    expect(body.unitSource).toBe(board ? "board" : "plan");
    expect(body.unitReason).toBeNull();
  });

  test("a person off today is not called SPARE", async () => {
    const cookie = await makeUser("all");
    const body = (await (
      await get(`/id-card/${nikOff}`, cookie)
    ).json()) as Card;
    expect(body.shift).toBe(running.shift);
    expect(body.roster).toBe("OFF");
    expect([body.unit, body.unitSource, body.area, body.bus]).toEqual([
      null,
      null,
      null,
      null,
    ]);
    expect(body.unitReason).toBe("off");
  });

  /* The card said nothing at all for a standby operator: a supervisor could
     not tell standby from a position outside allocation (2026-12-01). */
  test("a standby operator holds nothing, and the card says it is their status", async () => {
    const cookie = await makeUser("all");
    const body = (await (
      await get(`/id-card/${nikStandby}`, cookie)
    ).json()) as Card;
    expect(body.shift).toBe(running.shift);
    expect(body.roster).toBe(running.shift === "day" ? "D" : "N");
    expect(body.unit).toBeNull();
    expect(body.unitReason).toBe("employee-not-active");
  });

  /* `unitReason` is about the shift, and an off day outranks the status, so
     only `status` can say that somebody no longer works here (2026-12-02). */
  test("the card names the employee status, whatever the shift says", async () => {
    const cookie = await makeUser("all");
    const gone = (await (
      await get(`/id-card/${nikGone}`, cookie)
    ).json()) as Card & { status: string };
    expect(gone.status).toBe("nonaktif");
    expect(gone.unitReason).toBe("off");

    const standby = (await (
      await get(`/id-card/${nikStandby}`, cookie)
    ).json()) as Card & { status: string };
    expect(standby.status).toBe("standby");

    const active = (await (
      await get(`/id-card/${nikOff}`, cookie)
    ).json()) as Card & { status: string };
    expect(active.status).toBe("aktif");
  });
});
