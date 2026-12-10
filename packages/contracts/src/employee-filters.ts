import type { FilterSpec } from "./filters";

/**
 * The filter fields of `GET /v1/employees`, by query parameter. The API and the
 * register's URL state both read the request through this one declaration.
 */
export const EMPLOYEE_FILTER_SPEC = {
  name: { type: "text" },
  nik: { type: "text" },
  /** A set over SIMPER code ids. */
  simperCode: { type: "set" },
  /** Nullable: `empty` finds a person with no expiry recorded. */
  simperExp: { type: "date" },
  department: { type: "choice" },
  position: { type: "choice" },
  /** Nullable: `empty` finds a person with no SIMPER category recorded. */
  simperCategory: { type: "choice", nullable: true },
  status: { type: "choice" },
} as const satisfies FilterSpec;

export type EmployeeFilterField = keyof typeof EMPLOYEE_FILTER_SPEC;
