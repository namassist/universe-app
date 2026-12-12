import type { FilterSpec } from "./filters";

/** The values of the wall lists' Status filter (switched on or off). */
export const DEVICE_STATUSES = ["active", "inactive"] as const;
export type DeviceStatus = (typeof DEVICE_STATUSES)[number];

export function isDeviceStatus(value: string): value is DeviceStatus {
  return (DEVICE_STATUSES as readonly string[]).includes(value);
}

/**
 * The filter fields of `GET /v1/devices` (ADR-0013), by query parameter, in the
 * order the table's columns come in. The API, the server prefetch and the two
 * wall lists' URL state all read the request through this one declaration.
 * Both Display screens share it: a field a kind does not offer is simply never
 * asked for by that screen.
 */
export const DEVICE_FILTER_SPEC = {
  status: { type: "choice" },
} as const satisfies FilterSpec;

export type DeviceFilterField = keyof typeof DEVICE_FILTER_SPEC;
