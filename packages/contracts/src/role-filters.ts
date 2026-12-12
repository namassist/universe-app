import type { FilterSpec } from "./filters";

/**
 * The filter fields of `GET /v1/roles`, by query parameter (ADR-0013). The API,
 * the server prefetch and the role list's URL state read the request through
 * this one declaration. The key order is the order the table's columns come
 * in: Lingkup (scope) is a column; Dipakai (held by an account) is not, and
 * is derived from the user count the table shows.
 *
 * `scope` values are the `Scope` values (`all`, `dept`, `self`).
 */
export const ROLE_FILTER_SPEC = {
  scope: { type: "choice" },
  inUse: { type: "choice" },
} as const satisfies FilterSpec;

export type RoleFilterField = keyof typeof ROLE_FILTER_SPEC;

/** The values of the role list's Dipakai filter: held by any account or none. */
export const ROLE_IN_USE_VALUES = ["yes", "no"] as const;
export type RoleInUse = (typeof ROLE_IN_USE_VALUES)[number];

export function isRoleInUse(value: string): value is RoleInUse {
  return (ROLE_IN_USE_VALUES as readonly string[]).includes(value);
}
