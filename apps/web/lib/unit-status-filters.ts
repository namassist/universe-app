import {
  UNIT_STATUS_FILTER_SPEC,
  UNIT_STATUSES,
  type UnitStatus,
  type UnitStatusFilterField,
} from "@universe/contracts";

import { operatorsFor, type FilterFieldDef } from "@/lib/filters";
import type { Dict } from "@/lib/i18n/id";

/** How each unit status is named: the pill's choices and the table's badge. */
export const UNIT_STATUS_LABEL = {
  breakdown: "cmBreakdown",
  standby: "cmStandby",
  ready: "cmReady",
} as const satisfies Record<UnitStatus, keyof Dict>;

/**
 * Status Unit's filter fields (ADR-0013). The set and the order come from
 * `UNIT_STATUS_FILTER_SPEC`; Status offers the statuses worst first.
 */
export function unitStatusFilterFields(t: Dict): FilterFieldDef[] {
  const label = (op: string) =>
    ({ in: t.fltOpIn, notin: t.fltOpNotIn })[op] ?? op;
  const byKey: Record<UnitStatusFilterField, () => FilterFieldDef> = {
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
      options: UNIT_STATUSES.map((value) => ({
        value,
        label: t[UNIT_STATUS_LABEL[value]],
      })),
    }),
  };
  return (Object.keys(UNIT_STATUS_FILTER_SPEC) as UnitStatusFilterField[]).map(
    (key) => byKey[key]()
  );
}
