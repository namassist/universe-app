import {
  ACCOUNT_FILTER_SPEC,
  type AccountFilterField,
  type FilterType,
} from "@universe/contracts";

import {
  operatorsFor,
  type FilterFieldDef,
  type FilterOption,
} from "@/lib/filters";
import type { Dict } from "@/lib/i18n/id";

/** What the account list offers a choice or set field, by field. */
export type AccountFilterContext = {
  /**
   * Every role by name, from the role selection list (`GET /v1/roles/options`).
   * Empty until it loads.
   */
  roles?: readonly FilterOption[];
};

/**
 * The account list's filter fields, in the spec's order (the table's column
 * order, then Lainnya). The set and the order come from `ACCOUNT_FILTER_SPEC`.
 * No field is ever empty, so none offers `empty` or `notempty`.
 */
export function accountFilterFields(
  t: Dict,
  ctx: AccountFilterContext = {}
): FilterFieldDef[] {
  const roles = [...(ctx.roles ?? [])];
  const label = (op: string) =>
    ({
      in: t.fltOpIn,
      notin: t.fltOpNotIn,
      any: t.fltOpAny,
      all: t.fltOpAll,
      none: t.fltOpNone,
    })[op] ?? op;
  const field = (
    key: AccountFilterField,
    type: FilterType,
    name: string,
    options: FilterOption[],
    section: FilterFieldDef["section"] = "column"
  ): FilterFieldDef => ({
    key,
    label: name,
    type,
    section,
    operators: operatorsFor(
      type,
      label,
      (op) => op !== "empty" && op !== "notempty"
    ),
    options,
  });
  const byKey: Record<AccountFilterField, () => FilterFieldDef> = {
    role: () => field("role", "set", t.cmRole, roles),
    status: () =>
      field("status", "choice", t.thStatus, [
        { value: "active", label: t.stAktif },
        { value: "inactive", label: t.stNonaktif },
      ]),
    password: () =>
      field("password", "choice", t.fltPassword, [
        { value: "mustChange", label: t.fltPwMustChange },
        { value: "changed", label: t.fltPwChanged },
      ]),
    defaultRole: () =>
      field("defaultRole", "choice", t.fltDefaultRole, roles, "other"),
  };
  return (Object.keys(ACCOUNT_FILTER_SPEC) as AccountFilterField[]).map((key) =>
    byKey[key]()
  );
}
