import {
  ACCOUNT_FILTER_SPEC,
  type AccountFilterField,
} from "@universe/contracts";

import {
  operatorsFor,
  type FilterFieldDef,
  type FilterOption,
} from "@/lib/filters";
import type { Dict } from "@/lib/i18n/id";

/**
 * The account list's filter fields, in the spec's order (the table's column
 * order). The set and the order come from `ACCOUNT_FILTER_SPEC`.
 */
export function accountFilterFields(t: Dict): FilterFieldDef[] {
  const label = (op: string) =>
    ({ in: t.fltOpIn, notin: t.fltOpNotIn })[op] ?? op;
  const choice = (
    key: AccountFilterField,
    name: string,
    options: readonly FilterOption[]
  ): FilterFieldDef => ({
    key,
    label: name,
    type: "choice",
    section: "column",
    operators: operatorsFor(
      "choice",
      label,
      (op) => op !== "empty" && op !== "notempty"
    ),
    options: [...options],
  });
  const byKey: Record<AccountFilterField, () => FilterFieldDef> = {
    status: () =>
      choice("status", t.thStatus, [
        { value: "active", label: t.stAktif },
        { value: "inactive", label: t.stNonaktif },
      ]),
  };
  return (Object.keys(ACCOUNT_FILTER_SPEC) as AccountFilterField[]).map((key) =>
    byKey[key]()
  );
}
