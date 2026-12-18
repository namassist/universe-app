# universe-app

Any non-trivial change starts from `docs/workflow.md` (skills, phases, the two
stops for the user).

UNIVERSE is fleet automation for a mining company: a qualified, fit operator on
every unit the moment a shift starts. Read `README.md` for the domain model and
"Conventions worth keeping"; per-app rules live in `apps/api/AGENTS.md` (Elysia
on Bun) and `apps/web/AGENTS.md` (Next.js, vendored compound components). The
rules for the API are the files of `.claude/rules/` (index: its `README.md`);
each binds the work its scope names. The API's path aliases (`@repositories`,
`@domain`, `@logger`, ...) are listed in `imports-and-naming.md`. `security.md`
and `database.md` are the two carried verbatim from the old
`apps/api/docs/rules.md`.

Before touching allocation, the walls (`/display/*`) or tickets, read
`GLOSSARY.md` and the ADRs in `docs/adr/`: the terms and the decisions that must
not break.

This is a Bun monorepo: use `bun run`, `bun test` and `bunx`, not `npm`, `npx`,
`jest` or `vitest`. In a fresh git worktree, run `bun run worktree:setup`
first: git does not carry the env files or `node_modules`. When a worktree's
work is merged, `bun run worktree:teardown <path>` stops what still runs in it
and removes it.

Before review and before every commit, from the repo root:

```bash
bun run format:check && bun run lint && bun run typecheck
(cd apps/api && bun test) && (cd apps/web && bun test)
bun run test:scripts     # repo scripts, commit-msg check, worktree-db
(cd apps/api && bun run openapi:check && bun run check:load-order \
  && bun run check:test-names)
bun run build:check      # clean build in its own folder, safe beside next dev
```

Two stops for the user, whatever the skill: approve the spec or plan before any
implementation starts, and confirm the commit before anything is committed
(`/implement-spec` has one exception, in `docs/workflow.md`).

When the codebase-memory-mcp server is connected, explore through its graph
before grepping (`get_architecture`, `search_graph`, `trace_path`,
`detect_changes`); if `index_status` says the repo is stale, run
`index_repository` first.

## Agent skills

### Issue tracker

Issues live in GitHub Issues (`namassist/universe-app`, via the `gh` CLI). See `docs/agents/issue-tracker.md`.

### Triage labels

Default five-role vocabulary (`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`). See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: one `GLOSSARY.md` + `docs/adr/` at the repo root. See `docs/agents/domain.md`.
