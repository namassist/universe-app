/**
 * A SIMPER running out: told at 30, 7, 3 and 1 day before, once each
 * (docs/prd.md, Mobile app → Notifications on the phone; O6).
 *
 *   bun --env-file=.env test src/modules/notice/test/simper.test.ts
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";

import { db, schema } from "../../../db/index";
import { addDays, announceSimperExpiries, simperMark } from "../simper";
import { makePeople, noticesOf, type People } from "./fixtures";

const TODAY = "1998-12-01";
const at = (date: string) => new Date(`${date}T07:00:00`);

const IN_7 = "99800001";
const IN_30 = "99800002";
const IN_5 = "99800003";
const NONAKTIF_IN_7 = "99800004";
const NO_ACCOUNT_IN_1 = "99800005";
const RENEWED = "99800006";
const IN_45 = "99800007";
const EXPIRED = "99800008";

let people: People;

beforeAll(async () => {
  people = await makePeople("Simper", [
    { nik: IN_7, role: "user", simperExp: "1998-12-08" },
    { nik: IN_30, role: "user", simperExp: "1998-12-31" },
    { nik: IN_5, role: "user", simperExp: "1998-12-06" },
    {
      nik: NONAKTIF_IN_7,
      role: "user",
      status: "nonaktif",
      simperExp: "1998-12-08",
    },
    { nik: NO_ACCOUNT_IN_1, role: null, simperExp: "1998-12-02" },
    { nik: RENEWED, role: "user", simperExp: "1998-12-04" },
    { nik: IN_45, role: "user", simperExp: "1999-01-15" },
    { nik: EXPIRED, role: "user", simperExp: "1998-11-30" },
  ]);
});

afterAll(async () => {
  await people.cleanup();
});

const expiring = async (nik: string) =>
  (await noticesOf(people.id(nik))).filter((r) => r.kind === "simper-expiring");

describe("dates and marks", () => {
  test("add whole days across a month and a year", () => {
    expect(addDays("1998-12-31", 1)).toBe("1999-01-01");
    expect(addDays("1998-02-27", 30)).toBe("1998-03-29");
  });

  test("the mark is the nearest one not yet passed", () => {
    expect(simperMark(30)).toBe(30);
    expect(simperMark(8)).toBe(30);
    expect(simperMark(7)).toBe(7);
    expect(simperMark(5)).toBe(7);
    expect(simperMark(3)).toBe(3);
    expect(simperMark(1)).toBe(1);
    expect(simperMark(31)).toBeNull();
    expect(simperMark(0)).toBeNull();
  });
});

describe("the daily sweep", () => {
  test("tells everybody within 30 days, once per mark, with the days left", async () => {
    await announceSimperExpiries(TODAY, at(TODAY), null);
    await announceSimperExpiries(TODAY, at(TODAY), null);

    expect(await expiring(IN_7)).toHaveLength(1);
    expect((await expiring(IN_7))[0]).toMatchObject({
      date: TODAY,
      shift: null,
      params: { expires: "1998-12-08", days: 7 },
    });
    expect((await expiring(IN_30))[0]!.params).toEqual({
      expires: "1998-12-31",
      days: 30,
    });
    /* Past the 7-day mark without having been told it: told now, once. */
    expect((await expiring(IN_5))[0]!.params).toEqual({
      expires: "1998-12-06",
      days: 5,
    });
  });

  test("a later day under the same mark tells nothing new; the next mark does", async () => {
    await announceSimperExpiries("1998-12-02", at("1998-12-02"), null);
    expect(await expiring(IN_5)).toHaveLength(1);
    await announceSimperExpiries("1998-12-03", at("1998-12-03"), null);
    expect((await expiring(IN_5)).map((r) => r.params)).toEqual([
      { expires: "1998-12-06", days: 5 },
      { expires: "1998-12-06", days: 3 },
    ]);
  });

  test("nobody further than 30 days, already expired, nonaktif, or without an account", async () => {
    for (const nik of [IN_45, EXPIRED, NONAKTIF_IN_7, NO_ACCOUNT_IN_1])
      expect(await expiring(nik)).toHaveLength(0);
  });

  test("a renewed SIMPER starts the count over", async () => {
    const before = (await expiring(RENEWED)).length;
    expect(before).toBeGreaterThan(0);
    await db
      .update(schema.employees)
      .set({ simperExp: "1999-01-10" })
      .where(eq(schema.employees.id, people.id(RENEWED)));
    await announceSimperExpiries("1999-01-07", at("1999-01-07"), null);
    expect((await expiring(RENEWED)).at(-1)!.params).toEqual({
      expires: "1999-01-10",
      days: 3,
    });
  });
});
