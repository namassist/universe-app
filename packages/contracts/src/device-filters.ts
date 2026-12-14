import type { FilterSpec } from "./filters";
import type { DeviceKind } from "./session";

/** A guard for the values of a const tuple: one for every device filter. */
function isOneOf<const T extends readonly string[]>(values: T) {
  return (value: string): value is T[number] =>
    (values as readonly string[]).includes(value);
}

/** The values of the wall lists' Status filter (switched on or off). */
export const DEVICE_STATUSES = ["active", "inactive"] as const;
export type DeviceStatus = (typeof DEVICE_STATUSES)[number];

export const isDeviceStatus = isOneOf(DEVICE_STATUSES);

/**
 * The values of the Koneksi filter: the row's own `online` flag, read as a
 * filter. A wall is online when it is switched on and its last heartbeat is
 * younger than `DEVICE_ONLINE_WINDOW_SECONDS`; everything else is offline.
 */
export const DEVICE_CONNECTIONS = ["online", "offline"] as const;
export type DeviceConnection = (typeof DEVICE_CONNECTIONS)[number];

export const isDeviceConnection = isOneOf(DEVICE_CONNECTIONS);

/**
 * How recent a heartbeat must be for a wall to count as online. The one
 * constant behind the row's `online` flag, the badge and the Koneksi filter.
 */
export const DEVICE_ONLINE_WINDOW_SECONDS = 3 * 60;

/** The values of the Suara filter (the wall plays the timeline's sounds). */
export const DEVICE_SOUNDS = ["yes", "no"] as const;
export type DeviceSound = (typeof DEVICE_SOUNDS)[number];

export const isDeviceSound = isOneOf(DEVICE_SOUNDS);

/**
 * The filter fields of `GET /v1/devices` (ADR-0013), by query parameter, in
 * the order the menu offers them (the table's columns first, then Lainnya).
 * The values of Subjek, Layout and Tampilan kartu are the stored enums
 * (`DISPLAY_SUBJECTS`, `DISPLAY_LAYOUTS`, `CARD_LAYOUTS`).
 */
export const DEVICE_FILTER_SPEC = {
  status: { type: "choice" },
  connection: { type: "choice" },
  subject: { type: "choice" },
  layout: { type: "choice" },
  sound: { type: "choice" },
  cardLayout: { type: "choice" },
} as const satisfies FilterSpec;

export type DeviceFilterField = keyof typeof DEVICE_FILTER_SPEC;

/**
 * The fields each wall list offers, in menu order. Subjek, Layout and Tampilan
 * kartu describe what a fleet wall shows and how, so only Display Fleet has
 * them: on any other kind they are not part of the request, and the API, the
 * server prefetch and the URL state all drop them.
 */
export const DEVICE_FILTER_FIELDS_OF_KIND = {
  att: ["status", "connection", "sound"],
  fleet: ["status", "connection", "subject", "layout", "sound", "cardLayout"],
} as const satisfies Partial<Record<DeviceKind, readonly DeviceFilterField[]>>;

/**
 * The filter spec of a wall kind: `DEVICE_FILTER_SPEC` narrowed to the fields
 * the kind offers. Every kind but fleet offers the three fields that apply to
 * any wall.
 */
export function deviceFilterSpecOf(kind: DeviceKind): FilterSpec {
  const offered: readonly DeviceFilterField[] =
    DEVICE_FILTER_FIELDS_OF_KIND[
      kind as keyof typeof DEVICE_FILTER_FIELDS_OF_KIND
    ] ?? DEVICE_FILTER_FIELDS_OF_KIND.att;
  return Object.fromEntries(
    offered.map((field) => [field, DEVICE_FILTER_SPEC[field]])
  );
}
