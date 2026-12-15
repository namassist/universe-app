import {
  UNIT_ROLES,
  UNIT_STATUS_FILTER_SPEC,
  UNIT_STATUSES,
  type UnitRole,
  type UnitStatus,
  type UnitStatusFilterField,
} from "@universe/contracts";

import {
  operatorsFor,
  type FilterFieldDef,
  type FilterOption,
} from "@/lib/filters";
import type { Dict } from "@/lib/i18n/id";

/** How each unit status is named: the pill's choices and the table's badge. */
export const UNIT_STATUS_LABEL = {
  breakdown: "cmBreakdown",
  standby: "cmStandby",
  ready: "cmReady",
} as const satisfies Record<UnitStatus, keyof Dict>;

const ROLE_LABEL = {
  formation: "usRoleFormation",
  support: "usRoleSupport",
  none: "usRoleNone",
} as const satisfies Record<UnitRole, keyof Dict>;

/** The catalogues the Jenis and Kelas pills pick from (their selection lists). */
export type UnitStatusFilterChoices = Partial<
  Record<"type" | "class", readonly FilterOption[]>
>;

/**
 * Status Unit's filter fields (ADR-0013), in the order the menu lists them,
 * with Peran under Lainnya. The set and the order come from
 * `UNIT_STATUS_FILTER_SPEC`; Status offers the statuses worst first.
 */
export function unitStatusFilterFields(
  t: Dict,
  choices: UnitStatusFilterChoices = {}
): FilterFieldDef[] {
  const label = (op: string) =>
    ({ in: t.fltOpIn, notin: t.fltOpNotIn })[op] ?? op;
  const choice = (
    key: UnitStatusFilterField,
    name: string,
    options: readonly FilterOption[],
    section: FilterFieldDef["section"] = "column"
  ): FilterFieldDef => ({
    key,
    label: name,
    type: "choice",
    section,
    operators: operatorsFor(
      "choice",
      label,
      (op) => op === "in" || op === "notin"
    ),
    options: [...options],
  });
  const byKey: Record<UnitStatusFilterField, () => FilterFieldDef> = {
    status: () =>
      choice(
        "status",
        t.thStatus,
        UNIT_STATUSES.map((value) => ({
          value,
          label: t[UNIT_STATUS_LABEL[value]],
        }))
      ),
    type: () => choice("type", t.unType, choices.type ?? []),
    class: () => choice("class", t.unClass, choices.class ?? []),
    role: () =>
      choice(
        "role",
        t.usRole,
        UNIT_ROLES.map((value) => ({ value, label: t[ROLE_LABEL[value]] })),
        "other"
      ),
  };
  return (Object.keys(UNIT_STATUS_FILTER_SPEC) as UnitStatusFilterField[]).map(
    (key) => byKey[key]()
  );
}
