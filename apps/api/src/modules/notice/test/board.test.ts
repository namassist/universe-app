/**
 * The board built or failed, told to the Pengawas Lapangan on their phone
 * (docs/prd.md, Mobile app → Notifications on the phone; P1, P3).
 *
 * Who is told is a grant, not a role name: an account holding, through any of
 * its roles, one that views `fleet-allocation` with scope `all` and does not
 * manage it (owner, 2026-12-04). A Superadmin who also holds the Pengawas
 * role is told; one who holds only Superadmin is not.
 *
 *   bun --env-file=.env test src/modules/notice/test/board.test.ts
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import {
  announceBoardBuilt,
  announceBoardFailed,
  boardWatchers,
} from "../board";
import { makePeople, noticesOf, type People } from "./fixtures";

const PENGAWAS = "99300001";
const SUPERADMIN_AND_PENGAWAS = "99300002";
const SUPERADMIN_ONLY = "99300003";
const MANPOWER = "99300004";
const ADMIN_DEPT = "99300005";
const OPERATOR = "99300006";

let people: People;

beforeAll(async () => {
  people = await makePeople("Board", [
    { nik: PENGAWAS, role: "pengawas-lapangan" },
    {
      nik: SUPERADMIN_AND_PENGAWAS,
      role: "superadmin",
      extraRoles: ["pengawas-lapangan"],
    },
    { nik: SUPERADMIN_ONLY, role: "superadmin" },
    { nik: MANPOWER, role: "manpower" },
    { nik: ADMIN_DEPT, role: "admin" },
    { nik: OPERATOR, role: "user" },
  ]);
});

afterAll(async () => {
  await people.cleanup();
});

const NOW = new Date("1998-07-01T05:26:00");

describe("who watches the board", () => {
  test("a Pengawas, by default role or by an extra one; nobody who only manages it or sees one department", async () => {
    const watchers = new Set(await boardWatchers());
    expect(watchers.has(people.id(PENGAWAS))).toBe(true);
    expect(watchers.has(people.id(SUPERADMIN_AND_PENGAWAS))).toBe(true);
    expect(watchers.has(people.id(SUPERADMIN_ONLY))).toBe(false);
    expect(watchers.has(people.id(MANPOWER))).toBe(false);
    expect(watchers.has(people.id(ADMIN_DEPT))).toBe(false);
    expect(watchers.has(people.id(OPERATOR))).toBe(false);
  });
});

describe("a board built", () => {
  test("tells each watcher once, with the counts and the empty units", async () => {
    const facts = { crewed: 2, units: 3, spares: 1, uncrewed: ["DT9"] };
    await announceBoardBuilt("1998-07-01", "day", facts, NOW, null);
    await announceBoardBuilt("1998-07-01", "day", facts, NOW, null);

    const rows = await noticesOf(people.id(PENGAWAS));
    const built = rows.filter((r) => r.kind === "board-built");
    expect(built).toHaveLength(1);
    expect(built[0]).toMatchObject({
      date: "1998-07-01",
      shift: "day",
      params: facts,
    });
    expect(built[0]!.availableAt.getTime()).toBe(NOW.getTime());
    expect(await noticesOf(people.id(OPERATOR))).toHaveLength(0);
    expect(await noticesOf(people.id(SUPERADMIN_ONLY))).toHaveLength(0);
  });
});

describe("a board that could not be built", () => {
  test("names the reason from the closed list", async () => {
    await announceBoardFailed(
      "1998-07-01",
      "night",
      "no-finger-deadline",
      NOW,
      null
    );
    const failed = (await noticesOf(people.id(PENGAWAS))).filter(
      (r) => r.kind === "board-failed"
    );
    expect(failed).toHaveLength(1);
    expect(failed[0]).toMatchObject({
      shift: "night",
      params: { reason: "no-finger-deadline" },
    });
  });

  test("a stage with no shift is still told, as a notice of no shift", async () => {
    await announceBoardFailed("1998-07-02", null, "no-shift", NOW, null);
    const failed = (await noticesOf(people.id(PENGAWAS))).filter(
      (r) => r.kind === "board-failed" && r.date === "1998-07-02"
    );
    expect(failed).toHaveLength(1);
    expect(failed[0]!.shift).toBeNull();
  });
});
