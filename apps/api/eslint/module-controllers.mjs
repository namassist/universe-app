/**
 * The controllers of each module: the files that are Elysia instances mounted
 * by `app.ts`, by file name without extension. A module with an `index.ts`
 * lists it too (`index` is a controller by its name alone, but the domain-code
 * rule below needs it in the list); `readiness` has no `index.ts` and
 * `external-sources` no controller at all, so theirs differ. Every other file
 * in a module is domain code, which must not import a controller (ADR-0011) and
 * which may import the database client where a controller may not (ADR-0016).
 * Add a controller here when a module gets another.
 */
export const MODULE_CONTROLLERS = {
  allocation: ["index", "generate", "import", "priority", "actual"],
  auth: ["index", "users", "roles", "me"],
  "external-sources": [],
  fingerprint: ["index", "monitoring-tap"],
  fleet: ["index", "units", "unit-status"],
  // `openapi` builds the document from the controllers, so it may import them.
  integration: ["index", "clients", "openapi"],
  master: ["index"],
  mobile: ["index"],
  muster: ["index", "devices", "display-content"],
  notice: ["index", "photo-submissions"],
  "operations-center": ["index"],
  points: ["index"],
  readiness: ["ingest-sync", "display", "scans"],
  report: ["index", "dashboard"],
  roles: ["index"],
  roster: ["index", "corrections", "employees"],
  ticket: ["index", "printers", "id-card"],
};
