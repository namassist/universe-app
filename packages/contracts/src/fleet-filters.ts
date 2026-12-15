import type { FilterSpec } from "./filters";

/** The values of Setting Fleet's Status filter (the formation switched on or off). */
export const FLEET_STATUSES = ["active", "inactive"] as const;
export type FleetStatus = (typeof FLEET_STATUSES)[number];

export function isFleetStatus(value: string): value is FleetStatus {
  return (FLEET_STATUSES as readonly string[]).includes(value);
}

/**
 * The filter fields of `GET /v1/fleets` (spec #191, ADR-0013), by query
 * parameter. `status` is the formation's own active flag, not Unit status.
 */
export const FLEET_FILTER_SPEC = {
  status: { type: "choice" },
} as const satisfies FilterSpec;

export type FleetFilterField = keyof typeof FLEET_FILTER_SPEC;
