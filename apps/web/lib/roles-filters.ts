import {
  ROLE_FILTER_SPEC,
  SCOPES,
  type RoleFilterField,
  type Scope,
} from "@universe/contracts";

import {
  operatorsFor,
  type FilterFieldDef,
  type FilterOption,
} from "@/lib/filters";
import type { Dict } from "@/lib/i18n/id";

/** The scope's label, as the table and the matrix show it. */
export const scopeLabel = (t: Dict, scope: Scope): string =>
  ({ all: t.umScopeAll, dept: t.umScopeDept, self: t.umScopeSelf })[scope];

/**
 * The role list's filter fields, in the spec's order (Lingkup, then Dipakai).
 * Both are closed lists, so both are choice fields without the empty
 * operators; the set and the order come from `ROLE_FILTER_SPEC`.
 */
export function roleFilterFields(t: Dict): FilterFieldDef[] {
  const label = (op: string) =>
    ({ in: t.fltOpIn, notin: t.fltOpNotIn })[op] ?? op;
  const choice = (
    key: RoleFilterField,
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
      (op) => op === "in" || op === "notin"
    ),
    options: [...options],
  });
  const byKey: Record<RoleFilterField, () => FilterFieldDef> = {
    scope: () =>
      choice(
        "scope",
        t.umRoleScopeF,
        SCOPES.map((s) => ({ value: s, label: scopeLabel(t, s) }))
      ),
    inUse: () =>
      choice("inUse", t.umRoleInUseF, [
        { value: "yes", label: t.umRoleInUseYes },
        { value: "no", label: t.umRoleInUseNo },
      ]),
  };
  return (Object.keys(ROLE_FILTER_SPEC) as RoleFilterField[]).map((key) =>
    byKey[key]()
  );
}
