# universe-app

UNIVERSE is fleet automation for a mining company: a qualified, fit operator on
every unit the moment a shift starts. Read `README.md` for the domain model and
"Conventions worth keeping"; per-app rules live in `apps/api/AGENTS.md` (Elysia
on Bun) and `apps/web/AGENTS.md` (Next.js, vendored compound components).

Before touching allocation, the walls (`/display/*`) or tickets, read
`GLOSSARY.md` and the ADRs in `docs/adr/`: the terms and the decisions that must
not break. For how a change is made here (skills, phases, review, docs), see
`docs/workflow.md`.

This is a Bun monorepo: use `bun run`, `bun test` and `bunx`, not `npm`, `npx`,
`jest` or `vitest`.

Before review and before every commit, from the repo root:

```bash
bun run format:check && bun run lint && bun run typecheck
(cd apps/api && bun test) && (cd apps/web && bun test)
bun run build            # web changes: rm -rf apps/web/.next first
```

Two stops for the user, whatever the skill: approve the spec or plan before any
implementation starts, and confirm the commit before anything is committed.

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
