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
and never hand-edit `apps/api/drizzle/`.

Also non-negotiable: every route declares `body`, `params`, and `response`
schemas; all routes live under `/v1`; TypeBox schemas stay in `apps/api` and
never leak into `@universe/contracts` (the browser bundle).

## Where code goes

Layout and migration rules are in ADR-0011 (`docs/adr/`). In short:

- A feature lives in `src/modules/<feature>/`: `index.ts` (Elysia controller),
  `model.ts` (TypeBox schemas), `service.ts` (plain functions), and `test/`.
- A module with several logic files names them by role (`rules.ts`,
  `breakdown.ts`); `service.ts` is the one other modules import, so it holds
  what they need (see `modules/points`, the pilot). A test is named after the
  file it covers (`test/service.test.ts`; `test/index.test.ts` for the HTTP
  controller).
- Shared infrastructure goes in `src/libs/`, shared Elysia plugins in
  `src/plugins/`. `db/` and `env.ts` stay where they are for now.
- Import another module only through its `service.ts` or `model.ts`, never its
  `index.ts`. Domain code never imports from a route.
- `libs/` and `plugins/` may need a constant or schema from a module. Import
  its `model.ts` (pure, no imports of its own), never its `service.ts`: the
  service barrels pull in the module's logic, and a load-order cycle through
  `libs/schemas.ts` surfaces as `Cannot access … before initialization` in
  whichever test file happens to load first.
- Both import rules are enforced by `no-restricted-imports` in the root
  `eslint.config.mjs`. A migrated domain file that still needs something from
  `routes/` goes in `LEGACY_DOMAIN_ROUTE_IMPORTS` there, with the ticket that
  removes it; the list must be empty before `routes/` is deleted.
- The flat `src/routes/` and root files are being migrated one module per PR
  (move and fix imports only; the OpenAPI diff must be empty). Put new code in
  `modules/`, not in the old locations.

### Proving the contract did not change

Every migration PR must show an empty OpenAPI diff:

```bash
cd apps/api
bun run openapi:dump > /tmp/after.json   # needs apps/api/.env; opens no port
diff docs/openapi-baseline.json /tmp/after.json && echo "contract unchanged"
```

`docs/openapi-baseline.json` is the document of the app before the migration
began. Only a PR that is meant to change the contract refreshes it
(`bun run openapi:dump --write`); a migration PR never does.
