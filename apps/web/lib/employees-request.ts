import type { EmployeeFilters } from "@/lib/queries/employees";

/**
 * The list request's query for a set of filters: every value that is set, as it
 * is. Generic on purpose: a filter field added to `EmployeeFilters` reaches the
 * request without being listed here, so the table cannot disagree with the
 * export (which is built from the same filters).
 */
export function employeesRequestQuery(
  filters: EmployeeFilters
): Record<string, string | number> {
  return Object.fromEntries(
    Object.entries(filters).filter(([, v]) => v !== undefined && v !== "")
  ) as Record<string, string | number>;
}
