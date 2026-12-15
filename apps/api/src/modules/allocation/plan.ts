/**
 * What recording a change to the PLAN needs, and what the board and the plan
 * generator read beside it: the operator limit, the lock id and the skills by
 * employee. Apart from the controller so the domain files do not import a
 * route. The actor of a change is `libs/actor.ts`, shared with the unit
 * status history.
 */

import { asc, eq, inArray } from "drizzle-orm";
import {
  type PlanHistoryAction,
  type PlanHistorySource,
} from "@universe/contracts";
import { db, schema, type Transaction } from "../../db/index";
import { actorColumns, type Actor } from "../../libs/actor";
import { type PlanChangeFact } from "../notice/service";

export const FA_PLAN_MAX_OPS = 2;

/** The advisory-lock key that serialises Reset, Generate and the default import. */
export const PLAN_DEFAULT_LOCK = 7_300_001;

/**
 * employeeId → the SIMPER code *names* they hold, sorted.
 *
 * Names rather than ids because this leaves for a screen, and one query rather
 * than one per operator: the spare pool is the whole allocatable workforce.
 */
export async function skillNamesByEmployee(
  employeeIds: string[]
): Promise<Map<string, string[]>> {
  const map = new Map<string, string[]>();
  if (!employeeIds.length) return map;
  const rows = await db
    .select({
      employeeId: schema.employeeSkills.employeeId,
      name: schema.simperCodes.name,
    })
    .from(schema.employeeSkills)
    .innerJoin(
      schema.simperCodes,
      eq(schema.simperCodes.id, schema.employeeSkills.simperCodeId)
    )
    .where(inArray(schema.employeeSkills.employeeId, employeeIds))
    .orderBy(asc(schema.simperCodes.name));
  for (const row of rows) {
    const list = map.get(row.employeeId) ?? [];
    list.push(row.name);
    map.set(row.employeeId, list);
  }
  return map;
}

type PlanChange = {
  unitId: string;
  employeeId: string;
  nik: string;
  name: string;
  action: PlanHistoryAction;
};

/**
 * Appends to `fleet_plan_history`, inside the caller's transaction — so a
 * pairing and its record commit or roll back together.
 *
 * `moved` collects the same changes for the people's notices
 * (`modules/notice/plan-changed.ts`), which the caller announces only once the
 * transaction has committed: a rolled-back write must tell nobody. Required,
 * so no PLAN write can forget to tell the people it moved.
 */
export async function recordPlanChanges(
  tx: Transaction,
  changes: PlanChange[],
  source: Exclude<PlanHistorySource, "migration">,
  actor: Actor,
  moved: PlanChangeFact[]
) {
  if (!changes.length) return;
  moved.push(
    ...changes.map(({ employeeId, unitId, action }) => ({
      employeeId,
      unitId,
      action,
    }))
  );
  await tx.insert(schema.fleetPlanHistory).values(
    changes.map((change) => ({
      ...change,
      source,
      ...actorColumns(actor),
    }))
  );
}
