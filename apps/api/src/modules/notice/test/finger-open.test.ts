/**
 * The first finger of a shift has opened: told to everybody rostered to it
 * who has an account, operators and Pengawas alike (docs/prd.md, Mobile app
 * → Notifications on the phone; O8, P2).
 *
 *   bun --env-file=.env test src/modules/notice/test/finger-open.test.ts
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import { announceFingerOpen } from "../finger-open";
import { makePeople, noticesOf, type People } from "./fixtures";

const DAY_OPERATOR = "99400001";
const DAY_PENGAWAS = "99400002";
const NIGHT_OPERATOR = "99400003";
const NO_ACCOUNT = "99400004";
const ON_LEAVE = "99400005";
const ARCHIVED_ONLY = "99400006";

const DATE = "1998-08-03";
const NOW = new Date(`${DATE}T04:30:00`);

let people: People;

beforeAll(async () => {
  people = await makePeople("Finger", [
    { nik: DAY_OPERATOR, role: "user" },
    { nik: DAY_PENGAWAS, role: "pengawas-lapangan" },
    { nik: NIGHT_OPERATOR, role: "user" },
    { nik: NO_ACCOUNT, role: null },
    { nik: ON_LEAVE, role: "user" },
    { nik: ARCHIVED_ONLY, role: "user" },
  ]);
  await people.roster([
    { nik: DAY_OPERATOR, date: DATE, code: "D" },
    { nik: DAY_PENGAWAS, date: DATE, code: "D" },
    { nik: NIGHT_OPERATOR, date: DATE, code: "N" },
    { nik: NO_ACCOUNT, date: DATE, code: "D" },
    { nik: ON_LEAVE, date: DATE, code: "CR" },
  ]);
  await people.roster([{ nik: ARCHIVED_ONLY, date: DATE, code: "D" }], true);
});

afterAll(async () => {
  await people.cleanup();
});

const fingerOpen = async (nik: string) =>
  (await noticesOf(people.id(nik))).filter((r) => r.kind === "finger-open");

describe("the first finger opening", () => {
  test("tells everybody rostered to that shift, once", async () => {
    await announceFingerOpen(DATE, "day", NOW, null);
    await announceFingerOpen(DATE, "day", NOW, null);

    expect(await fingerOpen(DAY_OPERATOR)).toHaveLength(1);
    expect(await fingerOpen(DAY_PENGAWAS)).toHaveLength(1);
    const [row] = await fingerOpen(DAY_OPERATOR);
    expect(row).toMatchObject({ date: DATE, shift: "day", params: {} });
  });

  test("nobody on the other shift, on leave, without an account, or only in an archived roster", async () => {
    for (const nik of [NIGHT_OPERATOR, NO_ACCOUNT, ON_LEAVE, ARCHIVED_ONLY])
      expect(await fingerOpen(nik)).toHaveLength(0);
  });
});
