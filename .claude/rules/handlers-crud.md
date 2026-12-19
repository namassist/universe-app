---
paths:
  - "apps/api/**"
---

# Rule: The canonical CRUD module

A full CRUD resource is five routes in one `index.ts`, in this order, each with `auth`, schemas, a
`response`, and a `detail`.

The reference module is `src/modules/roles/` (`RolesModule`): the examples below are excerpts of
its `index.ts`. Open the file when an excerpt is not enough.

| Route  | Verb + path     | Service method        | Access (`auth`)                      | Success |
| ------ | --------------- | --------------------- | ------------------------------------ | ------- |
| list   | `GET "/"`       | `findAll(queryParam)` | `{ menu: "<menu>", mode: "view" }`   | 200     |
| create | `POST "/"`      | `create(body)`        | `{ menu: "<menu>", mode: "manage" }` | 201     |
| detail | `GET "/:id"`    | `findOne(params.id)`  | `{ menu: "<menu>", mode: "view" }`   | 200     |
| update | `PATCH "/:id"`  | `update(id, body)`    | `{ menu: "<menu>", mode: "manage" }` | 200     |
| delete | `DELETE "/:id"` | `delete(params.id)`   | `{ menu: "<menu>", mode: "manage" }` | 200     |

`<menu>` is a `MenuSlug` from `@universe/contracts`, the module's own menu. See [rbac.md](./rbac.md).

Routes are gated by `auth: { menu, mode }`, not permission strings: a menu and a mode, `view` for reads and `manage` for everything that writes (`manage` satisfies `view`, never the other way round). There is no separate `create`, `edit` or `delete` action, so create, update and delete share `manage`.

**Collection paths are `"/"`, not `""`.** The committed baseline records the trailing slash
(`/v1/roles/` in `apps/api/docs/openapi-baseline.json`). Writing `""` would change the endpoint, and
`bun run openapi:check` would fail. Item paths are `"/:id"`. The module `prefix` carries the segment
and `/v1` comes from `src/app.ts`.

Routes with a fixed path (`/export`, `/matrix`, `/options`) are declared before any `/:id` route, so the word
is never parsed as an id (`src/modules/roles/index.ts`).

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
      summary: "List roles",
      description: "A page of the role list, ... Requires 'view' access to the roles menu.",
    },
    response: commonPaginatedResponse(RoleListSchema, {
      include: [200, 400, 401, 403, 422, 500],
    }),
  },
)
```

`RoleQuerySchema` is built in the module's own `schema.ts` from
`datatableQueryParams({ sortFields, filterFields, defaultSort, filterExample })`, passing the
repository's exports — `roleSortableFields`, `roleFilterableFields`, `roleDefaultSort` and
`roleFilterExample`. Do not redeclare page/perPage/search/sort/filter per
module: a list route that advertises no allowed sort values or filter keys is an incomplete route.
See [validation.md](./validation.md) and [repositories.md](./repositories.md).

The list shape is `{ data, meta }` and the filter grammar is `filter[key]=operator.value`; ADR-0012 and ADR-0013 yield to them on those two points and nothing else (server-side paging, the operators, each list's own default order, list state in the URL and pills as the filter UI stand).

A list of scoped rows (people, their records) passes `principal` too, down the service to the repository, which applies the scope to the page and its count, as `EmployeeRepository().findAll(queryParam, principal)` does ([rbac.md](./rbac.md)).

Two codes are always in the `include` for a list route:

- `422` — `sort` and `sortDirection` are closed unions in the schema, so an unrecognised value is
  rejected by validation before the handler runs.
- `400` — filter keys arrive as separate flat query parameters (`filter[name]=contains.x`) that the
  schema cannot name, so the repository's call to `DatatableToolkit.readFilters` is what rejects an
  unknown key or an unreadable value.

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
    body: RoleCreateSchema,
    detail: {
      summary: "Create role",
      description: "A new role with its scope and what it grants per menu. ... Requires 'manage' access to the roles menu.",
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

Create may return `data` instead of `null` when the answer carries a secret that is shown only once: the integration token (`src/modules/integration/clients/index.ts`) answers the client and its `token` in `data`, and sets `cache-control: no-store`. Any other create answers `null`.

No `404` on create. A duplicate is a refusal, and so a **422** with a word `code`
(`UnprocessableEntityError`); see
[errors-and-responses.md](./errors-and-responses.md). The `422` above covers both that refusal and a
body the schema refuses (`validation_failed`).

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

`404` enters the `include` from here on: every `:id` route can miss. The service throws it when the
repository returns `null` ([services-crud.md](./services-crud.md)). So does `422`: the `:id` is a
uuid, and an id that is not one is a 422 `validation_failed` before the handler runs.

No `400`: Elysia never reads a `GET`'s body, and a detail route has no list query for the
repository to refuse.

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
    params: t.Object({ id: t.String({ format: "uuid" }) }),
    body: RoleUpdateSchema,
    detail: {
      summary: "Update role",
      description: "... Requires 'manage' access to the roles menu.",
    },
    response: commonResponse(t.Null(), {
      include: [200, 400, 401, 403, 404, 422, 500],
    }),
  },
)
```

`RoleUpdateSchema` is a separate schema, not a reuse of `RoleCreateSchema` — see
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
    params: t.Object({ id: t.String({ format: "uuid" }) }),
    detail: {
      summary: "Delete role",
      description: "... Requires 'manage' access to the roles menu.",
    },
    response: commonResponse(t.Null(), {
      include: [200, 400, 401, 403, 404, 422, 500],
    }),
  },
)
```

Delete returns 200 with a message, not 204 — the envelope always has a body.

The `400` is there although the route declares no `body`. The global error handler takes the whole
context, so Elysia reads a JSON or multipart body on every route but a `GET`, and one it cannot read
is a 400 `invalid_body` (the error handler's `PARSE`), answered before the `auth` macro runs. Create
and update answer the same 400.

A row that is still in use is a refusal: the service catches the foreign-key violation with
`isForeignKeyViolation` (from `src/db`) and throws `UnprocessableEntityError` with a word `code`.

## Status codes by route

| Route  | `include`                             |
| ------ | ------------------------------------- |
| list   | `[200, 400, 401, 403, 422, 500]`      |
| create | `[201, 400, 401, 403, 422, 500]`      |
| detail | `[200, 401, 403, 404, 422, 500]`      |
| update | `[200, 400, 401, 403, 404, 422, 500]` |
| delete | `[200, 400, 401, 403, 404, 422, 500]` |

Add `422` on any route whose service throws `UnprocessableEntityError` or whose `params`, `query` or
`body` schema can refuse a value (`validation_failed`), and drop it where neither applies. Drop `401` and `403` only on a route that is genuinely public. Never list a code
the route cannot produce, and never omit one it can.

The `422` is in the create, update and delete rows by default, because a business conflict is a 422: a create that can hit a unique constraint, an update that can, and a delete that can hit a foreign key all produce it. It is in the detail row because the `:id` is a uuid: an id that is not one is a 422 `validation_failed`.

## Sub-resource actions

Actions beyond CRUD hang off the id — `POST "/:id/reset-password"` (`src/modules/auth/users.ts`).
They keep the parent resource's menu and use `mode: "manage"`. Add them **after** the five CRUD
routes in the chain, and keep them visible in the API document
(`apps/api/docs/openapi-baseline.json`, updated with `bun run openapi:dump --write` only by a change
meant to change the contract).

There is no role guard: the `auth` macro is the one gate. The route list is the committed OpenAPI baseline, not a hand-kept map ([routes.md](./routes.md)).

## Checklist

- [ ] Five routes, in list / create / detail / update / delete order.
- [ ] Collection paths are `"/"`; item paths are `"/:id"`; fixed paths come before `/:id`.
- [ ] Every route has `auth: { menu, mode }` naming the module's menu; reads `view`, writes `manage`.
- [ ] Create returns 201 in `set.status`, the toolkit call and the `include`.
- [ ] `:id` routes list `404` and `422`; every CRUD route but detail lists `400`.
- [ ] Every route that can refuse for a business reason lists `422`, and throws it; nothing returns
      `status(4xx, …)` or answers 409.
- [ ] Every route has `detail.summary` and `detail.description`, the latter naming the menu and mode.
- [ ] The module is mounted in `src/app.ts`, and the baseline refreshed with `bun run openapi:dump --write` differs by the new routes only.
