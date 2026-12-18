---
paths:
  - "apps/api/**"
---

# Project Rules

Coding rules for `apps/api` (Bun + Elysia + Drizzle + PostgreSQL). Each file is a focused,
enforceable contract: read the relevant one before writing code in that area. Every file here,
this index included, loads only for work under `apps/api` (see "Known tensions"). Each rule file
is written from the reference file of the same name in `aolus-software/clean-elysia`
(`.claude/rules/`), and says where it differs from it.

**Differs from the reference, in this index.** The reference's rules carry no front matter and its
index says so; ours carry `paths: apps/api/**` and the consistency check requires it. The reference
has 28 files; we have 22 rule files and this index. We do not write `commit.md`, `audit-findings.md`,
`di.md`, `mail.md`, `queue.md`, `i18n.md` or `rate-limiting.md` (decided in
[#245](https://github.com/namassist/universe-app/issues/245); see [#248](https://github.com/namassist/universe-app/issues/248)),
so the index has no row for them; and we add `security.md` and `database.md`, which have no reference
counterpart. The reference's "Always in scope" holds five rules; ours holds four, because a halt
rule, a documentation rule and the rest cannot apply to a change outside `apps/api`.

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
| [handlers-crud.md](./handlers-crud.md) | `src/modules/<name>/index.ts`: the canonical five-route CRUD module and its status codes. There is no reference module yet                                                                                        |
| [validation.md](./validation.md)       | `src/modules/<name>/schema.ts`: TypeBox request and response schemas, naming, field requirements, enums, list-query schemas, what never appears in a response                                                     |
| [services.md](./services.md)           | `src/modules/<name>/service.ts`: business rules, transaction ownership, no HTTP context, throwing refusals                                                                                                        |
| [services-crud.md](./services-crud.md) | `src/modules/<name>/service.ts`: the canonical five-method CRUD service, which **owns the existence and uniqueness checks**. There is no reference module yet                                                     |
| [repositories.md](./repositories.md)   | `src/libs/repositories/*.repository.ts`: the only code that writes Drizzle queries, the optional transaction argument, a miss returns `null`, sort and filter allow-lists, page shape                             |
| [schema.md](./schema.md)               | `src/db/` (target: one file per aggregate plus a barrel): Drizzle tables, enums, columns, foreign keys, migrations                                                                                                |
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
- **Code follows the rules, not the other way round.** The rules describe the target; existing code
  is refactored to them later ([#247](https://github.com/namassist/universe-app/issues/247)). The
  reason is consistency: every module ends in one shape, instead of the rules bending to whatever
  today's code happens to do. New code follows the rules whatever its neighbours look like.
- A name a rule gives that does not exist yet (the error classes, the response toolkit, the
  repositories) is marked "not yet". Do not assume it exists; check the code.
- Do not introduce a new pattern without updating the relevant rule first
  ([documentation.md](./documentation.md)). A new rule file must be added to this index: the
  consistency check (`bun run test:scripts`, `scripts/rules-consistency.test.ts`) fails when the
  index misses a file or lists one that is not there, when a relative link between rule files is
  broken, and when a rule file lacks `paths: apps/api/**`.
- Two custom lints (`apps/api/eslint/`: `universe-api/no-cross-module-import` and
  `universe-api/no-db-in-controller`) enforce the import boundaries between modules and the
  controller's ban on the database client; a `no-restricted-imports` block in `eslint.config.mjs`
  (ADR-0011) keeps a module's domain code from importing its own controllers. Their legacy lists
  pin the code that does not follow yet and only shrink.

## Known tensions between these rules and the code

Each is recorded with its reason, because the reasoning is what stops it being reopened as a
drive-by. A _new_ tension is raised, not resolved silently:
[contradiction-halt.md](./contradiction-halt.md).

### Refusals are thrown, in a new envelope, and mobile is excepted

Handlers and services throw one of six error classes (400, 401, 403, 404, 422, 429), each carrying
a word `code`, and never return an error object or set a 4xx status by hand. The envelope is the
reference's plus a `code` on every error, because the web branches on it. A business conflict that
is a 409 today becomes a 422, for the reference's reason: a well-formed request that fails a
business rule. **Routes under `/v1/mobile/*` keep today's `{ code, message }` and 409**, because
shipped phone builds lag and depend on it ([errors-and-responses.md](./errors-and-responses.md),
[handlers.md](./handlers.md)). The classes and the response toolkit do not exist yet.

### ADR-0012 and ADR-0013 yield to the reference

The list response shape and the `filter[key]=value` grammar come from the reference, so ADR-0012
(`pageOf`, `src/libs/page.ts`) and ADR-0013 (the field-operator filter URL grammar) yield on those
two points; each carries a dated amendment note. Their other content (server-side paging, list
state in the URL, pills as the filter UI) stands ([repositories.md](./repositories.md)).

### The halt rule is no longer always on

The reference's `contradiction-halt.md` applies to every change. Ours is scoped to `apps/api/**`
like every other file here, so it does not load for work in `apps/web`, which has its own rules
(`apps/web/AGENTS.md`). A contradiction found in `apps/web` is not caught by this rule.

### Four named deviations that stay ours

- **The `auth` macro, not guards.** `auth: { menu, mode }` plus the caller's scope replaces the
  reference's `PermissionGuard` and `RoleGuard`, because our permission model is menu-based
  ([rbac.md](./rbac.md)).
- **Routes stay under `/v1`**, because shipped mobile builds lag ([routes.md](./routes.md)).
- **Tests sit in a `test/` folder beside the code they cover** (ADR-0011), not in a top-level
  `tests/` ([testing.md](./testing.md)).
- **Formatting is our Prettier configuration**, and import order is not machine-enforced in
  `apps/api` ([clean-code.md](./clean-code.md)).

### Legacy lists

`apps/api/eslint/legacy.mjs` pins the modules that import another module or the database client
from a controller today. That code is legacy: it is not a model, it is not moved by the rules, and
the lists only shrink, as a module is refactored (#247). Other legacy that has no list yet (the
flat files in `src/libs/`, `src/db/schema.ts` as one file, services that return `kind`-tagged
results, the 409 answers) is named in the file that governs it.

### `plugins.md` and `security.md` are slated to move to docs

They describe how `src/plugins/` is built and what the team agreed on security more than they bind
new code, so [#246](https://github.com/namassist/universe-app/issues/246) moves them to docs. Until
it does, treat both as rules.

### Today's code does not follow the rules yet

No module has the handler, service and repository shape: `src/libs/repositories/` is empty,
queries sit in controllers, and `src/db/schema.ts` is one 2,600-line file. This is deliberate: the
refactor of `apps/api` and `apps/web` (and the integration clients) is
[#247](https://github.com/namassist/universe-app/issues/247), in one release, with mobile excepted.
Until then an agent follows the rule for new code and leaves the neighbours alone, and the two
`*-crud.md` files say there is no reference module yet; the first module built to them becomes it.
