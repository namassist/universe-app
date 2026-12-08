/**
 * A roster correction changed the person's days: told once per request,
 * and only about days still ahead (docs/prd.md, Mobile app → Notifications
 * on the phone; O7).
 *
 *   bun --env-file=.env test src/modules/notice/test/roster-changed.test.ts
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import { announceRosterChanges } from "../roster-changed";
import { makePeople, noticesOf, type People } from "./fixtures";

const AHEAD = "99600001";
const ONLY_PAST = "99600002";
const NOW = new Date("1998-10-10T09:00:00");

let people: People;

beforeAll(async () => {
  people = await makePeople("Roster", [
    { nik: AHEAD, role: "user" },
    { nik: ONLY_PAST, role: "user" },
  ]);
});

afterAll(async () => {
  await people.cleanup();
});

describe("a roster correction", () => {
  test("tells the person the days still ahead, today included, and not the past", async () => {
    await announceRosterChanges(
      [
        {
          employeeId: people.id(AHEAD),
          changes: [
            { date: "1998-10-09", from: "N", to: "D" },
            { date: "1998-10-10", from: "N", to: "D" },
            { date: "1998-10-12", from: null, to: "OFF" },
          ],
        },
        {
          employeeId: people.id(ONLY_PAST),
          changes: [{ date: "1998-10-01", from: "D", to: "CR" }],
        },
      ],
      NOW,
      null
    );

    const [row] = await noticesOf(people.id(AHEAD));
    expect(row).toMatchObject({
      kind: "roster-changed",
      date: "1998-10-10",
      shift: null,
      params: {
        changes: [
          { date: "1998-10-10", from: "N", to: "D" },
          { date: "1998-10-12", from: null, to: "OFF" },
        ],
      },
    });
    expect(await noticesOf(people.id(ONLY_PAST))).toHaveLength(0);
  });

  test("each request is its own notice", async () => {
    await announceRosterChanges(
      [
        {
          employeeId: people.id(AHEAD),
          changes: [{ date: "1998-10-12", from: "OFF", to: null }],
        },
      ],
      NOW,
      null
    );
    expect(await noticesOf(people.id(AHEAD))).toHaveLength(2);
  });
});
