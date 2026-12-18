---
paths:
  - "apps/api/**"
---

# Rule: Route handlers (`src/modules/<name>/index.ts`)

Elysia has no controller class. The handler is the arrow function passed as the second argument to
`.get / .post / .patch / .delete`, and the third argument is the route's contract — schemas, `auth`,
`detail`, and `response`. Both halves matter; a handler with no contract is an undocumented,
unvalidated, ungated route.

**Not yet (lands in the refactor, #247).** `ResponseToolkit`, `commonResponse`,
`commonPaginatedResponse` and the error classes below do not exist in the code today. Today's
handlers return their data unwrapped, declare `response: { 200: Schema, 401: ErrorSchema, … }` by
hand, and many hold queries and business rules (`src/modules/auth/roles.ts`). That is **legacy**;
new code follows this file. The pinned handlers are listed in `apps/api/eslint/legacy.mjs` and
ADR-0016.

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
    detail: {
      summary: "Get role detail",
      description: "Retrieve detailed information about a specific role. Requires 'view' access to the roles menu.",
    },
    response: commonResponse(RoleSchema, {
      include: [200, 400, 401, 403, 404, 500],
    }),
  },
)
```

If a handler needs an `if` that depends on the database, that logic belongs in the service.
`universe-api/no-db-in-controller` fails a controller that imports the database client
(`apps/api/eslint/`).

## The context is destructured, never passed on

Destructure exactly what the handler uses from the Elysia context — `{ body }`, `{ params }`,
`{ query }`, `{ principal }`, `{ set }`. Never hand the whole context to a service: services take
primitives and DTOs and know nothing about HTTP. See [services.md](./services.md).

`principal` and `permissions` are injected by the `auth` macro (`src/plugins/auth.ts`); a handler
that needs the caller's scope (all, department, self) takes it from `principal` and passes it to the
service as a plain value.

## Success responses

Every return goes through `ResponseToolkit` from `@utils` (not yet). The argument order is **data
first**:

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

**Differs from the reference: create returns the row today.** Our create routes answer
`status(201, <row>)` (for example `POST /v1/roles`); the target is the reference's `null` data with
a 201. The refactor changes it with the envelope.

## Errors

Handlers **throw**; they never build an error response and never set a 4xx status by hand.

```ts
throw new NotFoundError("role_not_found", "Role not found");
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
   `commonPaginatedResponse(<ItemSchema>, { include: [...] })` (not yet; today a hand-written
   `{ status: Schema }` map). The `include` array lists every status the route can actually return,
   no more and no less.
4. **`detail`** — `{ summary, description }`. The description names the access requirement in
   words (the menu and mode). See [openapi.md](./openapi.md).

**Differs from the reference: `auth` replaces `beforeHandle` and `PermissionGuard`.** The reference
gates a route with `beforeHandle: ({ user }) => PermissionGuard.canActivate(user, ["role detail"])`.
Ours is the `auth` macro with a menu and a mode, because our permission model is menu-based. The macro
is also what keeps the generated OpenAPI document accurate (`src/plugins/auth.ts`).

## Module composition

- `export const <name>Routes = new Elysia({ prefix: "/<name>", tags: ["<name>"] })`, as in
  `rolesRoutes` (`src/modules/auth/roles.ts`).
- Every module is mounted in the `api` group of `src/app.ts`, whose prefix is `/v1`
  (`API_VERSION` from `@universe/contracts`). A module never sets `/v1` itself.
- A module with both public and protected routes puts the public ones first, then
  `.use(requireAuth)`, then the rest — Elysia scopes the plugin to everything chained after it.
  `src/modules/auth/index.ts` chains `requireSession` the same way for the routes that must stay
  reachable while a password change is pending.
- Group routes with comment banners (`// === LOGIN ===`). No JSDoc per handler.
- Services are imported statically at the top: `import { RoleService } from "./service"`. Never
  `await import(...)` inside a handler.

**Differs from the reference: no `baseApp`.** The reference composes a global plugin stack in
`src/base.ts` and chains it per module. We have none: CORS, OpenAPI and the error handler sit on the
root app in `src/app.ts`, and the only per-module plugins are the macros in `src/plugins/auth.ts`.
There is no `DiPlugin`, locale or logger plugin to chain either.

**Differs from the reference: `<name>Routes`, not `<Name>Module`.** That is what every module in
`src/app.ts` is called today.

## Don't

- Don't `set.status = 404` and return a payload. Throw.
- Don't call two services from one handler unless the handler is genuinely orchestrating a
  cross-feature flow — and prefer moving that into a service.
- Don't import `db` or a repository into `index.ts`. Handlers go through the service.
- Don't declare `response` without wrapping in `commonResponse(...)` — `ResponseToolkit` adds the
  envelope, so a bare data schema will fail validation at runtime. (Today's routes return unwrapped
  data, so their bare schemas are legacy, not a model.)
- Don't omit `detail` because the route "is obvious". It is what the API document shows
  (`apps/api/docs/openapi-baseline.json`, kept true by `bun run openapi:check`).
- Don't declare a privilege field in a body schema. See `.claude/rules/security.md`.
