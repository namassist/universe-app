/**
 * Data access: one factory per entity, the only code that writes Drizzle
 * queries (ADR-0016). Import it as `@repositories`.
 * Re-export every repository from here, or the alias will not see it.
 *
 * Empty until the first repository is written; `services-crud.md` shows one.
 */
export {};
