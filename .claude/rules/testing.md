---
paths:
  - "apps/api/**"
---

# Rule: Tests (`test/` beside the code)

Bun's built-in runner (`bun:test`), run with `bun test` in `apps/api`. There is no `bunfig.toml`, no preload file and no coverage gate: `docs/workflow.md` says there is no enforced coverage percentage and no E2E suite, and that a test framework is not added without asking.

Written from the reference's `testing.md` (53 lines). Differs from the reference, with the reason each time:

- **Layout.** The reference keeps one global `tests/` tree (`unit/`, `integration/`, `helpers/`). Ours keep tests in a `test/` folder beside the code they cover (ADR-0011), and `check:test-names` enforces the naming.
- **Stores.** The reference guards a database name ending in `_test` and a `TEST_REDIS_DB` index. Ours read `TEST_DATABASE_URL` and `TEST_REDIS_URL` through `src/libs/test-store.ts`, which refuses to start when one is missing or names the same store as the dev one.
- **No coverage gate, no setup preload, no `@bull` mock, no rate-limiter note.** We have none of those things (no queue, no mail, no coverage tooling, no preload).
- **Fixtures.** The reference logs in as seeded users. Ours borrow the full seed (roles, timeline, sample workforce) and create their own `ZZ`-tagged rows with a session from `createSession`.

## Layout

```
apps/api/src/
├── modules/<feature>/
│   ├── service.ts
│   └── test/
│       ├── service.test.ts          # <stem>.test.ts covers <stem>.ts
│       └── index.reprint.test.ts    # <stem>.<aspect>.test.ts also covers index.ts
├── libs/test/                       # tests of the flat files of libs/ (nik.ts, storage.ts, ...)
├── db/test/                         # tests of src/db (the seed)
└── test/                            # cross-feature tests that cover no one file (OpenAPI)
```

## Rules

1. **A test sits in a `test/` folder beside the code it covers, named after its file**: `<stem>.test.ts` or `<stem>.<aspect>.test.ts` covers `<stem>.ts` one level up. `bun run check:test-names` fails a test that points at no such file (`apps/api/scripts/check-test-names.ts`); CI runs it. A cross-feature test lives in `src/test/` and is the one exception. Do not add a global `tests/` tree.
2. **Pure code is tested without a store.** A pure function (`libs/nik.ts`, a module's `model.ts` or `rules.ts`) is imported and called directly, and touches no database or Redis.
3. **Routes are tested through HTTP.** Mount the real route module in a fresh Elysia (`const app = new Elysia().use(ticketRoutes)`) and call `app.handle(new Request("http://localhost/...", { headers: { cookie } }))`, not the service directly, so the auth macro, validation and the response are exercised. Assert the status and the fields that matter. Never start a listening server. Do not mock the database or Redis: the tests drive the real modules against the test stores.
4. **The tests have their own stores.** Under `bun test` (`NODE_ENV=test`) the app reads `TEST_DATABASE_URL` and `TEST_REDIS_URL`, never `DATABASE_URL` and `REDIS_URL`, and `src/libs/test-store.ts` refuses to start when a `TEST_` one is missing or names the dev store. The dev database is a copy of production. How to make the stores, and what a red run that moves from run to run means: `apps/api/AGENTS.md`, "Running the API tests".
5. **The branch's schema and the full seed are the starting point.** Run `NODE_ENV=test bun run db:migrate` and `NODE_ENV=test bun run db:seed` before the suite; `db:bootstrap` is not enough, because tests borrow the seed's roles, timeline and sample workforce.
6. **A test creates what it needs and cleans up what it creates.** Tag fixtures so a part-way run is recognisable (`ZZ Uji ...`), record the ids you insert, and remove them in `afterAll`. Pick dates and codes no real record shares, as the ticket tests do with dates in 1998. A user for a request is made with a role and a session (`createSession` from `modules/auth/service`) and its cookie (`SESSION_COOKIE`) goes in the request headers.
7. **Dates are explicit.** The ticket tests pass the date a route should read (`on`, `between`) and never a relative one, so no assertion depends on the clock.
8. **One test database, one run.** Two runs at once on one test database delete and count each other's fixtures. Give each agent a worktree: `bun run worktree:setup` makes the database and Redis index for it.
9. A new route or a changed service rule comes with its test in the same change, written first (`docs/workflow.md`, phase 4: a failing `bun test` next to the code, then green, then refactor).

## Commands

| Task                         | Command                                     |
| ---------------------------- | ------------------------------------------- |
| All API tests                | `(cd apps/api && bun test)`                 |
| One file                     | `(cd apps/api && bun test <path>)`          |
| Test naming rule             | `(cd apps/api && bun run check:test-names)` |
| Repo scripts and layer lints | `bun run test:scripts` (repo root)          |

## Don't

- Don't run tests against a development database; `bun test` refuses to start without `TEST_DATABASE_URL` and `TEST_REDIS_URL`.
- Don't add a test runner or assertion library; `bun:test` covers it.
- Don't mock the database, Redis or the module under test.
- Don't leave fixtures behind; the next run collides with them on a unique key.
- Don't cite the suite as proof for code it does not exercise.
