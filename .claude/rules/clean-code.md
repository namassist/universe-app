---
paths:
  - "apps/api/**"
---

# Rule: Clean code

Formatting and most type discipline are machine-enforced. This rule covers what the machine checks, and the conventions it cannot check.

## The commands

| Task                  | Script                 |
| --------------------- | ---------------------- |
| Lint                  | `bun run lint`         |
| Lint and fix          | `bun run lint:fix`     |
| Format                | `bun run format`       |
| Check formatting only | `bun run format:check` |
| Type check            | `bun run typecheck`    |
| Test (in `apps/api`)  | `bun test`             |

These scripts run from the repo root through Turbo (`lint`, `lint:fix` and `typecheck` fan out to each package; `format` and `format:check` are Prettier over the whole repo). In `apps/api` the same scripts exist as `bun run lint`, `bun run lint:fix` and `bun run typecheck` (`tsc --noEmit`); use `bun run`, never `npm`, `npx` or bare `tsc`.

Before review and before every commit, run the whole list in `CLAUDE.md` ("Before review and before every commit"). For `apps/api` work that is:

```bash
bun run format:check && bun run lint && bun run typecheck
(cd apps/api && bun test)
bun run test:scripts     # repo scripts, including the layer-lint test
(cd apps/api && bun run openapi:check && bun run check:load-order \
  && bun run check:test-names)
```

`openapi:check` proves a refactor changed no endpoint ([openapi.md](./openapi.md)). `check:load-order` proves every source file loads alone, which catches import cycles. `check:test-names` holds the test naming rule ([testing.md](./testing.md)).

Let the tools fix things. Reaching for `// eslint-disable-next-line` to silence a rule is a last resort. A new disable needs a reason on the same comment, and application code should not collect more.

## Formatting (Prettier, `.prettierrc.json`)

Two spaces for indentation. Double quotes. Semicolons. Trailing commas `es5` (in multi-line arrays and objects, not in function parameter lists). Print width 80. LF line endings (`.editorconfig`). Don't argue with it, don't hand-align, don't reformat a file you didn't otherwise touch.

Import order is not machine-enforced in `apps/api`. Follow the order of the file you are editing (third-party, then `@universe/*` and aliases, then relative) and see [imports-and-naming.md](./imports-and-naming.md).

`apps/api/drizzle/` (generated migrations and journal), `apps/api/docs/openapi-baseline.json` and the vendored `.agents/` and `.claude/skills` are in `.prettierignore`: never format them by hand.

## Types

- `@typescript-eslint/no-explicit-any` is an **error** (it is in `tseslint.configs.recommended`, applied to `apps/api/**/*.ts`). Use `unknown` and narrow. `catch (err: unknown)` is the shape; do not cast your way out.
- `strict` is on, plus `noUncheckedIndexedAccess` (an index or `Record` lookup is `T | undefined`: narrow it), `verbatimModuleSyntax` (a type-only import is written `import type` or `import { type X }`) and `isolatedModules` (`tsconfig.base.json`).
- `@typescript-eslint/no-unused-vars` is an error (from the recommended set). Delete what is unused. Also write no unused locals or parameters, no implicit returns and no switch fallthrough: the compiler does not catch them, so it is on you.
- **Explicit return types on every exported function**, and explicit parameter types throughout. ESLint does _not_ enforce this (`explicit-function-return-type` is not configured), so it is on you. An exported service method or repository method whose return type is inferred is a review comment. The existing `plugins/auth.ts` exports show the shape (`toUserPrincipal(user: CachedUser): UserPrincipal`).
- Declare nullable and union locals with the type written out: `const user: UserDetail | null = ...`.
- No unused expressions and no shadowed names; ESLint does not check them, so it is on you.

## Promises

Every promise is `await`ed, `return`ed, or explicitly `.catch(...)`ed. No tool flags a floating promise, so it is on you. The one place a promise is deliberately not awaited is detached bookkeeping that must never reach the request, such as the `recordDetached` call in `modules/operations-center/metrics.ts`, which sits inside a `try`/`catch` that says why. Anything else is a bug.

Prefer `async`/`await` over promise chains. Handle errors explicitly; a swallowed `catch` that logs nothing is a bug unless, like the metrics hook, it says in a comment why the error must not surface.

## Logging

- Log through `logger` from `@logger` (Pino, ADR-0017): `logger.error({ method, path }, "request failed")`, `logger.info({ ticketId }, "ticket issued")`. Choose the level that fits; the log level is `LOG_LEVEL`.
- The message is a fixed string. Put the identifiers you would want to query in the fields object that comes first, not in the message: no interpolated sentence.
- Never log a password, a token, a session id or a token-bearing URL (log the path without its query string). This holds whatever does the logging. The logger's `redact` list censors the usual credential field names, but it is a safety net, not a reason to pass a secret.
- Log an error under `err`: `logger.error({ err: error }, "request failed")`. There the logger drops the values bound to a failed query and keeps its SQL, the Postgres message and `err.postgres` (code, table, column, constraint). The Postgres message may still quote the one value it could not convert. This is a safety net of the same kind: it does not see an error under another key or one interpolated into the message.
- Do not add another logging library without a decision of its own (an ADR).
- Do not use `console` in `apps/api/src`: `no-restricted-globals` fails the lint on a bare `console` reference and names this file (it does not see `globalThis.console`; do not reach it that way). The files that still call it sit on `LEGACY_CONSOLE_CALLERS` in `apps/api/eslint/legacy.mjs` until #247 moves them; the list only shrinks, and a new file never joins it. The seeds, the bootstrap and `apps/api/scripts/` print to a terminal on purpose and are outside the rule.

## Environment

No `process.env` outside `src/env.ts`. Configuration is read through `src/env.ts` (`env`, `isProd`). A new variable is validated there, and added to `apps/api/.env.example`. The seed scripts are the one other place that reads it.

## Comments

One block comment above a function, class, or genuinely non-obvious block, explaining **what and why**. No line-by-line narration of statements that already read clearly. Delete commented-out code rather than shipping it.

## Don't

1. No emoji, icons, box-drawing, or decorative symbols, in code, comments, log messages, or generated files.
2. No `console.*` in `apps/api/src`: log through `@logger` (see Logging). The lint enforces it; do not add a file to the legacy list or an `eslint-disable` to get past it.
3. No `any`.
4. No unawaited promise.
5. No `process.env` access outside `src/env.ts` in new code (see Environment).
6. No new README, CHANGELOG, or docs file unless it was asked for. Keeping an existing doc true is a different obligation; see [documentation.md](./documentation.md).
7. No hand-edit of generated files (`apps/api/drizzle/`, `openapi-baseline.json`); regenerate them with their script.
