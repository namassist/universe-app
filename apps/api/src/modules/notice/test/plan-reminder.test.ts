/**
 * The evening before: what the PLAN says for the person's next shift, never
 * final (docs/prd.md, Mobile app → Notifications on the phone; O3).
 *
 * Worded from the same reading the app's "Unit saya" makes before the board
 * exists (`standing`, plan phase), so the two can never say different things.
 *
 *   bun --env-file=.env test src/modules/notice/test/plan-reminder.test.ts
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { eq, inArray } from "drizzle-orm";

import { db, schema } from "../../../db/index";
import { announcePlanReminders } from "../plan-reminder";
import { makePeople, noticesOf, type People } from "./fixtures";

const HOLDER = "99700001";
const SPARE = "99700002";
const NIGHT = "99700003";
const CLERK = "99700004";
const STANDBY = "99700005";
const BROKEN_HOLDER = "99700006";

const DATE = "1998-11-06";
const EVENING = new Date("1998-11-05T19:00:00");

let people: People;
const units: { id: string; code: string }[] = [];

async function makeUnit(label: string, breakdown = false) {
  const [unitType] = await db.select().from(schema.unitTypes).limit(1);
  const [unitModel] = await db.select().from(schema.unitModels).limit(1);
  const [unitBrand] = await db.select().from(schema.unitBrands).limit(1);
  const [unitClass] = await db.select().from(schema.unitClasses).limit(1);
  const [unit] = await db
    .insert(schema.units)
    .values({
      code: `ZZR-${label}-${crypto.randomUUID().slice(0, 6)}`,
      typeId: unitType!.id,
      modelId: unitModel!.id,
      brandId: unitBrand!.id,
      classId: unitClass!.id,
      // Crewed as support: in allocation without a formation.
      fleetSupport: true,
      breakdown,
    })
    .returning({ id: schema.units.id, code: schema.units.code });
  units.push(unit!);
  return unit!;
}

beforeAll(async () => {
  people = await makePeople("Reminder", [
    { nik: HOLDER, role: "user" },
    { nik: SPARE, role: "user" },
    { nik: NIGHT, role: "user" },
    { nik: CLERK, role: "user", allocated: false },
    { nik: STANDBY, role: "user", status: "standby" },
    { nik: BROKEN_HOLDER, role: "user" },
  ]);
  await people.roster([
    { nik: HOLDER, date: DATE, code: "D" },
    { nik: SPARE, date: DATE, code: "D" },
    { nik: NIGHT, date: DATE, code: "N" },
    { nik: CLERK, date: DATE, code: "D" },
    { nik: STANDBY, date: DATE, code: "D" },
    { nik: BROKEN_HOLDER, date: DATE, code: "D" },
  ]);
  const held = await makeUnit("A");
  const broken = await makeUnit("B", true);
  await db.insert(schema.fleetPlanSlots).values([
    { unitId: held.id, employeeId: people.id(HOLDER) },
    { unitId: broken.id, employeeId: people.id(BROKEN_HOLDER) },
  ]);
});

afterAll(async () => {
  const ids = units.map((u) => u.id);
  await db
    .delete(schema.fleetPlanSlots)
    .where(inArray(schema.fleetPlanSlots.unitId, ids));
  await people.cleanup();
  await db.delete(schema.units).where(inArray(schema.units.id, ids));
});

const reminders = async (nik: string) =>
  (await noticesOf(people.id(nik))).filter((r) => r.kind === "plan-reminder");

describe("the evening's plan reminder", () => {
  test("a holder is told the unit the PLAN gives them, for the shift ahead", async () => {
    await announcePlanReminders(DATE, "day", EVENING, null);
    const [row] = await reminders(HOLDER);
    expect(row).toMatchObject({
      date: DATE,
      shift: "day",
      params: { role: "holder", unit: units[0]!.code },
    });
    expect(row!.availableAt.getTime()).toBe(EVENING.getTime());
  });

  test("somebody with no seat, or whose unit is broken down, is told they are planned spare", async () => {
    expect((await reminders(SPARE))[0]!.params).toEqual({
      role: "spare",
      unit: null,
    });
    expect((await reminders(BROKEN_HOLDER))[0]!.params).toEqual({
      role: "spare",
      unit: null,
    });
  });

  test("nobody allocation is not about, and nobody on the other shift", async () => {
    for (const nik of [NIGHT, CLERK, STANDBY])
      expect(await reminders(nik)).toHaveLength(0);
  });

  test("announced twice, written once", async () => {
    await announcePlanReminders(DATE, "day", EVENING, null);
    expect(await reminders(HOLDER)).toHaveLength(1);
  });

  test("a PLAN with nobody rostered writes nothing and does not throw", async () => {
    const result = await announcePlanReminders(
      "1998-11-30",
      "night",
      EVENING,
      null
    );
    expect(result?.written ?? 0).toBe(0);
    const [any] = await db
      .select({ id: schema.personNotifications.id })
      .from(schema.personNotifications)
      .where(eq(schema.personNotifications.date, "1998-11-30"))
      .limit(1);
    expect(any).toBeUndefined();
  });
});
