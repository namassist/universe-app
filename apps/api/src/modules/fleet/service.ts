/**
 * What the rest of the API takes from the fleet module: the reading of a
 * unit's status, the unit category expression and a unit's identity. The
 * controllers (`index.ts`, `units.ts`, `unit-status.ts`) stay behind it.
 */

import type { UnitStatus } from "@universe/contracts";

/** The reading, ranked worst-first. Shared with the allocation board. */
export const statusOf = (u: {
  breakdown: boolean;
  standby: boolean;
}): UnitStatus => (u.breakdown ? "breakdown" : u.standby ? "standby" : "ready");

export * from "./unit-category";
export * from "./unit-identity";
