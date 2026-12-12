import {
  DEVICE_FILTER_SPEC,
  type DeviceFilterField,
} from "@universe/contracts";

import { operatorsFor, type FilterFieldDef } from "@/lib/filters";
import type { Dict } from "@/lib/i18n/id";

/**
 * The wall lists' filter fields (ADR-0013): the set and the order come from
 * `DEVICE_FILTER_SPEC`, shared by both screens. Status is a
 * column of the table; a wall is always on or off, so it offers only any of /
 * none of.
 */
export function wallFilterFields(t: Dict): FilterFieldDef[] {
  const label = (op: string) =>
    ({ in: t.fltOpIn, notin: t.fltOpNotIn })[op] ?? op;
  const byKey: Record<DeviceFilterField, () => FilterFieldDef> = {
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
      options: [
        { value: "active", label: t.stAktif },
        { value: "inactive", label: t.stNonaktif },
      ],
    }),
  };
  return (Object.keys(DEVICE_FILTER_SPEC) as DeviceFilterField[]).map((key) =>
    byKey[key]()
  );
}
