---
paths:
  - "apps/api/**"
---

# Rule: OpenAPI documentation

The API document is generated from Elysia route metadata at runtime by `openapi()` from
`@elysiajs/openapi`, mounted on the root app in `src/app.ts`. The composed app serves it as JSON at
`/openapi/json` (`apps/api/scripts/openapi-dump.ts` reads it there). Two copies of it are committed,
and a check holds each to the code:

| File                                        | What it is                                      | How it is kept true                                                                  |
| ------------------------------------------- | ----------------------------------------------- | ------------------------------------------------------------------------------------ |
| `apps/api/docs/openapi-baseline.json`       | The whole API, every route                      | `bun run openapi:check` (CI); `bun run openapi:dump --write` to refresh              |
| `docs/openapi/integration-api.openapi.json` | The integration API only, handed to other teams | `modules/integration/test/openapi.test.ts`; `bun run openapi:integration` to refresh |

The first is the contract proof for a refactor (ADR-0011): it must not change unless the change is meant. You never edit either by hand; you regenerate it.

A third copy is for people, not for a check: `bun run openapi:export` writes the whole API's document to `apps/api/openapi/universe-api.openapi.json` for Bruno, Postman or Insomnia (`src/openapi-export.ts`). It is the app's document passed through `as30` (`src/libs/openapi-30.ts`), with a localhost server and a security scheme on every guarded operation. It is gitignored and never committed, and it changes neither the baseline nor `openapi:check`.

`openapi()` is mounted unconditionally in `src/app.ts`. Adding a switch for it (an environment flag, a provider setting) is a change to the app and its environment and the owner's call, not a drive-by in a route change (see [contradiction-halt.md](./contradiction-halt.md)).

You don't write OpenAPI JSON by hand. Every documentation field comes from how routes are declared.

## The check, and when to run it

```bash
cd apps/api
bun run openapi:check          # compare the app's document with the baseline; exits 1 on any difference
bun run openapi:dump --write   # rewrite the baseline (only in a PR meant to change the contract)
bun run openapi:dump           # print the document
bun run openapi:integration    # rewrite the integration document after changing an integration route
bun run openapi:export         # write the gitignored document for an API tool (not a check)
```

The dump opens no port, starts no scheduler and reads no table: the document is built from the route
definitions, with placeholder environment values for the clients that need one
(`scripts/placeholder-env.ts`). The output is key-sorted, so route order does not matter.

- A **refactor** (moving code between layers, renaming a helper) must leave `openapi:check` clean. A
  diff there means an endpoint, a request or a response changed.
- A **feature or a contract fix** changes the baseline on purpose: run `openapi:dump --write`, review
  the diff (it should be exactly the routes you touched) and say so in the PR.
- Run it before you push; CI runs it.

## Mandatory per-module metadata

When defining `new Elysia({ prefix, tags })`, set `tags` so all child routes inherit one tag:

```ts
new Elysia({ prefix: "/roles", tags: ["roles"] });
```

Tags are set on the constructor, flat and lowercase, not in `detail.tags`. The convention and the description list in `src/app.ts` are in [routes.md](./routes.md).

## Mandatory per-route metadata

Every `.get / .post / .patch / .delete` MUST declare:

1. **Validation schemas**: `body`, `query`, `params` as applicable. Schemas come from `./schema.ts`
   (TypeBox) and feed both runtime validation and the spec. See [validation.md](./validation.md).
2. **`response`**: call `commonResponse(<DataSchema>, { include: [...] })` or
   `commonPaginatedResponse(...)` from `@utils`. A route that answers a file declares
   `detail.responses: fileResponse(...)` instead, with the same `include` rules for its refusals
   ([handlers.md](./handlers.md), "A file response"). The `include` array enumerates every status code this route can
   legitimately return:
   - `200` for successful GET/PATCH, `201` for POST that creates
   - `400` if the service or repository can throw `BadRequestError` (a list query's filters), and on
     every `POST`, `PATCH` and `DELETE`, with or without a `body` schema: a body Elysia cannot read
     is a 400 `invalid_body` (see [handlers-crud.md](./handlers-crud.md), "Delete"; the mobile routes
     are the exception in [errors-and-responses.md](./errors-and-responses.md))
   - `401` and `403` if the route declares `auth` (see [rbac.md](./rbac.md))
   - `404` if any path param resolves to a row that may not exist
   - `422` if business-rule validation can fail (a business conflict is a 422, see
     [errors-and-responses.md](./errors-and-responses.md))
   - `500` for list/detail endpoints where unexpected errors matter to consumers
3. **`detail`**: `{ summary, description }`. Summary is a verb and its object, about 30 characters at most (`List roles`,
   `Create role`, `Get role`, `Update role`, `Delete role`, `Export roles`): API tools name each request after
   it. Everything else goes in the description: the order, the filters, the access requirement (the menu and
   mode) and the side effects.

Example (the route is `GET /v1/roles/`, `src/modules/roles/index.ts`):

```ts
.get(
  "/",
  async ({ query, request }) => { /* ... */ },
  {
    auth: { menu: "roles", mode: "view" },
    query: RoleQuerySchema,
    detail: {
      summary: "List roles",
      description: "A page of the role list, ... Requires 'view' access to the roles menu.",
    },
    response: commonPaginatedResponse(RoleListSchema, {
      include: [200, 400, 401, 403, 422, 500],
    }),
  },
)
```

**What the app adds around every route.** Two answers come from the app and are not declared by any
route: 422 `validation_failed` when the path, query or body does not match the schema (with the
fields at fault), and 500 `internal_error` for anything unhandled (`errorHandler` in `src/plugins/error-handler.ts`).
The `include` arrays above list 422 and 500; which form applies to a route follows [handlers.md](./handlers.md).

## TypeBox schemas

- Every field in a request or response schema gets a `description` and at least one `examples`
  value; these become the property docs. The fields of the integration document get their examples and their closed-value lists from `src/libs/openapi-examples.ts`, looked up by `parent.name` and then `name`, and `src/test/openapi-examples.test.ts` fails when a field has none. A new integration field needs an entry there.
- Use a semantic `format` where one applies: `t.String({ format: "email" })`,
  `t.String({ format: "uuid" })`, `t.String({ format: "date-time" })`. Do not retrofit one on a shipped route, since it changes
  the baseline (a contract change, said in the PR).
- Reuse the domain enums from `@universe/contracts` with `t.UnionEnum(...)`, as `ScopeSchema` does
  (`t.UnionEnum(SCOPES)`), not a fresh `t.Union([t.Literal("all"), ...])`. `t.UnionEnum` keeps the
  literal union intact and puts the real members in the spec. The one exception, a field a caller
  may omit and any privilege field, is in [validation.md](./validation.md) ("The one case where a
  literal union is right").
- Password length and default-password refusals are service rules
  (`password_too_short`, `password_is_default`), not a schema pattern.
- TypeBox schemas stay in `apps/api` and are never put in `@universe/contracts`: they are runtime
  values, and moving them there pulls Elysia into the browser bundle (`apps/api/docs/rules.md`,
  rule 6).

## Auth and security

The document declares no global security requirement, so a public route (login, health) needs no `security: []`. The only security scheme it declares is `integrationToken`, an HTTP bearer scheme for a `uvk_...`
token, and it is set per route on the integration routes (`security: [{ integrationToken: [] }]`,
`src/modules/integration/index.ts`). Sessions are a cookie or an opaque bearer id and are not
modelled in the document.

The export (`bun run openapi:export`) adds what a tool needs to send: the `sessionCookie` scheme (the `universe_session` cookie) on every operation that declares `auth`, `session` or `self`, and `opsCookie` (`universe_ops`) on the Operations Center's `ops` routes. Each of those macros records its scheme and cookie on the route through `introspect: marksGuard(scheme, cookie)` (`src/plugins/auth.ts`); a new cookie guard macro does the same, or the export shows its routes as open. `src/test/openapi-export.test.ts` lists the open operations, so a new public route is added there on purpose.

So the committed document tells a reader a route is gated only through the statuses it lists (`401` and `403`
come with the `auth` option) and through the description you write. That is why `detail.description`
names the access requirement in words, and why [rbac.md](./rbac.md) puts `401` and `403` in `include`.

## Don't

- Don't hand-edit `docs/openapi-baseline.json` or the integration document. Regenerate them.
- Don't refresh the baseline in a refactor. If `openapi:check` fails after one, the refactor changed
  the contract: fix the code.
- Don't add `tags` per route when the module's constructor `tags` already apply.
- Don't omit `include` codes that the route can actually return, and don't list a status nothing can
  produce: the spec lies either way.
- Don't return `ResponseToolkit.success(data)` while declaring `response: SomeRawSchema`: the toolkit
  wraps in `{ status, success, message, data }`, so wrap the schema with `commonResponse(...)`.
- Don't declare a privilege field in a body schema; the document would advertise it. See
  `.claude/rules/security.md`.
