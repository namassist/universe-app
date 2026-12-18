import type { Scope } from "@universe/contracts";

/** Both non-trivial scopes resolve through the employee record a NIK names. */
const NEEDS_NIK: Scope[] = ["dept", "self"];

/**
 * Whether a scope must name an employee. Enforced where an account comes to
 * hold a role (the account routes and import) and where a role's scope is
 * narrowed (the roles service), so no account holds a scope it cannot use.
 */
export function scopeNeedsNik(scope: Scope): boolean {
  return NEEDS_NIK.includes(scope);
}
