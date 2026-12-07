/**
 * A SIMPER running out (docs/prd.md, Mobile app → Notifications on the
 * phone; O6 `simper-expiring`).
 *
 * A daily sweep (`modules/muster/scheduler.ts`) reads everybody whose `employees.simper_exp`
 * is 1 to 30 days away. Each is told once per **mark** (30, 7, 3, 1 days):
 * the nearest mark not yet passed is the key, so a person 5 days away who
 * was never told at 7 is told now, once, and again only at 3. A sweep missed
 * or failed on the day a mark was reached therefore loses nothing; the next
 * one catches up (code review, 2026-12-04). The key carries the expiry date,
 * so a renewal starts over.
 *
 * Anybody not `nonaktif` with an account: a `standby` operator is often
 * standing by for exactly this permit.
 */

import { and, eq, gt, lte, ne } from "drizzle-orm";
import {
  SIMPER_WARNING_DAYS,
  type SimperWarningDays,
} from "@universe/contracts";

import { db, schema } from "../../db/index";
import type { PushSender } from "./person-notify";
import { announce, type Announced } from "./announce";

const DAY_MS = 24 * 60 * 60 * 1000;
/** The furthest mark: nobody further away is read. */
const FURTHEST = Math.max(...SIMPER_WARNING_DAYS);

/** A calendar date plus whole days, `YYYY-MM-DD`. */
export function addDays(date: string, days: number): string {
  const at = new Date(`${date}T00:00:00Z`).getTime() + days * DAY_MS;
  return new Date(at).toISOString().slice(0, 10);
}

/** Whole days from one calendar date to another. */
const daysBetween = (from: string, to: string) =>
  Math.round(
    (new Date(`${to}T00:00:00Z`).getTime() -
      new Date(`${from}T00:00:00Z`).getTime()) /
      DAY_MS
  );

/** The nearest mark not yet passed with this many days left, or null. */
export function simperMark(daysLeft: number): SimperWarningDays | null {
  if (daysLeft < 1) return null;
  const ahead = SIMPER_WARNING_DAYS.filter((mark) => mark >= daysLeft);
  return ahead.length ? (Math.min(...ahead) as SimperWarningDays) : null;
}

export async function announceSimperExpiries(
  today: string,
  now = new Date(),
  sender?: PushSender
): Promise<Announced | null> {
  const rows = await db
    .selectDistinct({
      id: schema.employees.id,
      expires: schema.employees.simperExp,
    })
    .from(schema.employees)
    .innerJoin(schema.users, eq(schema.users.nik, schema.employees.nik))
    .where(
      and(
        gt(schema.employees.simperExp, today),
        lte(schema.employees.simperExp, addDays(today, FURTHEST)),
        ne(schema.employees.status, "nonaktif"),
        eq(schema.users.active, true)
      )
    );
  if (!rows.length) return null;
  return announce(
    rows.flatMap((row) => {
      if (!row.expires) return [];
      const days = daysBetween(today, row.expires);
      const mark = simperMark(days);
      if (!mark) return [];
      return [
        {
          employeeId: row.id,
          kind: "simper-expiring" as const,
          date: today,
          shift: null,
          params: { expires: row.expires, days },
          dedupeKey: `${row.id}|simper-expiring|${row.expires}|${mark}`,
          availableAt: now,
        },
      ];
    }),
    { now, sender }
  );
}
