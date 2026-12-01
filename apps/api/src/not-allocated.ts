/**
 * Why somebody is not in the running for a unit, worded once.
 *
 * Allocation is about a person who is `aktif` **and** holds a position with
 * `fleetAllocation` (docs/domain-map.md, _Eligibility_). Saying only "not
 * allocated" left the app to guess which half failed, and it guessed "your
 * position" for every Operator DT on standby (2026-12-01). The operator's own
 * Home (`standing`) and a scanned card (`cardSeat`) both name the half here,
 * so the two screens cannot word the same person differently.
 *
 * Pure: the caller has the person's row already.
 */

import type { EmployeeStatus } from "@universe/contracts";

export const NOT_ALLOCATED_REASONS = [
  "employee-not-active",
  "position-not-allocated",
] as const;

export type NotAllocatedReason = (typeof NOT_ALLOCATED_REASONS)[number];

/**
 * Null when allocation is about this person. When both halves fail, the
 * status is named: it is the one their admin acts on first, and a standby
 * person moved to an allocated position is still not seated.
 */
export function notAllocatedReason(person: {
  status: EmployeeStatus;
  /** Null from a left join that found no position: not an allocated one. */
  fleetAllocation: boolean | null;
}): NotAllocatedReason | null {
  if (person.status !== "aktif") return "employee-not-active";
  if (person.fleetAllocation !== true) return "position-not-allocated";
  return null;
}
