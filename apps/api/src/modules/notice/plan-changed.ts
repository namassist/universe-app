/**
 * A standing PLAN pairing changed (docs/prd.md, Mobile app → Notifications
 * on the phone; O2b `plan-changed`).
 *
 * Every write to the PLAN records its changes through `recordPlanChanges`
 * (`modules/allocation/index.ts`): a pairing made or cleared on the board,
 * Reset, Generate. Once that write has committed, each person it moved is
 * told once, whatever the write's size: a Reset that moves two hundred
 * pairings is two hundred notices, not four hundred.
 *
 * The PLAN has no date and no shift, so neither has the notice. It says what
 * the person now holds; it never says what they will drive on a given shift,
 * which only the board decides (PRD rule: no seat ahead of the slip).
 */

import { inArray } from "drizzle-orm";
import type { PlanChangeSource, PlanHistoryAction } from "@universe/contracts";

import { db, schema } from "../../db/index";
import type { PushSender } from "./person-notify";
import { localDate } from "../muster/service";
import { announce, type Announced } from "./announce";

export type PlanChangeFact = {
  employeeId: string;
  unitId: string;
  action: PlanHistoryAction;
};

export type PersonPlanChange = {
  employeeId: string;
  assigned: string[];
  released: string[];
};

/**
 * One entry per person, net of the write: a unit released and assigned back
 * in the same write is no change, and a person left with none is dropped.
 * Units whose code is unknown are left out rather than named blank.
 */
export function groupPlanChanges(
  changes: PlanChangeFact[],
  codeOf: Map<string, string>
): PersonPlanChange[] {
  const byPerson = new Map<
    string,
    { assigned: Set<string>; released: Set<string> }
  >();
  for (const change of changes) {
    const code = codeOf.get(change.unitId);
    if (!code) continue;
    const entry = byPerson.get(change.employeeId) ?? {
      assigned: new Set<string>(),
      released: new Set<string>(),
    };
    entry[change.action].add(code);
    byPerson.set(change.employeeId, entry);
  }
  return [...byPerson].flatMap(([employeeId, { assigned, released }]) => {
    const netAssigned = [...assigned].filter((c) => !released.has(c));
    const netReleased = [...released].filter((c) => !assigned.has(c));
    if (!netAssigned.length && !netReleased.length) return [];
    return [
      {
        employeeId,
        assigned: netAssigned.sort(),
        released: netReleased.sort(),
      },
    ];
  });
}

/** Call after the write's transaction has committed. */
export async function announcePlanChanges(
  changes: PlanChangeFact[],
  source: PlanChangeSource,
  now = new Date(),
  sender?: PushSender
): Promise<Announced | null> {
  if (!changes.length) return null;
  const units = await db
    .select({ id: schema.units.id, code: schema.units.code })
    .from(schema.units)
    .where(
      inArray(schema.units.id, [...new Set(changes.map((c) => c.unitId))])
    );
  const people = groupPlanChanges(
    changes,
    new Map(units.map((u) => [u.id, u.code]))
  );
  /* One write, one event: the same key for nobody else, and a second write
     is a second event. */
  const write = crypto.randomUUID();
  return announce(
    people.map((p) => ({
      employeeId: p.employeeId,
      kind: "plan-changed" as const,
      date: localDate(now),
      shift: null,
      params: { assigned: p.assigned, released: p.released, source },
      dedupeKey: `${p.employeeId}|plan-changed|${write}`,
      availableAt: now,
    })),
    { now, sender }
  );
}
