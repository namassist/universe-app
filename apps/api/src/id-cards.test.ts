/**
 * The list and the scan are one assembly: asked for everybody at once, it
 * says of each person exactly what it says when asked for them alone.
 *
 * Read against the register as it stands rather than a fixture, because what
 * could go wrong is one person's facts landing on another's card when many are
 * read together — seats, taps, roster days, two shifts at once — and the real
 * register has every kind of card in it. Both readings share one `now`.
 *
 * Needs the dev Postgres:
 *   bun --env-file=.env test src/id-cards.test.ts
 */

import { afterAll, expect, test } from "bun:test";
import { asc, desc, eq, sql } from "drizzle-orm";

import { db, schema } from "./db";
import { getSchemaValidator } from "elysia";

import { idCardsWhere, type IdCard } from "./id-cards";
import { IdCardSchema } from "./routes/schemas";
import { redis } from "./redis";

afterAll(() => redis.disconnect());

/** Up to `n` cards that `keep` picks, spread across the list. */
function sample(cards: IdCard[], keep: (c: IdCard) => boolean, n = 25) {
  const picked = cards.filter(keep);
  const step = Math.max(1, Math.floor(picked.length / n));
  return picked.filter((_, i) => i % step === 0).slice(0, n);
}

/**
 * Now, and an instant inside the latest shift whose board seated anybody: the
 * register today may hold no board and no taps yet, and those are the facts
 * most worth reading for many people at once.
 */
async function instants(): Promise<{ now: Date; seated: boolean }[]> {
  const [seated] = await db
    .select({
      date: schema.fleetActualDocuments.date,
      shift: schema.fleetActualDocuments.shift,
    })
    .from(schema.fleetActualDocuments)
    .where(
      sql`exists (select 1 from ${schema.fleetActualSlots}
        where ${schema.fleetActualSlots.documentId} = ${schema.fleetActualDocuments.id})`
    )
    .orderBy(desc(schema.fleetActualDocuments.date))
    .limit(1);
  const past = seated
    ? [
        {
          now: new Date(
            `${seated.date}T${seated.shift === "day" ? "09:30:00" : "21:00:00"}`
          ),
          seated: true,
        },
      ]
    : [];
  return [{ now: new Date(), seated: false }, ...past];
}

test("each card in the list is the card read alone", async () => {
  for (const { now, seated } of await instants()) {
    const all = await idCardsWhere(undefined, now);
    expect(all.length).toBeGreaterThan(0);
    /* A shift whose board seated people must show it, or the comparison
       below would pass over the cards most worth comparing. */
    if (seated) {
      expect(all.some((c) => c.unitSource === "board")).toBe(true);
      expect(all.some((c) => c.checkInAt !== null)).toBe(true);
    }

    const kinds = [
      sample(all, (c) => c.unitSource === "board" && c.unit !== "SPARE"),
      sample(all, (c) => c.unitSource === "manual"),
      sample(all, (c) => c.unitSource === "plan"),
      sample(all, (c) => c.unit === "SPARE"),
      sample(all, (c) => c.unitReason === "off"),
      sample(all, (c) => c.unitReason === "employee-not-active"),
      sample(all, (c) => c.unitReason === "position-not-allocated"),
      sample(all, (c) => c.checkInAt !== null),
      sample(all, (c) => c.upcomingRoster.length > 0),
      sample(all, (c) => c.status !== "aktif"),
      sample(all, () => true),
    ];
    const picked = [...new Map(kinds.flat().map((c) => [c.nik, c])).values()];

    for (const card of picked) {
      const [alone] = await idCardsWhere(
        eq(schema.employees.nik, card.nik),
        now
      );
      expect(alone).toEqual(card);
    }
  }
}, 180_000);

test("nobody selected is an empty list", async () => {
  expect(
    await idCardsWhere(eq(schema.employees.nik, "zz-nobody"), new Date())
  ).toEqual([]);
});

test("the list is the register in the database's own NIK order, once each", async () => {
  const niks = (await idCardsWhere(undefined, new Date())).map((c) => c.nik);
  const register = await db
    .select({ nik: schema.employees.nik })
    .from(schema.employees)
    .orderBy(asc(schema.employees.nik));
  expect(niks).toEqual(register.map((r) => r.nik));
}, 60_000);

/* A half-configured timeline names no running shift, and the card leaves
   today's half empty rather than guessing it — still in the card's shape,
   which the list route sends past Elysia's response check. */
test("with no running shift, today's half of every card is empty", async () => {
  const [someone] = await db
    .select({ nik: schema.employees.nik })
    .from(schema.employees)
    .limit(1);
  const [card] = await idCardsWhere(
    eq(schema.employees.nik, someone!.nik),
    new Date(),
    async () => ({ day: null, night: null })
  );
  expect(getSchemaValidator(IdCardSchema)!.Check(card)).toBe(true);
  expect(card!.nik).toBe(someone!.nik);
  expect([
    card!.shift,
    card!.roster,
    card!.unit,
    card!.unitSource,
    card!.unitReason,
    card!.checkInAt,
  ]).toEqual([null, null, null, null, null, null]);
  expect(card!.upcomingRoster).toEqual([]);
});
