/**
 * A standing PLAN pairing changed: the person is told once per write
 * (docs/prd.md, Mobile app → Notifications on the phone; O2b).
 *
 *   bun --env-file=.env test src/modules/notice/test/plan-changed.test.ts
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { inArray } from "drizzle-orm";

import { db, schema } from "../../../db/index";
import { announcePlanChanges, groupPlanChanges } from "../plan-changed";
import { makePeople, noticesOf, type People } from "./fixtures";

describe("one notice per person per write", () => {
  const codeOf = new Map([
    ["u1", "DT1"],
    ["u2", "DT2"],
    ["u3", "DT3"],
  ]);

  test("a move is one notice: off one unit, onto another", () => {
    expect(
      groupPlanChanges(
        [
          { employeeId: "a", unitId: "u1", action: "released" },
          { employeeId: "a", unitId: "u2", action: "assigned" },
        ],
        codeOf
      )
    ).toEqual([{ employeeId: "a", assigned: ["DT2"], released: ["DT1"] }]);
  });

  test("a unit both released and assigned in the same write is no change", () => {
    expect(
      groupPlanChanges(
        [
          { employeeId: "a", unitId: "u1", action: "released" },
          { employeeId: "a", unitId: "u1", action: "assigned" },
          { employeeId: "b", unitId: "u3", action: "assigned" },
        ],
        codeOf
      )
    ).toEqual([{ employeeId: "b", assigned: ["DT3"], released: [] }]);
  });

  test("a unit whose code cannot be read is left out rather than named blank", () => {
    expect(
      groupPlanChanges(
        [{ employeeId: "a", unitId: "gone", action: "assigned" }],
        codeOf
      )
    ).toEqual([]);
  });
});

describe("announcing a PLAN write", () => {
  const HOLDER = "99500001";
  const NEWCOMER = "99500002";
  const NO_ACCOUNT = "99500003";
  const NOW = new Date("1998-09-01T10:00:00");
  let people: People;
  const units: { id: string; code: string }[] = [];

  beforeAll(async () => {
    people = await makePeople("Plan", [
      { nik: HOLDER, role: "user" },
      { nik: NEWCOMER, role: "user" },
      { nik: NO_ACCOUNT, role: null },
    ]);
    const [unitType] = await db.select().from(schema.unitTypes).limit(1);
    const [unitModel] = await db.select().from(schema.unitModels).limit(1);
    const [unitBrand] = await db.select().from(schema.unitBrands).limit(1);
    const [unitClass] = await db.select().from(schema.unitClasses).limit(1);
    const made = await db
      .insert(schema.units)
      .values(
        ["A", "B"].map((x) => ({
          code: `ZZP-${x}-${crypto.randomUUID().slice(0, 6)}`,
          typeId: unitType!.id,
          modelId: unitModel!.id,
          brandId: unitBrand!.id,
          classId: unitClass!.id,
        }))
      )
      .returning({ id: schema.units.id, code: schema.units.code });
    units.push(...made);
  });

  afterAll(async () => {
    await people.cleanup();
    await db.delete(schema.units).where(
      inArray(
        schema.units.id,
        units.map((u) => u.id)
      )
    );
  });

  test("tells each person with an account what they now hold, with the source", async () => {
    await announcePlanChanges(
      [
        {
          employeeId: people.id(HOLDER),
          unitId: units[0]!.id,
          action: "released",
        },
        {
          employeeId: people.id(NEWCOMER),
          unitId: units[0]!.id,
          action: "assigned",
        },
        {
          employeeId: people.id(NO_ACCOUNT),
          unitId: units[1]!.id,
          action: "assigned",
        },
      ],
      "reset",
      NOW,
      null
    );

    const [released] = await noticesOf(people.id(HOLDER));
    expect(released).toMatchObject({
      kind: "plan-changed",
      date: "1998-09-01",
      shift: null,
      params: { assigned: [], released: [units[0]!.code], source: "reset" },
    });
    const [assigned] = await noticesOf(people.id(NEWCOMER));
    expect(assigned!.params).toEqual({
      assigned: [units[0]!.code],
      released: [],
      source: "reset",
    });
    expect(await noticesOf(people.id(NO_ACCOUNT))).toHaveLength(0);
  });

  test("a second write is a second notice", async () => {
    await announcePlanChanges(
      [
        {
          employeeId: people.id(HOLDER),
          unitId: units[1]!.id,
          action: "assigned",
        },
      ],
      "board",
      NOW,
      null
    );
    expect(await noticesOf(people.id(HOLDER))).toHaveLength(2);
  });
});
