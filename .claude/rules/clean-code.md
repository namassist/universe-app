---
paths:
  - "apps/api/**"
---

# Rule: Clean code

Formatting and most type discipline are machine-enforced. This rule covers what the machine checks, and the conventions it cannot check.

Written from the reference's `clean-code.md` (61 lines). Differs from the reference: the commands are ours (no Makefile), the Prettier settings are ours, the type and lint rules are only those `eslint.config.mjs` and `tsconfig.base.json` enforce, and the logging section describes what `apps/api` has (no structured logger yet). Each difference is named where it sits.

## The commands

| Task                  | Script                 |
| --------------------- | ---------------------- |
| Lint                  | `bun run lint`         |
| Lint and fix          | `bun run lint:fix`     |
| Format                | `bun run format`       |
| Check formatting only | `bun run format:check` |
| Type check            | `bun run typecheck`    |
| Test (in `apps/api`)  | `bun test`             |

Differs from the reference: no Make target column, because the repo has no Makefile. These scripts run from the repo root through Turbo (`lint`, `lint:fix` and `typecheck` fan out to each package; `format` and `format:check` are Prettier over the whole repo). In `apps/api` the same scripts exist as `bun run lint`, `bun run lint:fix` and `bun run typecheck` (`tsc --noEmit`); use `bun run`, never `npm`, `npx` or bare `tsc`.

Before review and before every commit, run the whole list in `CLAUDE.md` ("Before review and before every commit"). For `apps/api` work that is:

```bash
bun run format:check && bun run lint && bun run typecheck
(cd apps/api && bun test)
bun run test:scripts     # repo scripts, including the layer-lint test
(cd apps/api && bun run openapi:check && bun run check:load-order \
  && bun run check:test-names)
```

`openapi:check` proves a refactor changed no endpoint ([openapi.md](./openapi.md)). `check:load-order` proves every source file loads alone, which catches import cycles. `check:test-names` holds the test naming rule ([testing.md](./testing.md)).

Let the tools fix things. Reaching for `// eslint-disable-next-line` to silence a rule is a last resort. The disables that exist in `apps/api/src` today are three: one `@typescript-eslint/no-unused-vars` block in `libs/schemas.ts`, and two `@typescript-eslint/triple-slash-reference` lines in `modules/external-sources/fingerprint.ts` and `fingerprint-live.ts`, each with a reason beside it. A new disable needs a reason on the same comment, and application code should not collect more.

## Formatting (Prettier, `.prettierrc.json`)

Two spaces for indentation. Double quotes. Semicolons. Trailing commas `es5` (in multi-line arrays and objects, not in function parameter lists). Print width 80. LF line endings (`.editorconfig`). Don't argue with it, don't hand-align, don't reformat a file you didn't otherwise touch.

Differs from the reference: the reference uses tabs, `all` trailing commas and `simple-import-sort` at error level. Ours is the repo's Prettier config; `apps/api` has no import-sorting plugin (the import order plugin is configured for `apps/web` only), so import order is not machine-enforced in `apps/api`. Follow the order of the file you are editing (third-party, then `@universe/*` and aliases, then relative) and see [imports-and-naming.md](./imports-and-naming.md).

`apps/api/drizzle/` (generated migrations and journal), `apps/api/docs/openapi-baseline.json` and the vendored `.agents/` and `.claude/skills` are in `.prettierignore`: never format them by hand.

## Types

- `@typescript-eslint/no-explicit-any` is an **error** (it is in `tseslint.configs.recommended`, applied to `apps/api/**/*.ts`). Use `unknown` and narrow. `catch (err: unknown)` is the shape; do not cast your way out.
- `strict` is on, plus `noUncheckedIndexedAccess` (an index or `Record` lookup is `T | undefined`: narrow it), `verbatimModuleSyntax` (a type-only import is written `import type` or `import { type X }`) and `isolatedModules` (`tsconfig.base.json`).
- `@typescript-eslint/no-unused-vars` is an error (from the recommended set). Delete what is unused. Differs from the reference: our tsconfig does not set `noUnusedLocals`, `noUnusedParameters`, `noImplicitReturns` or `noFallthroughCasesInSwitch`, so the compiler does not catch those; do not write code the reference's flags would reject.
- **Explicit return types on every exported function**, and explicit parameter types throughout. ESLint does _not_ enforce this (`explicit-function-return-type` is not configured), so it is on you. An exported service method or repository method whose return type is inferred is a review comment. The existing `plugins/auth.ts` exports show the shape (`toUserPrincipal(user: CachedUser): UserPrincipal`).
- Declare nullable and union locals with the type written out: `const user: UserDetail | null = ...`.
- `no-unused-expressions` and `no-shadow` are not configured; the reference treats them as errors, so treat them as errors here too.

## Promises

Every promise is `await`ed, `return`ed, or explicitly `.catch(...)`ed. Differs from the reference: `@typescript-eslint/no-floating-promises` is **not** configured here (it needs type-aware lint, which `eslint.config.mjs` does not enable), so nothing flags a floating promise and it is on you. The one place a promise is deliberately not awaited is detached bookkeeping that must never reach the request, such as the `recordDetached` call in `modules/operations-center/metrics.ts`, which sits inside a `try`/`catch` that says why. Anything else is a bug.

Prefer `async`/`await` over promise chains. Handle errors explicitly; a swallowed `catch` that logs nothing is a bug unless, like the metrics hook, it says in a comment why the error must not surface.

## Logging

Differs from the reference. The reference logs through a structured pino `log` from `@utils` and forbids `console.*`. `apps/api` has no such logger (verified: no `pino`, no logger module under `src/`), and `console.*` is how the API logs today (about 112 calls: the unhandled-error branch in `app.ts`, the `[integration]` audit lines, the seed scripts). So:

- A structured logger and its alias are **not yet**. Until one exists, application code that must log writes one fixed message line with a bracketed area prefix, as the code around it does: `console.error("[api] unhandled", error)`, `console.log(\`[integration] ${line}\`)`.
- Keep the message a fixed string and put the identifiers after it; do not build a sentence by interpolating values you would want to query.
- Never log a password, a token, a session id or a token-bearing URL. This is the reference's rule and holds regardless of the logger.
- Do not add a logging library as part of an unrelated change; that is its own decision.

## Environment

Differs from the reference's "no `process.env` outside `@config`": there is no `@config` alias. Configuration is read through `src/env.ts` (`env`, `isProd`). A new variable is validated there, and added to `apps/api/.env.example`. `process.env` is read directly today only in `src/env.ts` itself, the seed scripts and these legacy sites: `modules/auth/login-throttle.ts`, `modules/auth/site-network.ts`, `modules/notice/fcm.ts`, `modules/operations-center/keys.ts` and `modules/operations-center/metrics.ts`. New code does not add to that list.

## Comments

One block comment above a function, class, or genuinely non-obvious block, explaining **what and why**. No line-by-line narration of statements that already read clearly. Delete commented-out code rather than shipping it.

## Don't

1. No emoji, icons, box-drawing, or decorative symbols, in code, comments, log messages, or generated files.
2. No new `console.*` in application code beyond the existing logging practice above; no stray `console.log` debugging.
3. No `any`.
4. No unawaited promise.
5. No `process.env` access outside `src/env.ts` in new code (see Environment).
6. No new README, CHANGELOG, or docs file unless it was asked for. Keeping an existing doc true is a different obligation; see [documentation.md](./documentation.md).
7. No hand-edit of generated files (`apps/api/drizzle/`, `openapi-baseline.json`); regenerate them with their script.
