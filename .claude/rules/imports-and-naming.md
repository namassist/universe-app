---
paths:
  - "apps/api/**"
---

# Rule: Imports and naming

Cross-layer imports go through a path alias. Filenames and symbols follow a fixed shape per role.

Import order is not machine-enforced in `apps/api`: follow the order of the file you are editing and let Prettier format the rest.

## Path aliases

Defined in `apps/api/tsconfig.json` `paths` and resolved by Bun directly: there is no extra resolver plugin. The full list:

| Alias                 | Maps to                                                         |
| --------------------- | --------------------------------------------------------------- |
| `@repositories`       | `src/libs/repositories/index.ts`                                |
| `@domain`             | `src/libs/domain/index.ts`                                      |
| `@errors`             | `src/libs/errors/index.ts`                                      |
| `@utils`              | `src/libs/utils/index.ts`                                       |
| `@types`              | `src/libs/types/index.ts`                                       |
| `@logger`             | `src/libs/logger/index.ts`                                      |
| `@universe/contracts` | `packages/contracts` (a workspace package, not a `paths` entry) |

`apps/web` type-checks `apps/api/src/app.ts` through the Eden `App` type, so an alias that anything `app.ts` reaches needs a `paths` entry in `apps/web/tsconfig.json` too, or the web typecheck fails. That file holds the entry for `@logger`.

Rules:

- **Use the alias for a `libs/` bucket that has one.** Never `../../libs/repositories/...`. A bucket without an alias (the flat files of `src/libs/`, `src/db/`, `src/plugins/`) is imported by relative path; the alias comes with the bucket (see `shared-code.md`).
- **Import from the bucket root, not a deep path.** `import { UserRepository } from "@repositories"`, not `"@repositories/user.repository"`. Each `src/libs/<bucket>/index.ts` is a barrel: a new file that is not re-exported there won't resolve. See [shared-code.md](./shared-code.md).
- **Relative imports are allowed only inside the same module folder**: `./schema`, `./service`. A relative import that climbs above the module root (`../ticket/...`) means the code belongs in `libs/`, and `universe-api/no-cross-module-import` fails the lint on it. Imports of `src/db`, `src/env.ts`, `src/plugins` and the flat `src/libs` files are the other relative imports, and they are outside the module.
- **The browser-safe shared package is `@universe/contracts`**: enums, menus and ids. Never a TypeBox schema, never anything that imports Elysia.

## File naming

kebab-case throughout, with a role suffix where the role isn't implied by the folder:

| Kind                    | Pattern                                                                                                   | Example                        |
| ----------------------- | --------------------------------------------------------------------------------------------------------- | ------------------------------ |
| Repository              | `<entity>.repository.ts` in `src/libs/repositories/`                                                      | `employee.repository.ts`       |
| Domain logic            | `<name>.ts` in `src/libs/domain/`                                                                         | a rule two modules share       |
| Plugin                  | `<concern>.ts` in `src/plugins/`                                                                          | `auth.ts`                      |
| Env and config          | `src/env.ts`                                                                                              | `env.ts`                       |
| Drizzle tables          | one file per aggregate in `src/db/schema/` (see `schema.md`)                                              | `schema.ts`                    |
| Module files            | `index.ts` / `schema.ts` / `service.ts`                                                                   | `src/modules/ticket/schema.ts` |
| Other files in a module | `<what-it-holds>.ts`, kebab-case, no role suffix                                                          | `board-audit.ts`               |
| Test                    | `test/<stem>.test.ts` or `test/<stem>.<aspect>.test.ts`, where `<stem>.ts` sits beside the `test/` folder | `test/service.test.ts`         |

Module files carry no role suffix: the folder is the namespace, so it is `service.ts`, never `ticket.service.ts`, inside `src/modules/ticket/`. A test is named after a file it covers, and `bun run check:test-names` (in `apps/api`) fails a test that is not (see `testing.md`). Cross-feature tests, which cover no one file, sit in `src/test/`.

## Symbol naming

- **Drizzle tables: plain lowercase-plural camelCase, no suffix**: `users`, `roles`, `rolePermissions`, `userRoles`. Not `usersTable`, not `UserTable`.
- **Drizzle enums**: the `pgEnum` is camelCase of the column's concept with no suffix (`accessMode = pgEnum("access_mode", ACCESS_MODES)`, `scope`, `deviceKind`). The values are a `SCREAMING_CASE` const array in `@universe/contracts` (`ACCESS_MODES`) with a PascalCase type derived from it (`AccessMode`), and the TypeBox schema is PascalCase ending in `Schema` (`AccessModeSchema = t.UnionEnum(ACCESS_MODES)`). The three ship together; see [validation.md](./validation.md) and `schema.md`.
- **Repositories**: `PascalCaseRepository` factory: `EmployeeRepository`.
- **Services**: `PascalCaseService` plain-object export: `TicketService`.
- **Plugins**: the existing macros are camelCase (`requireAuth`, `requireSession`, `requireSelf`) and the Elysia `name` is slash-separated (`"auth/macro"`, `"auth/session"`, `"auth/self"`). See [plugins.md](./plugins.md).
- **Modules**: `PascalCaseModule` (`TicketModule`) The Elysia `prefix` and tag are kebab-case.
- **Schemas**: PascalCase ending in `Schema`: `TicketCreateSchema`, `TicketListSchema` (see `validation.md`).
- **Error classes**: `PascalCaseError`, six of them (see `errors-and-responses.md`). Each carries a word `code` in `snake_case`, as `validation_failed`, `not_found` and `internal_error` do.

## TypeScript and formatting

Formatting is Prettier's job (`bun run format`, checked by `bun run format:check`): 2-space indentation, double quotes, semicolons, trailing commas `es5`, 80-column print width. Don't argue with it in review.

Type rules that are actual errors, not preferences (`tsconfig.base.json` and `eslint.config.mjs`):

- `strict` is on, plus `noUncheckedIndexedAccess` (an index access is `T | undefined`; narrow it), `verbatimModuleSyntax` (a type-only import is written `import type` or `type X`) and `isolatedModules`.
- `@typescript-eslint/no-explicit-any` is an **error** (from `tseslint.configs.recommended`, applied to `apps/api/**/*.ts`). Use `unknown` and narrow.
- Unused variables are an error through the same recommended set (`@typescript-eslint/no-unused-vars`).
- Write explicit return types on exported functions, especially repository and service methods. ESLint does not enforce this, so it is on you.
- Comments explain _why_ when the why is non-obvious. No line-by-line narration.

Write no unused locals or parameters, no implicit returns, no switch fallthrough and no floating promises: no tool checks them, so it is on you. There is no `_` prefix convention for unused parameters.
