---
paths:
  - "apps/api/**"
---

# Contradiction Halt Rule

Written from the reference's `contradiction-halt.md` (60 lines). Differs from the reference: the invariants and sharp edges are ours (below); the halt matches how our workflow stops (see "What to do instead"); and the rule loads only for work under `apps/api`, where the reference loads it everywhere (the index records this under "Known tensions").

## Principle: the request can be wrong — surface it, don't silently "fix" it

The user (or a task, plan, spec or ticket) may ask for something that contradicts these rules, the established architecture, or that would introduce a bug. **The user may be wrong, and that is expected.** When you detect such a contradiction, **stop and tell the user, and do nothing else about it** until they decide.

This applies whether the contradiction is with:

- a rule in `.claude/rules/*.md`, `CLAUDE.md` or `apps/api/AGENTS.md`, or an ADR in `docs/adr/`,
- the documented architecture or an existing pattern in the codebase: the handler (`index.ts`) -> service (`service.ts`) -> repository (`libs/repositories/*.repository.ts`) layering of ADR-0016, a module that imports no other module, a barrel `index.ts` in every `src/libs/<bucket>/`,
- a latent bug the requested change would create or depend on, or
- a security / access-control invariant: the `auth: { menu, mode }` macro (`src/plugins/auth.ts`) on every protected route, with write routes respecting the caller's scope (`all` / `dept` / `self`); no privilege field (`role`) in a request body; `isUniqueViolation(error, ...)` from `src/db` and never a bare `error.code`; all routes under `/v1`; TypeBox schemas staying in `apps/api` and out of `@universe/contracts` (the browser bundle); migrations only through `db:generate` and `db:migrate`; files never through Postgres; tests only against their own `TEST_DATABASE_URL` and `TEST_REDIS_URL`, never the dev stores.

## What "do nothing" means

- **Do not implement the contradicting change**, not even a best-guess partial version.
- **Do not silently work around it** or quietly pick a different approach without saying so.
- **Do not fix the contradicting bug on your own initiative** as part of an unrelated task: report it and wait.

## What to do instead

1. State the contradiction plainly: what was requested, which rule / pattern / invariant it conflicts with (cite the rule file or `file:line`), and the concrete consequence: bug, data leak, broken contract, inconsistency.
2. If you have a compliant alternative, offer it as a recommendation, but still let the user choose.
3. Proceed once the user confirms. If they confirm the original request knowing the trade-off, that is their call to make, and you implement it in full.

Differs from the reference: our workflow (`docs/workflow.md`) already has two stops for the user, approving the spec or plan and confirming the commit. A contradiction found after the plan was approved is a third reason to stop; it does not wait for the next stop. Inside `/implement-spec`, where a ticket's implementer has no one at the keyboard, the implementer stops that ticket, commits nothing that depends on the contradicting change, and reports the contradiction to the run that started it, which brings it to the user.

## Scope

- This is a **halt-and-report** rule, not permission to refuse work. Once the user acknowledges the contradiction and decides, follow their decision.
- It does **not** apply to trivial style nits you can just conform to: match the surrounding code and move on. It applies to genuine contradictions with rules, architecture, security, or correctness.
- It does not license scope creep in the other direction either: noticing an unrelated defect means _reporting_ it, not fixing it inside the current change.
- Code that predates the rules is not a contradiction to halt on. The legacy lists in `apps/api/eslint/legacy.mjs` pin the known offenders and only shrink; a legacy file may stay as it is, but new code in it follows the rules.

## Invariants and known sharp edges

Confirmed facts about this repository as it stands. Do not build on any of them without raising it first:

- **The `.agents/skills/` bundle is vendored.** `.claude/skills/*` are symlinks into it. Both paths are git-ignored (`.gitignore`) and in `.prettierignore`, so a checkout may not have them and `bunx skills update` diffs stay clean. Do not edit it as part of unrelated work, and flag rather than "modernise" it.
- **The mobile contract is frozen until it is changed on purpose.** Shipped phone builds lag the API by weeks and cannot follow in lockstep. `apps/api/docs/openapi-baseline.json` is compared byte for byte by `bun run openapi:check`; only a change meant to alter the contract refreshes it (`bun run openapi:dump --write`), and `docs/workflow.md` says to name such a change in the PR. A refactor that makes `openapi:check` fail has changed an endpoint: stop.
- **The dev database is a copy of production.** Tests and scripts that write fixtures must run against the test stores (`apps/api/AGENTS.md`, "Running the API tests"). Never point a test, a seed or a migration experiment at `DATABASE_URL` from a worktree.
- **An optional enum injects its first value.** `t.Optional(t.UnionEnum([...]))` fills in the first member when the field is absent; on a privilege field that made every signup an admin. See `security.md`.
- **The legacy lists are real.** `apps/api/eslint/legacy.mjs` pins the cross-module imports and the controllers that import the database client. Do not add an entry to make lint pass; fix the code, or halt if you think the list must grow.
- **The suite does not prove every invariant above.** `bun test` and `scripts/eslint-layers.test.ts` cover the layer lints and what each module's `test/` drives; most of these invariants have no test of their own. Do not cite the suite as evidence for code it does not exercise.
