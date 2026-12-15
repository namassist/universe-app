import {
  FLEET_FILTER_SPEC,
  FLEET_STATUSES,
  type FleetStatus,
} from "@universe/contracts";

import { operatorsFor, type FilterFieldDef } from "@/lib/filters";
import type { Dict } from "@/lib/i18n/id";

/**
 * The Setting Fleet list's filter fields (ADR-0013): the set and the order
 * come from `FLEET_FILTER_SPEC`. Status is a column of the table; a formation
 * is always one of the two, so it offers only any of / none of.
 */
export function fleetFilterFields(t: Dict): FilterFieldDef[] {
  const label = (op: string) =>
    ({ in: t.fltOpIn, notin: t.fltOpNotIn })[op] ?? op;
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
  };
  return (
    Object.keys(FLEET_FILTER_SPEC) as (keyof typeof FLEET_FILTER_SPEC)[]
  ).map((key) => byKey[key]());
}
