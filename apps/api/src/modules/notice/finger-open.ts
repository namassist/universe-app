/**
 * The first finger of a shift has opened (docs/prd.md, Mobile app →
 * Notifications on the phone; O8 for the operator, P2 for the Pengawas).
 *
 * Fired by `finger-ingest`, the stage that opens the booths, to everybody
 * rostered to that shift that day who has an account: whoever is about to
 * tap, whatever their role. At 04:30 / 16:30 the phone is still in their
 * hand; it is handed in during the muster (PRD).
 */

import { and, eq } from "drizzle-orm";
import { shiftCode, type ShiftKind } from "@universe/contracts";

import { db, schema } from "../../db/index";
import type { PushSender } from "./person-notify";
import { rosterDayInForce } from "../../roster-in-force";
import { announce, type Announced } from "./announce";

/**
 * Employee ids of everybody with an active account rostered to this shift on
 * this date, in the roster in force.
 */
export async function rosteredTo(
  date: string,
  shift: ShiftKind
): Promise<string[]> {
  const rows = await db
    .selectDistinct({ id: schema.rosterDays.employeeId })
    .from(schema.rosterDays)
    .innerJoin(
      schema.employees,
      eq(schema.employees.id, schema.rosterDays.employeeId)
    )
    .innerJoin(schema.users, eq(schema.users.nik, schema.employees.nik))
    .where(
      and(
        eq(schema.rosterDays.date, date),
        eq(schema.rosterDays.code, shiftCode(shift)),
        rosterDayInForce,
        eq(schema.users.active, true)
      )
    );
  return rows.map((r) => r.id);
}

export async function announceFingerOpen(
  date: string,
  shift: ShiftKind,
  now = new Date(),
  sender?: PushSender
): Promise<Announced> {
  const rostered = await rosteredTo(date, shift);
  return announce(
    rostered.map((employeeId) => ({
      employeeId,
      kind: "finger-open" as const,
      date,
      shift,
      params: {},
      dedupeKey: `${employeeId}|finger-open|${date}|${shift}`,
      availableAt: now,
    })),
    { now, sender }
  );
}
