/**
 * Data access: one factory per entity, the only code that writes Drizzle
 * queries (ADR-0016). Import it as `@repositories`.
 * Re-export every repository from here, or the alias will not see it.
 */
export { EmployeeRepository } from "./employee.repository";
export type { ScopeColumns } from "./employee.repository";
