# Workflow — how a change is made in this repo

The agent workflow is [mattpocock/skills](https://github.com/mattpocock/skills),
installed per machine as a Claude Code plugin (see `README.md`). Where a skill
and `CLAUDE.md` or a per-app `AGENTS.md` disagree, the repo files win.

## Which skill for which work

| Work                                      | Skill                                              |
| ----------------------------------------- | -------------------------------------------------- |
| Anything non-trivial: align on the change | `/grill-with-docs <what>`                          |
| Turn the agreed change into a spec        | `/to-spec`, then `/to-tickets`                     |
| Build a spec or ticket set                | `/implement` (runs `/tdd`, ends in `/code-review`) |
| A hard bug or performance regression      | `/diagnosing-bugs`                                 |
| End of a session                          | `/retro`                                           |

Two stops for the user, whatever the skill: approve the spec or plan before any
implementation starts, and confirm the commit before anything is committed.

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
   build. Do not add a test framework without asking. There is no E2E suite and
   no enforced coverage percentage.
5. **Review.** `/code-review` on the diff. Anything touching auth, RBAC,
   sessions, uploads or request validation also gets a dedicated security
   review. Schema and query changes get a look at indexes, migration safety and
   N+1 queries. `apps/web` changes: hook correctness, server/client component
   boundaries, accessibility.
6. **Docs.** Update `docs/prd.md`, the touched `apps/*/docs/`, and
   `GLOSSARY.md` or `docs/adr/` when a term or decision changes,
   in the same change.
7. **Commit** small, conventional messages scoped by area, as in the history:
   `feat(reports): …`, `fix(api): …`, `docs(web): …`.
8. **Close the tickets.** Tickets stay open while their work sits on a branch.
   The PR body lists `Closes #N` for every ticket it finishes, so GitHub closes
   them on merge and clears the "blocked" marker on their dependents. The parent
   spec is closed by hand after the last PR merges.
