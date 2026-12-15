import {
  FLEET_FILTER_SPEC,
  FLEET_STATUSES,
  FLEET_TRANSPORT_TYPE_NAMES,
  type FleetStatus,
} from "@universe/contracts";

import { operatorsFor, type FilterFieldDef } from "@/lib/filters";
import type { Dict } from "@/lib/i18n/id";
import type { UnitOption } from "@/lib/queries/units";

type VehicleOption = Pick<UnitOption, "id" | "code" | "typeName">;

/** The units that can carry a crew, by type in the contract's order. */
const vehicles = (units: readonly VehicleOption[]) =>
  FLEET_TRANSPORT_TYPE_NAMES.flatMap((name) =>
    units.filter((u) => u.typeName.trim().toUpperCase() === name)
  );

/**
 * The Setting Fleet list's filter fields (ADR-0013): the set and the order
 * come from `FLEET_FILTER_SPEC`. Both are columns of the table. A formation is
 * always active or not, so Status offers only any of / none of; it may have no
 * ride at all, so Angkutan also offers empty / not empty. `units` are the
 * active units, of which Angkutan lists the vehicles.
 */
export function fleetFilterFields(
  t: Dict,
  units: readonly VehicleOption[]
): FilterFieldDef[] {
  const label = (op: string) =>
    ({
      in: t.fltOpIn,
      notin: t.fltOpNotIn,
      empty: t.fltOpEmpty,
      notempty: t.fltOpNotEmpty,
    })[op] ?? op;
  const statusLabels: Record<FleetStatus, string> = {
    active: t.stAktif,
    inactive: t.stNonaktif,
  };
  const byKey: Record<keyof typeof FLEET_FILTER_SPEC, () => FilterFieldDef> = {
    status: () => ({
      key: "status",
      label: t.thStatus,
      type: "choice",
      section: "column",
      operators: operatorsFor(
        "choice",
        label,
        (op) => op === "in" || op === "notin"
      ),
      options: FLEET_STATUSES.map((value) => ({
        value,
        label: statusLabels[value],
      })),
    }),
    transport: () => ({
      key: "transport",
      label: t.flTransport,
      type: "choice",
      section: "column",
      operators: operatorsFor("choice", label),
      options: vehicles(units).map((u) => ({ value: u.id, label: u.code })),
    }),
  };
  return (
    Object.keys(FLEET_FILTER_SPEC) as (keyof typeof FLEET_FILTER_SPEC)[]
  ).map((key) => byKey[key]());
}
