---
paths:
  - "apps/api/**"
---

# Rule: Feature modules (`src/modules/<name>/`)

Every feature module is a folder with **exactly these files**:

```
src/modules/<name>/
├── index.ts     # routes + validation wiring + the auth macro
├── schema.ts    # TypeBox request/response schemas
├── service.ts   # business logic (plain object, not class)
└── test/        # the module's tests (ADR-0011)
```

Queries are not in the module: they live in `src/libs/repositories/` (see `repositories.md`). A feature too big for one module splits into nested modules of the same shape (e.g. `src/modules/settings/user/`, `src/modules/settings/role/`). A group parent (`settings/`) has no `service.ts` and **only** `.use(...)`s its children: no routes there. The lint reads a folder without a `service.ts` that holds nested modules as a group (`apps/api/eslint/module-boundaries.mjs`), so a new group needs no registration.

**Differs from the reference:** the reference module is three files; ours adds `test/` beside the code, because ADR-0011 keeps a feature in one folder and `check:test-names` (`bun run check:test-names` in `apps/api`) names each test after a file beside its folder. The reference's mounting point, `src/modules/index.ts`, does not exist: `src/app.ts` mounts every module (see `routes.md`). The reference's `baseApp`, `AuthPlugin`, `PermissionGuard`, `ResponseToolkit` and structured `log` are replaced (we have no logger helper; the reference's "never `console.*`" is dropped) by our `requireAuth` macro and the envelope rules in `errors-and-responses.md`; names that belong to the refactor (#247) are marked "not yet". Today's modules are legacy: they hold several controllers, logic files named by role and queries inline, and migrate one per spec. New code in a legacy module still follows this rule.

---

## `index.ts`: routes

- Export a `const <Name>Module = new Elysia({ prefix: "/<segment>", tags: ["<segment>"] })`. Differs from the reference: the export name; legacy modules export `<name>Routes` (e.g. `masterRoutes`), and the tags are set on the constructor as `master` does, not under `detail`.
- Chain `.use(requireAuth)` for a protected module, and declare `auth: { menu, mode }` on every route that needs a session (see `rbac.md`). A public route does not declare it. Don't `.use` the same plugin twice on one instance.
- Route handlers are arrow functions destructuring from the Elysia context (`{ body, params, query, principal, permissions, status }`). Don't `import` services dynamically: use the static `import { FooService } from "./service"` at the top.
- A handler returns the response envelope and throws every refusal; it never sets a 4xx status by hand. How both are written is in `errors-and-responses.md`, not here. The mobile routes are the one named exception (see that file).
- Apply authorization with the `auth` macro on the route, never inline in the handler, so a failure short-circuits before the handler runs.
- Every route **must** declare `body` / `query` / `params` schemas where applicable, plus a `response` schema for each status it can return. The statuses to list are in `errors-and-responses.md`.
- Every route needs a `detail: { summary, description }` block: these flow into the OpenAPI document (see `openapi.md`).
- Group routes with comment banners (`// === LOGIN ===`) as the existing modules do. No inline JSDoc on each handler.
- After defining a new module, **register it** in its parent: top-level modules in `src/app.ts` (`api.use(<Name>Module)`, inside the `/v1` prefix), nested ones in their group parent's `index.ts`.
- A module imports **no other module**, through any of its files. If two modules need the same thing, it moves to `src/libs/` (see `shared-code.md`). `universe-api/no-cross-module-import` fails the lint on it; the offenders that predate the rule are pinned in `apps/api/eslint/legacy.mjs`, which only shrinks.
- A controller does not import the database client (`universe-api/no-db-in-controller`): it calls a service.

## `schema.ts`: validation

- Pure TypeBox via `import { t } from "elysia"`. No runtime logic in this file.
- Every field gets a `description` and at least one `examples` entry: these surface in the OpenAPI document (`openapi.md`).
- Reuse domain enums from `@universe/contracts` via `t.UnionEnum(...)`; don't redeclare string unions. `t.UnionEnum` injects the _first_ value when an optional field is absent, so it is never used for anything a caller could use to pick its own privileges (see `security.md`).
- Export response schemas separately from request schemas. Don't inline schemas in `index.ts` except for trivial one-off bodies.
- A schema used by one module lives in that module's `schema.ts`; one used by two or more moves to `src/libs/`. Today's `src/libs/schemas.ts` holds 150 schemas, 110 used by one module: legacy, and it only shrinks.
- Naming: `<Entity>CreateSchema`, `<Entity>UpdateSchema`, `<Entity>ListSchema`, `<Entity>DetailSchema`, `<Action>ResponseSchema`. The full naming is in `validation.md`.
- TypeBox schemas stay in `apps/api`; they never go into `@universe/contracts`, which the browser bundles.

## `service.ts`: business logic

- Export a **plain object literal**, never a class:
  ```ts
  export const FooService = {
    doThing: async (...) => { ... },
  };
  ```
- Service methods own orchestration: validation that depends on DB state, transactions, cache invalidation. They call `Repository().method(...)`: invoke the factory **each call**, never destructure once.
- Wrap multi-step mutations in `db.transaction(async (tx) => { ... })` and pass `tx` down to repository methods. Anything that writes to two or more tables almost always needs a transaction.
- A service refuses by throwing one of the six error classes, never by returning an error object. Which class, with which `code`, is in `errors-and-responses.md` (classes not yet written).
- Detect a unique-constraint violation with `isUniqueViolation(error, ...)` from `src/db`, never `error.code` (see `database.md`).
- A service takes no HTTP context (`set`, `status`, `request`): the handler passes plain values (see `services.md`).
- Business logic that **two modules** need is not exported from a service for the other module to import. It moves to `src/libs/domain` (`@domain`), and each module's service calls it (see `shared-code.md`).
