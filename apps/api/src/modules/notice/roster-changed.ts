/**
 * A roster correction changed the person's days (docs/prd.md, Mobile app →
 * Notifications on the phone; O7 `roster-changed`).
 *
 * Told once per request, after it commits: a correction submitted for one
 * date and twenty people is twenty notices of one day each; a withdrawal is
 * one notice taking the day back. Days already past are left out (owner,
 * 2026-12-04): a change to yesterday is a record, not news. Today counts,
 * since the muster may still be ahead.
 */

import type { RosterChange } from "@universe/contracts";

import type { PushSender } from "./person-notify";
import { localDate } from "../muster/service";
import { announce, type Announced } from "./announce";

export type PersonRosterChanges = {
  employeeId: string;
  changes: RosterChange[];
};

export async function announceRosterChanges(
  people: PersonRosterChanges[],
  now = new Date(),
  sender?: PushSender
): Promise<Announced | null> {
  const today = localDate(now);
  const ahead = people.flatMap((p) => {
    const changes = p.changes
      .filter((c) => c.date >= today)
      .sort((a, b) => a.date.localeCompare(b.date));
    return changes.length ? [{ employeeId: p.employeeId, changes }] : [];
  });
  if (!ahead.length) return null;
  const request = crypto.randomUUID();
  return announce(
    ahead.map((p) => ({
      employeeId: p.employeeId,
      kind: "roster-changed" as const,
      date: today,
      shift: null,
      params: { changes: p.changes },
      dedupeKey: `${p.employeeId}|roster-changed|${request}`,
      availableAt: now,
    })),
    { now, sender }
  );
}
