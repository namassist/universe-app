import type { FilterSpec } from "./filters";

/** The values of the account list's Status filter (switched on or off). */
export const ACCOUNT_STATUSES = ["active", "inactive"] as const;
export type AccountStatus = (typeof ACCOUNT_STATUSES)[number];

export function isAccountStatus(value: string): value is AccountStatus {
  return (ACCOUNT_STATUSES as readonly string[]).includes(value);
}

/** The values of the Password filter: still the issued password, or replaced. */
export const ACCOUNT_PASSWORD_STATES = ["mustChange", "changed"] as const;
export type AccountPasswordState = (typeof ACCOUNT_PASSWORD_STATES)[number];

export function isAccountPasswordState(
  value: string
): value is AccountPasswordState {
  return (ACCOUNT_PASSWORD_STATES as readonly string[]).includes(value);
}

/**
 * The filter fields of `GET /v1/users`, by query parameter (ADR-0013). The
 * API, the server prefetch and the account list's URL state all read the
 * request through this one declaration. The key order is the order the table's
 * columns come in.
 */
export const ACCOUNT_FILTER_SPEC = {
  /**
   * A set over every role the account holds, default and extras. Never empty
   * (every account holds its default), so `empty` is not offered.
   */
  role: { type: "set" },
  status: { type: "choice" },
  password: { type: "choice" },
  /** Under Lainnya: the role the login lands on. Never null. */
  defaultRole: { type: "choice" },
} as const satisfies FilterSpec;

export type AccountFilterField = keyof typeof ACCOUNT_FILTER_SPEC;

/** The page sizes the account list offers; the default is 10. */
export const ACCOUNT_PAGE_SIZES = [5, 10, 25] as const;
export const ACCOUNT_DEFAULT_PAGE_SIZE = 10;
