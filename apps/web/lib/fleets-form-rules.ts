import {
  FLEET_MAX_UNITS,
  FLEET_MIN_UNITS,
  FLEET_TRANSPORT_TYPE_NAMES,
} from "@universe/contracts";

import { FLEETS_PATH } from "@/lib/fleets-url-state";
import {
  apiFieldErrorsFor,
  firstInvalidFieldIn,
  safeReturnPath,
  type FormDeclaration,
  type FormError,
} from "@/lib/form-rules";

/**
 * The add/edit formation form's decision logic (ADR-0015), kept pure so the
 * component only wires it up: which fields exist and in what order, what is
 * missing, which units the pickers may offer, and where to return to.
 */

/** A field the form can mark. `ride:<unit id>` is that unit's Angkutan. */
export type FleetFieldKey =
  "leader" | "workArea" | "units" | `ride:${string}` | "active";

/**
 * The fields in on-screen order. The rides depend on the formation: the
 * leader's first, then each member's as they were ticked (`rideUnitIds`).
 */
export const fleetFieldOrder = (
  rideUnitIds: readonly string[]
): FleetFieldKey[] => [
  "leader",
  "workArea",
  "units",
  ...rideUnitIds.map((id) => `ride:${id}` as const),
  "active",
];

/** Everything the form holds. Units are ids; "" means none chosen. */
export type FleetFormValues = {
  leaderUnitId: string;
  workArea: string;
  unitIds: string[];
  /** Each unit's vehicle, by unit id, the leader's included. */
  rides: Record<string, string>;
  active: boolean;
};

/** The blank add form: nobody leads until somebody is chosen. */
export const EMPTY_FLEET_FORM: FleetFormValues = {
  leaderUnitId: "",
  workArea: "",
  unitIds: [],
  rides: {},
  active: true,
};

/**
 * What is wrong with one field: a required marker, a bound, a unit another
 * formation took meanwhile, or the API's own words.
 */
export type FleetFieldError =
  "required" | "tooFew" | "tooMany" | "taken" | { message: string };

export type FleetFieldErrors = Partial<Record<FleetFieldKey, FleetFieldError>>;

/** Leader and work area are required; the members stay within the bounds. */
export function validateFleet(values: FleetFormValues): FleetFieldErrors {
  const errors: FleetFieldErrors = {};
  if (!values.leaderUnitId) errors.leader = "required";
  if (!values.workArea.trim()) errors.workArea = "required";
  if (values.unitIds.length < FLEET_MIN_UNITS) errors.units = "tooFew";
  else if (values.unitIds.length > FLEET_MAX_UNITS) errors.units = "tooMany";
  return errors;
}

/** The saved formation as the form holds it. */
export function fleetFormOf(record: {
  leaderUnitId: string;
  leaderTransportUnitId: string | null;
  workArea: string;
  units: readonly { id: string; transportUnitId: string | null }[];
  active: boolean;
}): FleetFormValues {
  return {
    leaderUnitId: record.leaderUnitId,
    workArea: record.workArea,
    unitIds: record.units.map((u) => u.id),
    rides: {
      [record.leaderUnitId]: record.leaderTransportUnitId ?? "",
      ...Object.fromEntries(
        record.units.map((u) => [u.id, u.transportUnitId ?? ""])
      ),
    },
    active: record.active,
  };
}

/** The units that have a ride to choose: the leader, then each member. */
export const rideUnitIds = (values: FleetFormValues): string[] => [
  ...new Set([values.leaderUnitId, ...values.unitIds].filter(Boolean)),
];

/** "Samakan semua": every unit of the formation rides what the leader rides. */
export function withLeaderRide(values: FleetFormValues): FleetFormValues {
  const ride = values.rides[values.leaderUnitId] ?? "";
  return {
    ...values,
    rides: Object.fromEntries(rideUnitIds(values).map((id) => [id, ride])),
  };
}

/**
 * The create and edit body. Every unit on the form states its ride, `null` for
 * none, so a formation whose units ride different vehicles keeps saying so.
 */
export function fleetBody(values: FleetFormValues) {
  return {
    leaderUnitId: values.leaderUnitId,
    workArea: values.workArea.trim(),
    unitIds: values.unitIds,
    active: values.active,
    transports: Object.fromEntries(
      rideUnitIds(values).map((id) => [id, values.rides[id] || null])
    ),
  };
}

/**
 * The units other formations hold, as leader or member: neither picker offers
 * them, since the API refuses them. `editId` is the formation being edited,
 * which keeps what it holds.
 */
export function unitsHeldElsewhere(
  formations: readonly {
    id: string;
    leaderUnitId: string;
    unitIds: readonly string[];
  }[],
  editId?: string
): Set<string> {
  return new Set(
    formations
      .filter((f) => f.id !== editId)
      .flatMap((f) => [f.leaderUnitId, ...f.unitIds])
  );
}

/** A unit's short description beside its code: "model · brand". */
export const unitTypeLabel = (u: { modelName: string; brandName: string }) =>
  `${u.modelName} · ${u.brandName}`;

/**
 * The vehicles a unit may ride, grouped by type (BUS, MANHAUL TRUCK) and by
 * code, so a manhaul truck between two buses does not read as a data mistake.
 */
export function rideGroups<U extends { code: string; typeName: string }>(
  units: readonly U[]
): { name: string; units: U[] }[] {
  return FLEET_TRANSPORT_TYPE_NAMES.map((name) => ({
    name,
    units: units
      .filter((u) => u.typeName.trim().toUpperCase() === name)
      .sort((a, b) => a.code.localeCompare(b.code)),
  })).filter((g) => g.units.length);
}

/**
 * What the fleet form declares for the shared form rules. The codes for a unit
 * gone from master (`leader_not_found`, `members_not_found`, `ride_not_found`)
 * are left out: no picker offers such a unit any more, so they are said as a
 * whole.
 */
const FLEET_FORM: Pick<
  FormDeclaration<FleetFieldKey>,
  "apiFields" | "conflicts" | "refusals"
> = {
  apiFields: {
    leaderUnitId: "leader",
    workArea: "workArea",
    unitIds: "units",
    active: "active",
  },
  conflicts: { fleet_exists: "leader", unit_in_fleet: "units" },
  refusals: {
    leader_is_member: "leader",
    leader_in_fleet: "leader",
    members_in_fleet: "units",
    members_lead_fleet: "units",
    members_out_of_bounds: "units",
  },
};

/**
 * The unit whose ride a refusal is about, when that is what it refuses. Its
 * field is one per unit, which a code-to-field table cannot name.
 */
function refusedRide(
  error: unknown
): { unitId: string; message: string } | null {
  const { status, value } = (error ?? {}) as {
    status?: unknown;
    value?: { code?: unknown; unitId?: unknown; message?: unknown };
  };
  return status === 422 &&
    value?.code === "ride_not_vehicle" &&
    typeof value.unitId === "string" &&
    typeof value.message === "string"
    ? { unitId: value.unitId, message: value.message }
    : null;
}

/** Sorts an API refusal into the fleet form's field errors (see the core). */
export function apiFieldErrors(error: unknown): {
  fieldErrors: FleetFieldErrors;
  formError: FormError | null;
} {
  const ride = refusedRide(error);
  if (ride)
    return {
      fieldErrors: { [`ride:${ride.unitId}`]: { message: ride.message } },
      formError: null,
    };
  return apiFieldErrorsFor(FLEET_FORM, error);
}

/** The first field with an error, in on-screen order. */
export const firstInvalidFleetField = (
  errors: FleetFieldErrors,
  rideUnitIds: readonly string[],
  focusable: (key: FleetFieldKey) => boolean = () => true
): FleetFieldKey | null =>
  firstInvalidFieldIn(fleetFieldOrder(rideUnitIds), errors, focusable);

/**
 * Where the add, edit and import pages return to: the list as it was left (its
 * own path with the query) or the bare list, whatever else the URL carries.
 */
export const safeReturnTo = (raw: unknown) => safeReturnPath(FLEETS_PATH, raw);

const carrying = (path: string, listUrl: string) =>
  `${path}?returnTo=${encodeURIComponent(listUrl)}`;

/** The add page's address, carrying the list view the admin is leaving. */
export const addFleetHref = (listUrl: string) =>
  carrying(`${FLEETS_PATH}/new`, listUrl);

/** The edit page's address. By id, so it survives a change of leader. */
export const editFleetHref = (id: string, listUrl: string) =>
  carrying(`${FLEETS_PATH}/${encodeURIComponent(id)}/edit`, listUrl);

/** The import page's address, carrying the list view the admin is leaving. */
export const importFleetHref = (listUrl: string) =>
  carrying(`${FLEETS_PATH}/import`, listUrl);
