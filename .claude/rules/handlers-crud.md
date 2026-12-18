---
paths:
  - "apps/api/**"
---

# Rule: The canonical CRUD module

A full CRUD resource is five routes in one `index.ts`, in this order, each with `auth`, schemas, a
`response`, and a `detail`.

**There is no reference module yet.** The reference points at `src/modules/settings/role/index.ts` and
says to copy its shape; we have no module built this way (today's `src/modules/auth/roles.ts` holds
its queries and rules inline and answers unwrapped data and 409, so it is legacy and not a model).
The first module built to these rules becomes the reference, and this paragraph is then replaced
with its path. Until then the examples below use the name `Role` and the helpers of the target
(`ResponseToolkit`, `commonResponse`, `commonPaginatedResponse`, `DatatableToolkit`,
`datatableQueryParams`): **not yet (lands in the refactor, #247)**.

| Route  | Verb + path     | Service method        | Access (`auth`)                      | Success |
| ------ | --------------- | --------------------- | ------------------------------------ | ------- |
| list   | `GET "/"`       | `findAll(queryParam)` | `{ menu: "<menu>", mode: "view" }`   | 200     |
| create | `POST "/"`      | `create(body)`        | `{ menu: "<menu>", mode: "manage" }` | 201     |
| detail | `GET "/:id"`    | `findOne(params.id)`  | `{ menu: "<menu>", mode: "view" }`   | 200     |
| update | `PATCH "/:id"`  | `update(id, body)`    | `{ menu: "<menu>", mode: "manage" }` | 200     |
| delete | `DELETE "/:id"` | `delete(params.id)`   | `{ menu: "<menu>", mode: "manage" }` | 200     |

`<menu>` is a `MenuSlug` from `@universe/contracts`, the module's own menu. See [rbac.md](./rbac.md).

**Differs from the reference: `auth: { menu, mode }`, not permission strings.** The reference gates
each route with a seeded `<group> <action>` string (`role list`, `role edit`, ...). Our permission
model is menu-based: a menu and a mode, `view` for reads and `manage` for everything that writes
(`manage` satisfies `view`, never the other way round). There is no separate `create`, `edit` or
`delete` action, so create, update and delete share `manage`.

**Differs from the reference: collection paths are `"/"`, not `""`.** Every collection route in our
code is written `"/"` and the committed baseline records it with the trailing slash
(`/v1/roles/` in `apps/api/docs/openapi-baseline.json`). Writing `""` would change the endpoint, and
`bun run openapi:check` would fail. Item paths are `"/:id"`. The module `prefix` carries the segment
and `/v1` comes from `src/app.ts`.

Routes with a fixed path (`/export`, `/options`) are declared before any `/:id` route, so the word
is never parsed as an id (`src/modules/auth/roles.ts`).

## List

Parse the list query with `DatatableToolkit.parseFilter(query, request.url)` and hand the result
straight to the service. The repository returns `PaginationResponse<T>`, so pass it through
unchanged and declare `commonPaginatedResponse`.

```ts
.get(
  "/",
  async ({ query, request }) => {
    const queryParam = DatatableToolkit.parseFilter(query, request.url);
    const result = await RoleService.findAll(queryParam);

    return ResponseToolkit.success(result, "Role list retrieved successfully", 200);
  },
  {
    auth: { menu: "roles", mode: "view" },
    query: RoleQuerySchema,
    detail: {
      summary: "List all roles",
      description: "Retrieve a list of all roles. Requires 'view' access to the roles menu.",
    },
    response: commonPaginatedResponse(RoleSchema, {
      include: [200, 400, 401, 403, 422, 500],
    }),
  },
)
```

`RoleQuerySchema` is built in the module's own `schema.ts` from
`datatableQueryParams({ sortFields, filterFields })`, passing the repository's exported allow-lists —
`roleSortableFields` and `roleFilterableFields`. Do not redeclare page/perPage/search/sort/filter per
module: a list route that advertises no allowed sort values or filter keys is an incomplete route.
See [validation.md](./validation.md) and [repositories.md](./repositories.md).

**Differs from the reference: the list grammar is the reference's, ours yields.** The list shape
(`{ data, meta }`) and the `filter[key]=value` grammar are the reference's. Today our lists answer
`{ rows, total, page, pageSize }` and parse the ADR-0013 pill grammar with `parseFilters` from
`@universe/contracts`; ADR-0012 and ADR-0013 yield to the reference on those two points and nothing
else (server-side paging, list state in the URL and pills as the filter UI stand). Until #247 lands,
the existing list routes keep the old grammar.

Two codes are always in the `include` for a list route:

- `422` — `sort` and `sortDirection` are closed unions in the schema, so an unrecognised value is
  rejected by validation before the handler runs.
- `400` — filter keys arrive as separate flat query parameters (`filter[name]=x`) that the schema
  cannot name, so the repository's `assertFilterKeys` is what rejects an unknown one.

## Create

Returns `null` data with an explicit `201`.

```ts
.post(
  "/",
  async ({ body, set }) => {
    await RoleService.create(body);
    set.status = 201;
    return ResponseToolkit.success(null, "Role created successfully", 201);
  },
  {
    auth: { menu: "roles", mode: "manage" },
    body: CreateRoleSchema,
    detail: {
      summary: "Create a new role",
      description: "Create a new role with the provided details. Requires 'manage' access to the roles menu.",
    },
    response: commonResponse(t.Null(), {
      include: [201, 400, 401, 403, 422, 500],
    }),
  },
)
```

The `201` must appear in four places and agree: `set.status` (the toolkit only writes the body, so
without it the HTTP status stays 200), the third argument to `ResponseToolkit.success`, the
`include` array, and the route's documented status. `ResponseToolkit.created(data, message)` is an
equivalent shorthand — pick one style per module and stay with it.

No `404` on create. A duplicate is a refusal, and so a **422** with a word `code`
(`UnprocessableEntityError`), where our code answers 409 today; see
[errors-and-responses.md](./errors-and-responses.md). Its example above lists `422` because a
create usually has a duplicate to refuse; drop it if the service throws none.

## Detail

```ts
.get(
  "/:id",
  async ({ params }) => {
    const result = await RoleService.findOne(params.id);
    return ResponseToolkit.success(result, "Role detail retrieved successfully", 200);
  },
  {
    auth: { menu: "roles", mode: "view" },
    detail: { summary: "Get role detail", description: "... Requires 'view' access to the roles menu." },
    response: commonResponse(RoleSchema, {
      include: [200, 400, 401, 403, 404, 500],
    }),
  },
)
```

`404` enters the `include` from here on: every `:id` route can miss. The service throws it when the
repository returns `null` ([services-crud.md](./services-crud.md)).

## Update

Same shape as create, plus the `:id` and `404`, and status 200.

```ts
.patch(
  "/:id",
  async ({ params, body }) => {
    await RoleService.update(params.id, body);
    return ResponseToolkit.success(null, "Role updated successfully", 200);
  },
  {
    auth: { menu: "roles", mode: "manage" },
    body: UpdateRoleSchema,
    detail: { summary: "Update role", description: "... Requires 'manage' access to the roles menu." },
    response: commonResponse(t.Null(), {
      include: [200, 400, 401, 403, 404, 422, 500],
    }),
  },
)
```

`UpdateRoleSchema` is a separate schema, not a reuse of `CreateRoleSchema` — see
[validation.md](./validation.md).

## Delete

```ts
.delete(
  "/:id",
  async ({ params }) => {
    await RoleService.delete(params.id);
    return ResponseToolkit.success(null, "Role deleted successfully", 200);
  },
  {
    auth: { menu: "roles", mode: "manage" },
    detail: { summary: "Delete role", description: "... Requires 'manage' access to the roles menu." },
    response: commonResponse(t.Null(), {
      include: [200, 400, 401, 403, 404, 422, 500],
    }),
  },
)
```

Delete returns 200 with a message, not 204 — the envelope always has a body. A row that is still in
use is a refusal: the service catches the foreign-key violation with `isForeignKeyViolation` (from
`src/db`) and throws `UnprocessableEntityError` with a word `code`, where our code answers 409
(`unit_in_use`) today.

## Status codes by route

| Route  | `include`                             |
| ------ | ------------------------------------- |
| list   | `[200, 400, 401, 403, 422, 500]`      |
| create | `[201, 400, 401, 403, 422, 500]`      |
| detail | `[200, 400, 401, 403, 404, 500]`      |
| update | `[200, 400, 401, 403, 404, 422, 500]` |
| delete | `[200, 400, 401, 403, 404, 422, 500]` |

Add `422` on any route whose service throws `UnprocessableEntityError`, and drop it where the
service throws none. Drop `401` and `403` only on a route that is genuinely public. Never list a code
the route cannot produce, and never omit one it can.

**Differs from the reference: `422` is in the create, update and delete rows.** The reference adds
`422` only "when the service throws it". With a business conflict now a 422 and not a 409, a create
that can hit a unique constraint, an update that can, and a delete that can hit a foreign key all
produce it, so the table lists it by default and the line above says when to drop it.

## Sub-resource actions

Actions beyond CRUD hang off the id — `POST "/:id/reset-password"` (`src/modules/auth/users.ts`).
They keep the parent resource's menu and use `mode: "manage"`. Add them **after** the five CRUD
routes in the chain, and keep them visible in the API document
(`apps/api/docs/openapi-baseline.json`, updated with `bun run openapi:dump --write` only by a change
meant to change the contract).

**Differs from the reference: no `RoleGuard(["superuser"])` and no route map.** The reference
raises a privilege-granting action to a superuser guard and lists every route in `routes.md`. We have
no role guard (the `auth` macro is the one gate), and the route list is the committed OpenAPI
baseline, not a hand-kept map ([routes.md](./routes.md)).

## Checklist

- [ ] Five routes, in list / create / detail / update / delete order.
- [ ] Collection paths are `"/"`; item paths are `"/:id"`; fixed paths come before `/:id`.
- [ ] Every route has `auth: { menu, mode }` naming the module's menu; reads `view`, writes `manage`.
- [ ] Create returns 201 in `set.status`, the toolkit call and the `include`.
- [ ] `:id` routes list `404`; list routes list `400`.
- [ ] Every route that can refuse for a business reason lists `422`, and throws it; nothing returns
      `status(4xx, …)` or answers 409.
- [ ] Every route has `detail.summary` and `detail.description`, the latter naming the menu and mode.
- [ ] The module is mounted in `src/app.ts`, and the baseline refreshed with `bun run openapi:dump --write` differs by the new routes only.
