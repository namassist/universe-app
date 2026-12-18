---
paths:
  - "apps/api/**"
---

# Rule: Elysia app structure and layering

The framework-level contract: what each layer is allowed to do, what already exists, and where the global stack lives. The per-file detail is in `modules.md` (routes, schemas, services), `handlers.md` and `repositories.md` (queries). This rule is the shape they fit into.

The layering is [ADR-0016](../../docs/adr/0016-new-api-code-is-handler-service-repository-and-modules-do-not-import-each-other.md), and the principle behind all of these rules is that code follows the rules: new code follows them whatever its neighbours do. The global stack is composed once in `src/app.ts`; configuration is `src/env.ts`; authorization is the `auth` macro.

## Layering

```
route handler (index.ts) -> service.ts -> repository -> DB
```

- **Handler** does HTTP and nothing else: destructure the context, call **one** service method, return the result in the response envelope (see `handlers.md` and `errors-and-responses.md`). Authorization is declared on the route with the `auth` macro, not written in the body (see `rbac.md`).
- **Service** owns business logic: state-dependent validation, transactions, cache invalidation. It is the only layer that opens a transaction.
- **Repository** owns Drizzle queries and accepts an optional `tx?: Transaction` (the type exported by `src/db/index.ts`). It never opens a transaction of its own.

**Never skip a layer.** A handler does not import `db` to run a query (`universe-api/no-db-in-controller` fails the lint) and does not import a repository (`universe-api/no-repository-in-controller`); a repository does not decide business rules. A handler that needs a refusal does not return it: how a refusal is expressed is in `errors-and-responses.md`.

A handler that calls two services is a smell, but it is the _only_ place allowed to; cross-feature orchestration never lives in a service that belongs to one feature.

The one exception is the health route, `/health` in `src/app.ts`, which pings through `pingDb()` from `src/db/index.ts`; it is not a precedent.

## Services are objects, repositories are factories

Services export a plain object literal: `export const UserService = { ... }`. No classes, no `this`, no constructors, no inheritance.

Repositories export a factory: `export const UserRepository = () => ({ ... })`, and callers invoke it **per call**: `await UserRepository().getDetail(id)`. Don't hoist it to a module-level const.

## Reuse before you build

Before writing a helper, a constant, or a response shape, check whether it already exists. These exist:

| Where                              | Already there                                                                                                                                                                                                      |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `src/db/index.ts`                  | `db`, `schema`, `Transaction`, `isUniqueViolation`, `isForeignKeyViolation`, `isLockConflict`, `foreignKeyConstraint`, `pingDb`                                                                                    |
| `src/env.ts`                       | `env`, `isProd`, `trustProxy`, `opsPasswordHash`                                                                                                                                                                   |
| `src/plugins/auth.ts`              | `requireAuth` (the `auth: { menu, mode }` macro), `requireSession`, `requireSelf`, `toPrincipal`, `toUserPrincipal`, `sessionUser`, `AuthOptions`                                                                  |
| `@utils`                           | `ResponseToolkit`, `commonResponse`, `commonPaginatedResponse`, `fileResponse`; `hashPassword`, `verifyPassword`; `invalidateUser`, `invalidateDevice`, `invalidatePermissions` and the principal cache they clear |
| `@types`                           | `PaginationResponse`, `PaginationMeta`: the page a list returns                                                                                                                                                    |
| `@repositories`                    | `EmployeeRepository`: `scopeWhere`, `nikInScope`, `departmentIdOfNik`                                                                                                                                              |
| `src/libs/page.ts`                 | `pageFields`, `pageOf`: the old `{ rows, total, page, pageSize }` page, kept for the routes #247 migrates; a new list answers with `commonPaginatedResponse`                                                       |
| `src/libs/filter-where.ts`         | `choiceWhere`, `flagWhere`, `choiceClause`, `oneOf`, `idIn`: filter clauses for list queries                                                                                                                       |
| `src/libs/like.ts`                 | `literalPattern`, `literalExact`: escape user text before `LIKE`                                                                                                                                                   |
| `src/libs/actor.ts`                | `Actor`, `actorOf`, `actorColumns`                                                                                                                                                                                 |
| `src/libs/schemas.ts`              | TypeBox schemas shared across routes (a schema used by one module belongs in that module's `schema.ts`)                                                                                                            |
| `src/libs/validation-issues.ts`    | `ValidationIssue`, `validationIssues`                                                                                                                                                                              |
| `src/libs/storage.ts`              | stored file names, paths, `write*`/`delete*` and `ping*` for sounds, photos, imports and the APK                                                                                                                   |
| `src/libs/uuid.ts`, `nik.ts`       | `isUuid`, `normalizeNik`                                                                                                                                                                                           |
| `src/libs/client-ip.ts`, `ipv4.ts` | `clientIp`, `IPV4`, `invalidIp`                                                                                                                                                                                    |
| `src/libs/http-cache.ts`           | `stillFresh`, `acceptsGzip`                                                                                                                                                                                        |
| `src/libs/redis.ts`                | `redis`, `pingRedis`                                                                                                                                                                                               |
| `src/libs/openapi-*.ts`            | the OpenAPI document helpers (`documentResponses`, `withExamples`, `as30`); see `openapi.md`                                                                                                                       |
| `@universe/contracts`              | shared enums, menus and ids (`MenuSlug`, `AccessMode`, `isUuid`, `API_VERSION`): browser-safe, no runtime TypeBox                                                                                                  |

If your thing is genuinely new and used from more than one place, it goes into a `src/libs/` bucket, not into a module: see `shared-code.md`. Import a bucket through its alias; a flat file of `src/libs/` is imported by relative path.

## Config

Read configuration only through `env` from `src/env.ts`. It validates the environment once and everything else derives from it.

**Never touch `process.env` outside `src/env.ts`.** If a value you need is not on `env`, add it there (one named field, typed) rather than reading the raw variable at the call site. Tests read `TEST_DATABASE_URL` and `TEST_REDIS_URL` through `src/libs/test-store.ts`, never the dev ones (see `testing.md`).

## The global stack belongs to `app.ts`

`src/app.ts` composes the cross-cutting concerns once: the Operations Center metrics (`opsMetrics()`), CORS, the OpenAPI document, the error and validation handling, and the `/v1` prefix every route mounts under. Anything global is already there and is configured **once**.

Do not add a global concern from inside a feature module. Elysia dedups plugins by the `name` passed to `new Elysia({ name })`, so a named plugin `.use`d twice is applied once, but an **anonymous** instance is not deduped and will run twice. That is how you end up counting a request twice. Give every plugin you write a `name` (`requireAuth` is `"auth/macro"`; see `plugins.md`).

A protected module composes `.use(requireAuth)` and declares `auth` on each route; a public route simply does not declare it. A module is mounted by `src/app.ts` under the `/v1` prefix (see `routes.md`), never by another module.

## Sibling rules

`modules.md` (the module layout) · `handlers.md` (the route file) · `services.md` (business logic) · `repositories.md` (queries, `tx`) · `shared-code.md` (which `libs/` bucket) · `imports-and-naming.md` · `rbac.md` (the `auth` macro) · `errors-and-responses.md` (refusals and the envelope) · `openapi.md` (route `detail` and the baseline) · `testing.md` · `clean-code.md`

When this rule and a layer rule disagree on a detail, the layer rule is more specific and wins.
