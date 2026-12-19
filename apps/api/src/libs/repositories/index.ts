/**
 * Data access: one factory per entity, the only code that writes Drizzle
 * queries (ADR-0016). Import it as `@repositories`.
 * Re-export every repository from here, or the alias will not see it.
 */
export {
  CatalogueRepository,
  catalogueDefaultSort,
  catalogueFilterableFields,
  catalogueFilterableFieldsByKind,
  catalogueFilterExample,
  catalogueFilterNote,
  catalogueOwners,
  catalogueSortableFields,
} from "./catalogue.repository";
export {
  EmployeeRepository,
  employeeDefaultSort,
  employeeFilterableFields,
  employeeFilterExample,
  employeeSortableFields,
} from "./employee.repository";
export type { ScopeColumns } from "./employee.repository";
export {
  IntegrationClientRepository,
  integrationClientDefaultSort,
  integrationClientFilterableFields,
  integrationClientFilterExample,
  integrationClientSortableFields,
} from "./integration-client.repository";
export type {
  IntegrationClientCreate,
  IntegrationClientRotation,
  IntegrationClientUpdate,
} from "./integration-client.repository";
export {
  RoleRepository,
  roleDefaultSort,
  roleFilterableFields,
  roleFilterExample,
  roleSortableFields,
} from "./role.repository";
