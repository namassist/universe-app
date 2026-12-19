---
paths:
  - "apps/api/**"
---

# Rule: Shared code lives in `src/libs/`

If a piece of code is used by **more than one module**, or could plausibly be reused, it does **not** live inside `src/modules/`. It lives in `src/libs/<bucket>/`, behind a dedicated path alias.

`src/modules/<name>/` is for code that is **specific to that one feature**: its routes, its TypeBox schemas, its service object, its tests. The moment a helper, error class, type, schema or query is referenced from a second module, move it to `libs/`.

A bucket is created only when a shared thing needs it (see the decision flow). The flat files of `src/libs/` (`page.ts`, `nik.ts`, `storage.ts`, ...), `src/db/`, `src/env.ts` and `src/plugins/` are imported by relative path. `libs/domain` holds business logic that two modules share.

## The buckets (and what belongs in each)

| Bucket               | Alias           | Belongs here                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| -------------------- | --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `libs/repositories/` | `@repositories` | Data-access factories, the only code that writes Drizzle queries (see `repositories.md`)                                                                                                                                                                                                                                                                                                                                                           |
| `libs/domain/`       | `@domain`       | Business logic that two or more modules need (rules, derivations): `scopeNeedsNik`; `holds`, `MENU_OF_KIND` (a caller's access to one catalogue); `currentShift`, `deskShift`, `ShiftNow`, `Deadlines` (the shift rules)                                                                                                                                                                                                                           |
| `libs/errors/`       | `@errors`       | The six error classes (see `errors-and-responses.md`)                                                                                                                                                                                                                                                                                                                                                                                              |
| `libs/utils/`        | `@utils`        | `ResponseToolkit`, `commonResponse`, `commonPaginatedResponse`, `fileResponse`, `DatatableToolkit`, `localDate`, `minutesOfDay`, `stageMinutes` (the clock), password hashing, the integration token (`mintToken`, `hashToken`, `presentedToken`), address spelling (`normalizeIp`, `ipAllowed`), the principal cache, the spreadsheet import engine (`readWorkbook`, `validateWorkbook`, `cellText`, `MAX_IMPORT_BYTES`) and other shared helpers |
| `libs/types/`        | `@types`        | `DatatableType`, `datatableQueryParams`, `PaginationResponse` and row types shared across modules                                                                                                                                                                                                                                                                                                                                                  |
| `libs/logger/`       | `@logger`       | The structured logger: `logger`, `createLogger` (ADR-0017)                                                                                                                                                                                                                                                                                                                                                                                         |

Constants sit beside the code that owns them, or in `@universe/contracts`. Redis is `src/libs/redis.ts`; configuration is `src/env.ts`; the database client is `src/db/`.

`@universe/contracts` (`packages/contracts`) is the one shared package: enums, menus and ids that the web and the API both need, with no runtime dependency on Elysia or TypeBox. A TypeBox schema never goes there, because the browser bundles it.

## Hard rules

1. **No imports between modules.** A file in `src/modules/auth/` may not import from `../ticket/...`, through any of its files (`service.ts` and `model.ts` included, which ADR-0011 once allowed for older code). If two modules need the same thing, lift it to `libs/`. The lint enforces it (`universe-api/no-cross-module-import`); a file listed in `apps/api/eslint/legacy.mjs` cannot add a new import from a module it already imports.
2. **`libs/` imports no module.** Not even a `model.ts`. Code in `libs/` that needs something from a module means that thing belongs in `libs/`.
3. **No module-internal helpers leaking out.** Files in `src/modules/<name>/` may only be imported by other files in the **same** module folder. The exceptions are the module's exported Elysia instance, which `src/app.ts` (or its group parent) mounts, and tests.
4. **Every shared thing in a bucket imports through its alias**, never via a relative path: `import { UserRepository } from "@repositories"`, not `"../../libs/repositories/user.repository"`. The aliases are the `paths` of `apps/api/tsconfig.json`.
5. **Every `libs/<bucket>/` folder has an `index.ts` barrel** that re-exports everything in the bucket. New files must be added to the barrel, otherwise the alias will not resolve them.

## Decision flow when adding a new file

1. Will exactly **one** module use it, ever? Put it in that module's folder.
2. Will two or more modules use it, **or** is it a cross-cutting concern (errors, persistence, queries)? Put it in the appropriate `libs/<bucket>/` and re-export it from that bucket's `index.ts`. A query goes to `@repositories`; a business rule goes to `@domain`.
3. Doesn't fit any existing bucket but is genuinely shared? Think twice before adding a new bucket. A new bucket means a new `paths` entry in `apps/api/tsconfig.json` and the same one in `apps/web/tsconfig.json` (the web reads the API's types), an `index.ts` barrel, and a new mental category for everyone reading the code. Prefer fitting it into an existing bucket unless it is a clear cross-cutting concern.

## Within the flat files of `src/libs/`

These files are used by relative path, and **new code does not add another flat file**. Before writing a helper, look here:

```
src/libs/
├── actor.ts              # Actor, actorOf, actorColumns
├── client-ip.ts          # clientIp
├── filter-where.ts       # textWhere, dateWhere, choiceWhere, flagWhere, choiceClause, oneOf, idIn
├── http-cache.ts         # stillFresh, acceptsGzip
├── ipv4.ts               # IPV4, invalidIp
├── like.ts               # literalPattern, literalExact
├── mime.ts               # XLSX_TYPE
├── netcheck.ts           # reachability probes for devices
├── nik.ts                # normalizeNik
├── openapi-*.ts          # OpenAPI document helpers (see openapi.md)
├── page.ts               # pageFields, pageOf
├── redis.ts              # redis, pingRedis
├── schemas.ts            # shared TypeBox schemas (a schema used by one module belongs in that module)
├── storage.ts            # stored files: sounds, photos, imports, APK
├── test-store.ts         # the test database and Redis the suite is allowed to use
├── uuid.ts               # isUuid
└── validation-issues.ts  # validationIssues
```

When a flat file is moved into a bucket, its importers change to the alias in the same commit.

## Examples: where to put it

- A query ("employees with an active ticket"), used by the ticket and the roster modules: `libs/repositories/employee.repository.ts`, re-exported from `libs/repositories/index.ts`. Extend an existing repository before creating a new one per query.
- A business rule two modules apply (for example a readiness derivation the allocation and the roster modules both use): `libs/domain/<name>.ts`, re-exported from `libs/domain/index.ts`.
- A regex for validating phone numbers, used by two modules' schemas: a bucket by function, created by the rule above (not a module's schema file, not a new flat file).
- A constant for one module only (a limit in the ticket module): the module's own file, not `libs/`.
- An enum the web also needs (a menu slug, an access mode): `@universe/contracts`, not a TypeBox schema.
- A new Elysia plugin: `src/plugins/<concern>.ts` with a `name` (see `plugins.md`).

## Don't

- Don't `import` from another module via a relative path. If you are typing `../ticket/...`, stop: the thing belongs in `libs/`.
- Don't export a function from a module's `service.ts` for another module to call. That was ADR-0011's door and ADR-0016 closed it for new code.
- Don't duplicate a helper across modules "for now". Lift it on the first reuse, not the third.
- Don't import directly from a bucket's file (`@repositories/user.repository`) when the barrel re-exports it: always import from the bucket root (`@repositories`). Deep imports are acceptable only when the barrel intentionally omits the symbol.
- Don't add a new top-level folder under `src/` for shared code. The existing ones are `src/libs/<bucket>/`, `src/db/` (the schema and the client), `src/plugins/` and `src/modules/`; that is all.
- Don't put a TypeBox schema in `@universe/contracts`.
