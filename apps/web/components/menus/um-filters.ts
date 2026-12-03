/**
 * The User and Role lists' Table Toolbar filters: which fields each offers,
 * and how each field reads a row.
 *
 * Both load the whole list and filter it here, in the browser; the export
 * writes the rows the filters leave. The search covers the text columns, each
 * on its own (`columnSearch`); a user's roles and a role's scope are fields of
 * their own, so the search does not look in them.
 *
 * Rows are typed by the columns read, not by the query rows, so a test can
 * build them by hand. Pure, so `um-filters.test.ts` covers it.
 */

import type { Dict } from "@/lib/i18n/id";
import {
  columnSearch,
  type FilterField,
  type RowAccess,
} from "@/lib/table-filter";
import type { UmScope } from "@/lib/um-data";

import { searchField, statusField, statusOf } from "./register-filters";

/* ---------------------------------------------------------------- users */

type UserLike = {
  email: string | null;
  nik: string | null;
  name: string;
  active: boolean;
  mustChangePassword: boolean;
  roles: readonly { id: string }[];
};

/**
 * The roles are the catalogue's, in its order. "adalah" holds for a user who
 * has any of them, the default or an extra: a role is a session the person
 * can open, whichever one they open by default.
 */
export const userFields = (
  t: Dict,
  roles: readonly { id: string; name: string }[]
): FilterField[] => [
  searchField(t, t.umSearchPh),
  {
    key: "role",
    label: t.cmRole,
    type: "multi",
    options: roles.map((r) => ({ value: r.id, label: r.name })),
  },
  {
    key: "password",
    label: t.umPwField,
    type: "multi",
    options: [
      { value: "must", label: t.umPwMust },
      { value: "set", label: t.umPwSet },
    ],
  },
  statusField(t),
];

export const userAccess: RowAccess<UserLike> = {
  q: columnSearch((r) => [r.email, r.name, r.nik]),
  role: (r) => r.roles.map((role) => role.id),
  password: (r) => (r.mustChangePassword ? "must" : "set"),
  status: statusOf,
};

/* ---------------------------------------------------------------- roles */

type RoleLike = { name: string; description: string; scope: UmScope };

const SCOPE_LABEL: Record<UmScope, keyof Dict> = {
  all: "umScopeAll",
  dept: "umScopeDept",
  self: "umScopeSelf",
};

export const roleFields = (t: Dict): FilterField[] => [
  searchField(t, t.umRoleSearchPh),
  {
    key: "scope",
    label: t.umScopeT,
    type: "multi",
    options: (Object.keys(SCOPE_LABEL) as UmScope[]).map((s) => ({
      value: s,
      label: t[SCOPE_LABEL[s]],
    })),
  },
];

export const roleAccess: RowAccess<RoleLike> = {
  q: columnSearch((r) => [r.name, r.description]),
  scope: (r) => r.scope,
};
