---
paths:
  - "apps/api/**"
---

# Rule: Route handlers (`src/modules/<name>/index.ts`)

Elysia has no controller class. The handler is the arrow function passed as the second argument to
`.get / .post / .patch / .delete`, and the third argument is the route's contract — schemas, `auth`,
`detail`, and `response`. Both halves matter; a handler with no contract is an undocumented,
unvalidated, ungated route.

The `Role` examples are excerpts of `src/modules/roles/index.ts`, the reference module.

## Responsibility

A handler does HTTP only: destructure the context, call **one** service method, wrap the result.
No conditionals on domain state, no data transformation, no `db` access.

```ts
.get(
  "/:id",
  async ({ params }) => {
    const result = await RoleService.findOne(params.id);
    return ResponseToolkit.success(result, "Role detail retrieved successfully", 200);
  },
  {
    auth: { menu: "roles", mode: "view" },
    params: t.Object({ id: t.String({ format: "uuid" }) }),
    detail: {
      summary: "Get role",
      description: "... An id that names no role is a 404 `role_not_found`. Requires 'view' access to the roles menu.",
    },
    response: commonResponse(RoleDetailSchema, {
      include: [200, 401, 403, 404, 422, 500],
    }),
  },
)
```

If a handler needs an `if` that depends on the database, that logic belongs in the service.
`universe-api/no-db-in-controller` fails a controller that imports the database client, and
`universe-api/no-repository-in-controller` one that imports a repository (`apps/api/eslint/`); a
type-only import passes both.

## The context is destructured, never passed on

Destructure exactly what the handler uses from the Elysia context — `{ body }`, `{ params }`,
`{ query }`, `{ principal }`, `{ set }`. Never hand the whole context to a service: services take
primitives and DTOs and know nothing about HTTP. See [services.md](./services.md).

`principal` and `permissions` are injected by the `auth` macro (`src/plugins/auth.ts`); a handler
that needs the caller's scope (all, department, self) takes it from `principal` and passes it to the
service as a plain value.

## Success responses

Every return goes through `ResponseToolkit` from `@utils`, except a file (see "A file response"
below). The argument order is **data first**:

```ts
ResponseToolkit.success(data, message, status); // status 200 | 201 | 202, default 200
ResponseToolkit.paginated(rows, meta, message); // meta is { page, limit, totalCount }
```

- Create routes set `set.status = 201` and return `ResponseToolkit.success(null, "X created successfully", 201)`.
  Both are required: the toolkit only writes `status` into the body, and the HTTP status stays 200
  unless the handler sets it.
- Update and delete routes return `null` data with a 200.
- The envelope is `{ status, success, message, data }` — `status` appears in the body as well as being
  the HTTP status. Never hand-build that object. See [errors-and-responses.md](./errors-and-responses.md)
  for the envelope and the page shape.
- List routes that return a repository's `PaginationResponse<T>` pass it straight to
  `ResponseToolkit.success(result, ..., 200)` and declare `commonPaginatedResponse(...)`, because the
  repository already produced the `{ data, meta }` shape.

## A file response

A file (an xlsx export) is the **only** response not wrapped in the envelope: its body is the file.
The handler sets `content-type` and `content-disposition` on `set.headers` and returns
`new Response(bytes)`; the service builds the bytes. Its refusals are still thrown and keep the
error envelope.

The route declares no `response`. A TypeBox schema would validate the file as an object, and the
OpenAPI plugin replaces `detail.responses` with whatever `response` declares. It documents the file
and every refusal it can answer under `detail.responses` with `fileResponse` from `@utils`, whose
`include` lists the refusals as `commonResponse`'s does:

```ts
.get(
  "/export",
  async ({ query, request, set }) => {
    const queryParam = DatatableToolkit.parseFilter(query, request.url);
    const file = await RoleService.export(queryParam);

    set.headers["content-type"] = XLSX_TYPE;
    set.headers["content-disposition"] = 'attachment; filename="roles.xlsx"';
    return new Response(new Uint8Array(file));
  },
  {
    auth: { menu: "roles", mode: "view" },
    query: RoleExportQuerySchema,
    detail: {
      summary: "Export roles",
      description: "... Requires 'view' access to the roles menu.",
      responses: fileResponse(XLSX_TYPE, "An .xlsx with ...", {
        include: [400, 401, 403, 422, 500],
      }),
    },
  },
)
```

**An export route takes the same list query as its list**, so the file holds what the screen's list
selects: the list's `search`, `filter[...]` and sort, without its paging. Its `query` schema is the
list's with `page` and `perPage` left out (`t.Omit(RoleQuerySchema, ["page", "perPage"])` in the
module's `schema.ts`), it is parsed with `DatatableToolkit.parseFilter(query, request.url)` as the
list's is, and the repository applies the list's own where and order with no `LIMIT`. So an
unknown filter key is a 400 and an unknown sort a 422, as on the list
(`src/modules/roles/index.ts`).

## Errors

Handlers **throw**; they never build an error response and never set a 4xx status by hand.

```ts
throw new NotFoundError("role_not_found", "Role tidak ditemukan");
```

The error handler maps every error class from `@errors` to its status and envelope. There is no
try/catch in a handler — an uncaught domain error is the intended path. How a refusal is expressed
is defined once, in [errors-and-responses.md](./errors-and-responses.md), including the one route
subtree that keeps its own answers; this file does not restate it.

## Every route declares its contract

The third argument must carry:

1. **`auth`** — the macro from `src/plugins/auth.ts`, `auth: { menu, mode }`, for anything not
   public or self-scoped. `menu` is a `MenuSlug` from `@universe/contracts`, `mode` is `view` or
   `manage` (`manage` satisfies a `view` requirement). The module chains `.use(requireAuth)` before
   the route. See [rbac.md](./rbac.md).
2. **Input schemas** — `body`, `query`, `params` as applicable, imported from `./schema`. Not declared
   inline, except a trivial param object. See [validation.md](./validation.md).
3. **`response`** — `commonResponse(<DataSchema>, { include: [...] })` or
   `commonPaginatedResponse(<ItemSchema>, { include: [...] })` (see [openapi.md](./openapi.md)). The `include` array lists every status the route can actually return,
   no more and no less. A file route declares `detail.responses: fileResponse(...)` instead
   (see "A file response" above).
4. **`detail`** — `{ summary, description }`. The description names the access requirement in
   words (the menu and mode). See [openapi.md](./openapi.md).

The `auth` macro is also what keeps the generated OpenAPI document accurate (`src/plugins/auth.ts`).

## Module composition

- `export const <Name>Module = new Elysia({ prefix: "/<name>", tags: ["<name>"] })`.
- Every module is mounted in the `api` group of `src/app.ts`, whose prefix is `/v1`
  (`API_VERSION` from `@universe/contracts`). A module never sets `/v1` itself.
- A module with both public and protected routes puts the public ones first, then
  `.use(requireAuth)`, then the rest — Elysia scopes the plugin to everything chained after it.
  `src/modules/auth/index.ts` chains `requireSession` the same way for the routes that must stay
  reachable while a password change is pending.
- Group routes with comment banners (`// === LOGIN ===`). No JSDoc per handler.
- Services are imported statically at the top: `import { RoleService } from "./service"`. Never
  `await import(...)` inside a handler.

CORS, OpenAPI and the error handler sit on the root app in `src/app.ts`; the only per-module plugins are the macros in `src/plugins/auth.ts`.

## Don't

- Don't `set.status = 404` and return a payload. Throw.
- Don't call two services from one handler unless the handler is genuinely orchestrating a
  cross-feature flow — and prefer moving that into a service.
- Don't import `db` or a repository into `index.ts`. Handlers go through the service.
- Don't declare `response` without wrapping in `commonResponse(...)` — `ResponseToolkit` adds the
  envelope, so a bare data schema will fail validation at runtime.
  The one exception is the integration API, whose success schemas are bare by design
  ([errors-and-responses.md](./errors-and-responses.md), "The integration API").
- Don't omit `detail` because the route "is obvious". It is what the API document shows
  (`apps/api/docs/openapi-baseline.json`, kept true by `bun run openapi:check`).
- Don't declare a privilege field (a role, a scope, a mode) in a body schema, except in the body
  of a `manage`-gated privilege-granting route ([rbac.md](./rbac.md), "Privilege-granting routes
  sit behind `manage`"), as a hand-written literal union; never on a public or self-service body.
  See `.claude/rules/security.md`.
