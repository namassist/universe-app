/**
 * The status a unit takes as a side effect of another write.
 *
 * Status Unit's dialog is not the only screen that moves the `standby` and
 * `breakdown` flags: a fleet import reads BREAKDOWN and STANDBY from its area
 * cells, and seating a unit in a formation — by file or by the Fleet Setting
 * form — ends its breakdown. Every one of those changes is kept as the unit's
 * history (#203), with the screen that made it as the reason, because nobody
 * typed one.
 *
 * Only a change is kept. The file is the whole yard for one day and rewrites
 * the flags of every unit it names, so a history row for each would bury the
 * one breakdown among hundreds of "ready, again".
 */

import { inArray } from "drizzle-orm";

import { schema, type Transaction } from "../../db/index";
import { actorColumns, type Actor } from "../../libs/actor";
import { statusOf } from "./service";

/** The reason a fleet import commit leaves. */
export const IMPORT_REASON = "Import fleet";
/** The reason the Fleet Setting create and edit form leaves. */
export const FORM_REASON = "Fleet Setting";

/**
 * Run `write` inside `tx` and append a history row, with `reason` and the
 * `actor` who saved the screen (#204), for each of `unitIds` whose status
 * differs afterwards.
 *
 * The units are locked before they are read, so a change saved meanwhile from
 * Status Unit is compared against, not overwritten unseen. Locked in id order,
 * so two commits naming the same units take turns instead of deadlocking.
 */
export async function recordingStatusChanges<T>(
  tx: Transaction,
  unitIds: readonly string[],
  reason: string,
  actor: Actor,
  write: () => Promise<T>
): Promise<T> {
  const ids = [...new Set(unitIds)];
  if (!ids.length) return write();

  const flags = {
    id: schema.units.id,
    standby: schema.units.standby,
    breakdown: schema.units.breakdown,
  };
  const locked = await tx
    .select(flags)
    .from(schema.units)
    .where(inArray(schema.units.id, ids))
    .orderBy(schema.units.id)
    .for("update");
  const before = new Map(locked.map((u) => [u.id, statusOf(u)]));

  const result = await write();

  const after = await tx
    .select(flags)
    .from(schema.units)
    .where(inArray(schema.units.id, ids));
  const changed = after
    .filter((u) => before.get(u.id) !== statusOf(u))
    .map((u) => ({
      unitId: u.id,
      status: statusOf(u),
      reason,
      ...actorColumns(actor),
    }));
  if (changed.length) await tx.insert(schema.unitStatusHistory).values(changed);

  return result;
}
