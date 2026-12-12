# Workflow — how a change is made in this repo

The agent workflow is [mattpocock/skills](https://github.com/mattpocock/skills),
installed per machine as a Claude Code plugin (see `README.md`). Where a skill
and `CLAUDE.md` or a per-app `AGENTS.md` disagree, the repo files win.

## Which skill for which work

| Work                                      | Skill                                                           |
| ----------------------------------------- | --------------------------------------------------------------- |
| Anything non-trivial: align on the change | `/grill-with-docs <what>`                                       |
| Turn the agreed change into a spec        | `/to-spec`, then `/to-tickets`                                  |
| Build a spec and its ticket graph         | `/implement-spec` (integration branch, one worktree per ticket) |
| Build one ticket or a small change        | `/implement` (runs `/tdd`, ends in `/code-review`)              |
| A hard bug or performance regression      | `/diagnosing-bugs`                                              |
| End of a session                          | `/retro`                                                        |

Two stops for the user, whatever the skill: approve the spec or plan before any
implementation starts, and confirm the commit before anything is committed.

One exception: once the user runs `/implement-spec` on an approved spec, that
run commits to its ticket and integration branches, pushes the integration
branch and opens it as a draft PR without asking again. The PR is where the user
reviews; merging into `development` stays the user's call.

## How each phase is done here

These override the skills' generic defaults.

1. **Research this repo first.** Read `GLOSSARY.md`, the ADRs in `docs/adr/`, the
   relevant `docs/prd.md` section, and the relevant
   `apps/*/docs/` (architecture, design, rules, schema). Explore the code
   through codebase-memory. Search GitHub, docs or package registries only when
   the plan needs a new dependency.
2. **The requirement record is part of the plan.** Agreed changes to behavior
   are written into `docs/prd.md` as part of the change, not afterwards. New or
   changed domain terms go into `GLOSSARY.md`, and hard-to-reverse decisions
   into `docs/adr/`.
3. **Build in dependency order:** `packages/contracts` (shared types and enums),
   then `apps/api` (schema, migration, routes), then `apps/web` (queries,
   menus, UI).
4. **Test first on the API:** a failing `bun test` next to the code, then green,
   then refactor. In `apps/web`, pure logic gets a `bun test` file beside it;
   there are no component tests, so verify UI through typecheck, lint and
   build, then in a real browser: `bun run verify:session <file>` (in
   `apps/api`) signs in the account set in `apps/api/.env` and writes a
   Playwright `storageState` for headless Brave, with `playwright-core`
   installed outside the repo; prefix `VERIFY_THEME=light` or `dark` to
   check a theme. Do not add a test framework without asking.
   There is no E2E suite and no enforced coverage percentage.
5. **Review.** `/code-review` on the diff. Anything touching auth, RBAC,
   sessions, uploads or request validation also gets a dedicated security
   review. Schema and query changes get a look at indexes, migration safety and
   N+1 queries. `apps/web` changes: hook correctness, server/client component
   boundaries, accessibility.
   A changed `docs/prd.md` statement is searched for in `docs/adr/`: an ADR
   that now contradicts it gets a dated amendment note in the same change.
6. **Docs.** Update `docs/prd.md`, the touched `apps/*/docs/`, and
   `GLOSSARY.md` or `docs/adr/` when a term or decision changes,
   in the same change.
7. **Commit** small, conventional messages scoped by area, as in the history:
   `feat(reports): …`, `fix(api): …`, `docs(web): …`.
   No `Co-Authored-By` or `Claude-Session` trailer, whatever the agent harness
   suggests: `.husky/commit-msg` refuses the commit.
8. **Open the PR as the review surface.** Work merges into `development`
   through a PR. The branch is pushed and the PR opened as a draft as soon as
   it carries a commit, so CI runs on it; once `/code-review` is answered it is
   marked ready, and the user reviews it there before merging. The body lists
   every ticket it finishes as `Closes #N`.
9. **Close the tickets after the merge.** Tickets stay open while their work
   sits on a branch. GitHub honours `Closes #N` only on the default branch
   (`main`), so after the PR merges into `development` each ticket is closed by
   hand with a comment naming the PR, which also clears the "blocked" marker on
   its dependents. The parent spec is closed last, after its last PR merges.

## Parallel tickets in `/implement-spec`

- **Reset onto the remote integration branch.** The local ref of a branch that
  is checked out in one worktree cannot be updated from another, so it lags.
  An implementer starts from `origin/<integration branch>` (after
  `git fetch`), not the local name.
- **Docs go under a heading of the ticket's own.** Tickets of one spec write
  their `docs/prd.md` and `apps/web/docs/architecture.md` additions under a
  new heading that names the ticket (`## #142 Account list`), so parallel
  merges add sections side by side instead of editing the same lines.
- **Migrations:** two tickets that each add one clash on the number; the fix
  is in `apps/api/AGENTS.md`.

## Worktrees and the database

`bun run worktree:setup` gives a worktree its own test database
(`universe_app_wt_<folder>_<hash>`) and its own Redis index (4-15), points the
worktree's `apps/api/.env` at them, migrates the database to the branch's schema
and seeds it. Run it again after merging a branch with new migrations: it
migrates what is new. `bun run worktree:teardown` drops the database and empties
the index. The main checkout keeps `universe_app_test`.

**The dev database stays shared.** It is a copy of production, too large to
clone per worktree, and a dev server of the main checkout is always connected to
it. Tests are what ran in parallel and wrote fixtures and migrations, so tests
get their own. In a worktree, never run `db:migrate` or `db:seed` without
`NODE_ENV=test`: that is what points them at the worktree's own database. To see
a migration in the browser, run the worktree's API with `NODE_ENV=test` too.
