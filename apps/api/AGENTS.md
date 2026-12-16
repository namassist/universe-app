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
added: `docs/rules.md` #9).

### Two branches add a migration with the same number

Each ticket generates its migration from the integration branch as it stood
when the ticket began, so tickets built in parallel claim the same `NNNN`. The
one that merges second regenerates its migration on top of the merged schema:

1. Keep the comments and data statements from its `.sql` (rule #9 above): they
   go back in at step 5.
2. Merge the integration branch into the ticket branch. Resolve
   `drizzle/meta/_journal.json` to the integration branch's version, keep
   `src/db/schema.ts` with both changes, and delete the ticket's own
   `drizzle/NNNN_*.sql` and `drizzle/meta/NNNN_snapshot.json`.
3. `bun run db:generate`. drizzle-kit diffs `schema.ts` against the newest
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

Layout and migration rules are in ADR-0011 (`docs/adr/`). In short:

- A feature lives in `src/modules/<feature>/`: controllers (Elysia instances,
  usually `index.ts`; a module with several routes may have more), logic files
  named by role (`rules.ts`, `breakdown.ts`), `service.ts`, an optional pure
  `model.ts`, and `test/`. A test is named after the file it covers
  (`test/service.test.ts`; `test/index.test.ts` for the HTTP controller).
  A file tested from several sides gets one test per side, named
  `<file>.<aspect>.test.ts` (`test/employees.scope.test.ts`): the part before
  the first dot is always a file beside `test/`. `db/` keeps its tests in
  `db/test/` the same way; `src/test/` holds the cross-feature tests, which
  cover no one file (ADR-0011).
- `service.ts` is the one file other modules import: it holds, or re-exports,
  what they need (see `modules/points`, the pilot). `app.ts` mounts the
  controllers.
- Shared infrastructure goes in `src/libs/`, shared Elysia plugins in
  `src/plugins/`. `db/` and `env.ts` stay where they are for now.
- Import another module only through its `service.ts` or `model.ts`, never its
  controller. Domain code never imports a controller of its own module.
- `libs/` may need a constant or schema from a module. Import its `model.ts`
  (pure, no imports of its own), never its `service.ts`: the service barrels
  pull in the module's logic, and a load-order cycle through `libs/schemas.ts`
  surfaces as `Cannot access … before initialization` in whichever test file
  happens to load first. `plugins/` may import a module's `service.ts` or
  `model.ts`, never its controller or internals.
- These import rules are enforced by `no-restricted-imports` in the root
  `eslint.config.mjs`. When a module gets another controller, add it to
  `MODULE_CONTROLLERS` there.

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
`check:test-names` holds the naming rule above, so review no longer has to.

To see the contract or run the app code, use these scripts, not `src/index.ts`:
starting it runs the scheduler and prober against the configured database.
