---
paths:
  - "apps/api/**"
---

# Project Rules

Coding rules for `apps/api` (Bun + Elysia + Drizzle + PostgreSQL). Each file is a focused,
enforceable contract: read the relevant one before writing code in that area. Every file here,
this index included, loads only for work under `apps/api` (see "Known tensions"). A rule file is a contract an agent follows: it holds binding rules only.

**Status note.** The building blocks the rules assume (the repositories, the list and filter
helpers) may not exist yet, and a bucket's barrel may still be empty. When a task needs one, build it exactly
as the rules say, in the place the rules say; never copy a legacy pattern, and report the gap.

## Always in scope

These apply to **every** change under `apps/api`, regardless of which files it touches. Read them
first.

| Rule                                             | Scope                                                                                                                                                                                                                                                                           |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [contradiction-halt.md](./contradiction-halt.md) | A request that contradicts a rule, the architecture, or a security invariant is reported and halted, never silently implemented or worked around. Lists our invariants and known sharp edges. An unrelated defect found on the way is reported, not fixed in the current change |
| [documentation.md](./documentation.md)           | A doc your change makes wrong is fixed in the **same** change; lists every doc that must stay in sync                                                                                                                                                                           |
| [clean-code.md](./clean-code.md)                 | The commands to run, formatting, explicit types, no `any`, comment density, and only the type and lint rules our tooling enforces                                                                                                                                               |
| [elysia.md](./elysia.md)                         | Layering (`handler -> service -> repository`), reuse-before-you-build table of helpers that exist, configuration and the global stack                                                                                                                                           |

## Layer rules

Ordered outside-in, the way a request travels.

| Rule                                   | Applies to                                                                                                                                                                                                        |
| -------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [modules.md](./modules.md)             | `src/modules/<name>/`: the shape of a module (`index.ts` routes, `schema.ts` TypeBox, `service.ts`, `test/` beside them) and how a big feature splits into nested modules                                         |
| [handlers.md](./handlers.md)           | `src/modules/<name>/index.ts`: what a route handler may do (HTTP only, one service call), the response envelope and what every route must declare. The mobile exception is named once, in errors-and-responses.md |
| [handlers-crud.md](./handlers-crud.md) | `src/modules/<name>/index.ts`: the canonical five-route CRUD module and its status codes.                                                                                                                         |
| [validation.md](./validation.md)       | `src/modules/<name>/schema.ts`: TypeBox request and response schemas, naming, field requirements, enums, list-query schemas, what never appears in a response                                                     |
| [services.md](./services.md)           | `src/modules/<name>/service.ts`: business rules, transaction ownership, no HTTP context, throwing refusals                                                                                                        |
| [services-crud.md](./services-crud.md) | `src/modules/<name>/service.ts`: the canonical five-method CRUD service, which **owns the existence and uniqueness checks**.                                                                                      |
| [repositories.md](./repositories.md)   | `src/libs/repositories/*.repository.ts`: the only code that writes Drizzle queries, the optional transaction argument, a miss returns `null`, sort and filter allow-lists, page shape                             |
| [schema.md](./schema.md)               | `src/db/` (one file per aggregate plus a barrel): Drizzle tables, enums, columns, foreign keys, migrations                                                                                                        |
| [shared-code.md](./shared-code.md)     | `src/libs/<bucket>/`: which bucket a thing belongs in, the alias table, barrel exports, and the rule that no module imports another module                                                                        |
| [plugins.md](./plugins.md)             | `src/plugins/`: the `auth` macros and the Elysia facts a plugin author needs (name dedupe, `as: "global"`). Slated to move to docs (#246)                                                                         |

## Cross-cutting concerns

| Rule                                                 | Applies to                                                                                                                                                          |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [rbac.md](./rbac.md)                                 | Authorization: the `auth: { menu, mode }` macro, the caller's scope (`all`, `dept`, `self`), a checklist for a new protected route, why an ungated route is open    |
| [security.md](./security.md)                         | Security invariants (no privilege field in a body, sessions and cookies, and the rest). Moved verbatim from `apps/api/docs/rules.md`; slated to move to docs (#246) |
| [database.md](./database.md)                         | `isUniqueViolation`, migrations through drizzle-kit only, files never through Postgres. Moved verbatim from `apps/api/docs/rules.md`                                |
| [routes.md](./routes.md)                             | Path composition, verb conventions, the `/v1` prefix, status codes. Points at `apps/api/docs/openapi-baseline.json` instead of a hand-kept route map                |
| [errors-and-responses.md](./errors-and-responses.md) | The success envelope, the six error classes with a word `code`, a business conflict is 422, the mobile exception                                                    |
| [openapi.md](./openapi.md)                           | What a route declares for the generated spec (`detail`, `response`), and `openapi:check` against the committed baseline                                             |
| [imports-and-naming.md](./imports-and-naming.md)     | Path aliases, import order, file and symbol naming                                                                                                                  |
| [testing.md](./testing.md)                           | `test/` beside the code, the test stores (`TEST_DATABASE_URL`, `TEST_REDIS_URL`), `bun test`, `check:test-names`                                                    |

## How to use

- These rules complement `CLAUDE.md` and `apps/api/AGENTS.md`; they do not replace them.
- When a rule conflicts with `CLAUDE.md`, the **rule file wins** (it is more specific). A rule that
  conflicts with an ADR is a tension to raise ([contradiction-halt.md](./contradiction-halt.md)),
  not to settle by picking one silently.
- **Code follows the rules, not the other way round.** New code follows the rules whatever its
  neighbours look like. The reason is consistency: every module ends in one shape.
- Do not introduce a new pattern without updating the relevant rule first
  ([documentation.md](./documentation.md)). A new rule file must be added to this index: the
  consistency check (`bun run test:scripts`, `scripts/rules-consistency.test.ts`) fails when the
  index misses a file or lists one that is not there, when a relative link between rule files is
  broken, and when a rule file lacks `paths: apps/api/**`. The same check holds the path aliases
  together: it fails when the `paths` of `apps/api/tsconfig.json` and of
  `apps/web/tsconfig.json`, the folders of `src/libs/` and the two alias tables disagree, or when a rule names an alias that does not exist.
- Three custom lints (`apps/api/eslint/`: `universe-api/no-cross-module-import`,
  `universe-api/no-db-in-controller` and `universe-api/no-repository-in-controller`) enforce the
  import boundaries between modules and the controller's ban on the database client and on
  repositories; a `no-restricted-imports` block in `eslint.config.mjs`
  (ADR-0011) keeps a module's domain code from importing its own controllers. Their legacy lists
  only shrink.

## Known tensions between these rules and the code

Each is recorded with its reason, because the reasoning is what stops it being reopened as a
drive-by. A _new_ tension is raised, not resolved silently:
[contradiction-halt.md](./contradiction-halt.md).

### Mobile keeps its own error shape

Handlers and services throw one of six error classes (400, 401, 403, 404, 422, 429), each carrying
a word `code`. **Routes under `/v1/mobile/*` keep `{ code, message }` and 409**, because shipped
phone builds lag and depend on it ([errors-and-responses.md](./errors-and-responses.md),
[handlers.md](./handlers.md)).

### ADR-0012 and ADR-0013 yield

The list response shape and the `filter[key]=operator.value` wire format are the rules', so
ADR-0012 (`pageOf`, `src/libs/page.ts`) and ADR-0013 (the field-operator filter URL grammar) yield
on those two points; each carries dated amendment notes. Their other content (server-side paging,
the operators inside the value, each list's own default order, list state in the URL, pills as the
filter UI) stands ([repositories.md](./repositories.md)).

### A role keeps its slug on rename

`roles` is unique on `slug`, derived from the name at create, and the index is the backstop that
cannot race ([services-crud.md](./services-crud.md)). A rename keeps the slug, because the seed and
account provisioning find their roles by it (`src/modules/roles/service.ts`, `update`). So on a
rename only the lookup checks the new name, against the other roles' slugs, and no index backs it:
a renamed role's old name stays taken, and two roles can come to share a name. The fix (find system roles by a
key that never changes, then let the slug follow the name) is tracked in
[#292](https://github.com/namassist/universe-app/issues/292).

### `plugins.md` and `security.md` are slated to move to docs

They describe how `src/plugins/` is built and what the team agreed on security more than they bind
new code, so [#246](https://github.com/namassist/universe-app/issues/246) moves them to docs. Until
it does, treat both as rules.
