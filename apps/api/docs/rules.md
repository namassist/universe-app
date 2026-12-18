# API rules (mandatory)

The security rules (1-3) and the database rules (8-10) moved, unchanged, to
[`.claude/rules/security.md`](../../../.claude/rules/security.md) and
[`.claude/rules/database.md`](../../../.claude/rules/database.md), which load
for any work under `apps/api`. The numbers below are kept so existing references
still resolve. Reasoning for the shared ones lives in the root `README.md`
("Conventions worth keeping"). Rules 4-6, 11 and 12 have no other home and stay
here; 7 points to its rule file.

## Routes & validation

4. **Every route declares `body`, `params`, and `response` schemas.** Not
   boilerplate: the generated OpenAPI spec is what a mobile client will build
   from; a route missing `response` produces a useless spec downstream.
5. **All routes live under `/v1`** and are mounted in `src/app.ts`. Shipped
   mobile builds lag for weeks; the API stays backward compatible and
   versioned from day one.
6. **TypeBox schemas stay in `apps/api`** (`libs/schemas.ts` for shared
   ones). They are runtime values; putting them in `@universe/contracts`
   pulls Elysia into the browser bundle. Clients get types from Eden/OpenAPI.
7. **Error responses** follow
   [`.claude/rules/errors-and-responses.md`](../../../.claude/rules/errors-and-responses.md):
   thrown error classes, each with a word `code`, in the response envelope, with
   `/v1/mobile/*` as the named exception (it keeps `{ code, message }`).

## Framework

11. **Consult Elysia sources before writing routes** — the `elysiajs` skill in
    `.claude/skills/elysiajs/` or `elysiajs.com/llms.txt`. The API surface
    moves fast; training data is stale.

## Tests

12. Tests sit in the `test/` folder beside the code they cover, named after
    its file (`<stem>.test.ts` or `<stem>.<aspect>.test.ts` covers `<stem>.ts`
    one level up; `bun run check:test-names` enforces it, see
    [`.claude/rules/testing.md`](../../../.claude/rules/testing.md)), and run against a Postgres and Redis of
    their own, `TEST_DATABASE_URL` and `TEST_REDIS_URL`, never the dev ones:
    `bun test [path]` refuses to start otherwise. They drive the real route
    modules (no mocked db). Clean up what you create. How to make the test
    stores: `apps/api/AGENTS.md`, "Running the API tests".
