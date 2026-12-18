# This API runs on Elysia (Bun), not Express or Nest

Elysia is type-first and Bun-native. Its routing, validation (TypeBox),
lifecycle hooks, and the Eden client behave differently from other Node
frameworks, and the API surface moves fast. Before writing or changing a route,
consult the authoritative sources instead of relying on training data:

- The **`elysiajs`** agent skill, committed under `.agents/skills/elysiajs/`
  (linked from `.claude/skills/elysiajs`) — examples, plugins, integrations
  (Drizzle, Eden), and references (lifecycle, validation, testing).
- [`elysiajs.com/llms.txt`](https://elysiajs.com/llms.txt) for the current API.

## Project rules the framework docs will not tell you

See the root `README.md` ("Conventions worth keeping") for the full list and the
reasoning. The two sharpest footguns, repeated here because they cause silent,
security-relevant bugs:

- **Never accept a privilege field (`role`) in a request body.** Beyond the
  obvious, `t.Optional(t.UnionEnum([...]))` injects the _first_ enum value when
  the field is absent — an optional `role` silently made every signup an admin.
- **Detect unique-constraint violations with `isUniqueViolation(error, …)` from
  `src/db`, not `error.code`.** Drizzle wraps the driver error, so the Postgres
  `23505` code sits on `.cause`; a bare `error.code` check turns every duplicate
  into a 500.

Schema changes go through Drizzle: edit the schema, run `bun run db:generate`,
and keep the generated DDL and `drizzle/meta/` as written (a backfill may be
added: `.claude/rules/database.md`).

### Two branches add a migration with the same number

Each ticket generates its migration from the integration branch as it stood
when the ticket began, so tickets built in parallel claim the same `NNNN`. The
one that merges second regenerates its migration on top of the merged schema:

1. Keep the comments and data statements from its `.sql` (rule #9 above): they
   go back in at step 5.
2. Merge the integration branch into the ticket branch. Resolve
   `drizzle/meta/_journal.json` to the integration branch's version, keep
   both changes in the aggregate files of `src/db/schema/`, and delete the ticket's own
   `drizzle/NNNN_*.sql` and `drizzle/meta/NNNN_snapshot.json`.
3. `bun run db:generate`. drizzle-kit diffs the schema (the
   `src/db/schema/index.ts` barrel) against the newest
   snapshot, now the integration branch's, so the new file holds the ticket's
   change alone, under the next number.
4. `bun run openapi:check`; if the merge changed the contract, refresh the
   baseline with `bun run openapi:dump --write`.
5. Paste the comments and backfill into the new `.sql`; the generated DDL stays.

A database that already ran the dropped migration keeps its change, and
`drizzle.__drizzle_migrations` records it by the old journal `when`. The
migrator runs every migration newer than the newest row, so the regenerated one
would apply a second time: undo the change by hand and delete that row before
`bun run db:migrate`.

Also non-negotiable: every route declares `body`, `params`, and `response`
schemas; all routes live under `/v1`; TypeBox schemas stay in `apps/api` and
never leak into `@universe/contracts` (the browser bundle).

## Running the API tests

`bun test` in `apps/api` needs, and CI's `api-test` job provides:

- **Its own Postgres and Redis.** Under `bun test` (`NODE_ENV=test`) the app
  reads `TEST_DATABASE_URL` and `TEST_REDIS_URL`, never `DATABASE_URL` and
  `REDIS_URL`, and refuses to start when a `TEST_` one is missing or names the
  same store as the dev one (`src/libs/test-store.ts`). The dev database is a
  copy of production; the tests write fixtures. The main checkout uses
  `universe_app_test` and Redis index 3, a worktree the database and index
  `worktree:setup` made for it, CI throwaway service containers.
- **The branch's schema and the full seed.** The tests borrow the seed's
  roles, timeline and sample workforce rather than inventing their own, so
  `db:bootstrap` is not enough. To make a test database:

  ```bash
  createdb universe_app_test   # or any database that is not the dev one
  NODE_ENV=test bun run db:migrate
  NODE_ENV=test bun run db:seed
  ```

- **The rest of `src/env.ts`'s required vars**, which nothing connects to:
  the outside sources (savera, Nakula, unggul_att, the fingerprint machines)
  are faked, and the printers point at addresses that never answer. The one
  suite that talks to real hardware skips itself unless `FINGERPRINT_TEST_IP`
  is set.

On a fresh database the suite is green. Red that moves from run to run is the
database, not the code:

- A run that dies part-way leaves its `ZZ…` fixtures behind, and the next run's
  inserts collide with them on a unique key, usually in a `beforeAll` (an
  `(unnamed)` failure). Recreate the test database and migrate and seed it
  again.
- Two runs at once on one test database (two agents in the main checkout)
  delete and count each other's fixtures. Give each a worktree.

## Where code goes

The rules are the files of `.claude/rules/` (index: `README.md`); each binds the
work its scope names, and they load when you first read a file under `apps/api`.
`security.md` and `database.md` are the two carried verbatim from the old
`apps/api/docs/rules.md`.
ADR-0016 records the layering rules for new code, and ADR-0011 the older layout it amends. In short: a handler calls a service, a service calls repositories
(`@repositories`), and a module imports no other module. Code that two modules
need moves to `libs/` (`@domain`, `@logger`, ...). New code in `libs/` imports no module
(`.claude/rules/shared-code.md`); the legacy `libs/` files that still do import a
module's `model.ts` only, never its `service.ts`, because a `service.ts`
barrel pulls in the module's logic, and a load-order cycle through `libs/schemas.ts`
fails as `Cannot access … before initialization` in whichever test loads first
(`check:load-order` catches it).

Most modules predate these rules. Their offenders are pinned in
`apps/api/eslint/legacy.mjs` and listed in ADR-0016; new code in a legacy module
still follows the rules. The same file lists the files that still call `console`:
new code logs through `@logger` (`.claude/rules/clean-code.md`, ADR-0017).

### Checks that keep the layout honest

```bash
cd apps/api
bun run openapi:check      # the HTTP contract equals docs/openapi-baseline.json
bun run check:load-order   # every source file loads alone; catches import cycles
bun run check:test-names   # every test is named after a file it covers
```

CI runs all three. `openapi:check` is the proof that a refactor changed no
endpoint, request or response. Only a PR meant to change the contract refreshes
the baseline (`bun run openapi:dump --write`). `check:load-order` exists because
a cycle between modules fails only when the wrong file happens to load first.
`check:test-names` holds the test naming rule (`.claude/rules/testing.md`, rule 1, and rule 12 of
`apps/api/docs/rules.md`), so review
no longer has to. The three layer lints (`universe-api/no-cross-module-import`,
`universe-api/no-db-in-controller`, `universe-api/no-repository-in-controller`) and the ban on `console` in `src` run with
`bun run lint`; their test is `bun run test:scripts` from the repo root.

To exercise routes from Bruno, Postman or Insomnia, `bun run openapi:export`
writes the whole API's document as OpenAPI 3.0, with a local server and the
session cookie on every guarded route, to the gitignored
`apps/api/openapi/universe-api.openapi.json` (`.claude/rules/openapi.md`).

To see the contract or run the app code, use these scripts, not `src/index.ts`:
starting it runs the scheduler and prober against the configured database.
