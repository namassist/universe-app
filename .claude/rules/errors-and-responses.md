---
paths:
  - "apps/api/**"
---

# Rule: Errors and responses (`ResponseToolkit`, `@errors`, the error handler)

The app speaks **one** success envelope and **one** error vocabulary. Handlers build success
responses with `ResponseToolkit`; failures are _thrown_ and the error handler turns them into HTTP.
A file (an xlsx export) is the only success not wrapped in the envelope; how its route answers and
documents it is in [handlers.md](./handlers.md), "A file response".

**This file is the single source of how a refusal is expressed.** Every other rule file points here
instead of restating it. There is exactly one way: throw one of the six error classes. The one
exception to the refusal shape is named once, under "The mobile exception"
below; "The integration API" below is the one exception to the success shape.

- Envelope + toolkit: `ResponseToolkit`, exported via `@utils`
- Error classes: exported via `@errors`
- Mapping: one error handler, the `errorHandler` plugin (`src/plugins/error-handler.ts`), mounted on the root app in `src/app.ts`

## The envelope

`status` appears **inside the body** as well as on the HTTP response — don't omit it from a response
schema and don't assume the body is just `{ success, message, data }`.

```jsonc
// success — ResponseToolkit.success / .created
{ "status": 200, "success": true, "message": "Role list retrieved successfully", "data": { } }

// paginated — ResponseToolkit.paginated
{ "status": 200, "success": true, "message": "…",
  "data": { "data": [], "meta": { "page": 1, "limit": 10, "totalCount": 42 } } }

// error with field detail — 400 / 422
{ "status": 422, "success": false, "code": "role_exists", "message": "…",
  "errors": [{ "field": "name", "message": "…" }] }

// error without field detail — 401 / 403 / 404 / 429 / 500
{ "status": 404, "success": false, "code": "not_found", "message": "…", "data": null }
```

`meta` is exactly `{ page, limit, totalCount }` — there is no `perPage` and no `totalPages`.

**Every error carries a word `code`**, because the web branches on it (`apps/api/docs/rules.md`, rule 7): for example `role_exists`, `not_found`, `unauthenticated`, `forbidden`, `validation_failed`, `internal_error`. A `code` is a short lowercase snake_case word that names the refusal, stays stable,
and is never reused for a different refusal. Clients must keep reading an answer whose code they do
not know, so a code is not a closed enum (`src/libs/openapi-responses.ts` says the same).

**The page shape is `{ data, meta }`** above. ADR-0012 yields to it on this point; the rest of ADR-0012 (server-side paging, list state in the URL) stands. The field name for the error detail is `errors`.

## `ResponseToolkit` — data first

Static methods on a class; the **data argument comes first**, message second, status last:

```ts
ResponseToolkit.success(data, message?, status?)      // status: 200 | 201 | 202, default 200
ResponseToolkit.created(data, message?)               // sugar for success(data, message, 201)
ResponseToolkit.paginated(data, meta, message?)       // meta: { page, limit, totalCount }
```

Call sites in a handler:

```ts
return ResponseToolkit.success(result, "Role list retrieved successfully", 200);
set.status = 201;
return ResponseToolkit.success(null, "Role created successfully", 201);
```

The toolkit only builds the body. A non-200 success needs `set.status` in the handler too, or the
HTTP status stays 200 while the body says 201.

Pass `null` as `data` when there is nothing to return — the envelope still needs the key. The
toolkit builds **success** bodies only: it has no `error`, `notFound`, `conflict` or similar
method. A refusal is thrown.

## The six error classes

All exported from `@errors`. Each class carries its status, and the error handler sends that status:

| Class                      | Status | Body shape                     |
| -------------------------- | ------ | ------------------------------ |
| `BadRequestError`          | 400    | `errors: [{ field, message }]` |
| `UnauthorizedError`        | 401    | `data: null`                   |
| `ForbiddenError`           | 403    | `data: null`                   |
| `NotFoundError`            | 404    | `data: null`                   |
| `UnprocessableEntityError` | 422    | `errors: [{ field, message }]` |
| `RateLimitError`           | 429    | `data: null`                   |

Every body also carries `status`, `success: false`, the word `code` and `message`, as in the
envelope above. There is no class for 409: see the next section.

One file per class. The constructor takes the word `code` first:

```ts
new NotFoundError(code, message);
new UnauthorizedError(code, message);
new RateLimitError(code, message, retryAfterSeconds); // the wait is optional
new BadRequestError(code, message, errors); // errors required
new UnprocessableEntityError(code, message, errors); // errors required
```

`BadRequestError` and `UnprocessableEntityError` require `errors`, so pass `[{ field, message }]`
even for a single field (`src/modules/roles/service.ts`):

```ts
const message = "Nama role tidak boleh mengandung koma";
throw new UnprocessableEntityError("role_name_comma", message, [
  { field: "name", message },
]);
throw new UnauthorizedError(
  "invalid_credentials",
  "Identifier atau password salah"
);
throw new NotFoundError("role_not_found", "Role tidak ditemukan");
```

A `RateLimitError` that knows how long the caller must wait says so in seconds, and the error
handler sends it as `Retry-After`.

The status of each class, the status the error handler sends and the status in the table must agree.
If you add an error class, add its branch to the error handler in the same change.

### A business conflict is a 422

There is no 409 outside the mobile exception: a well-formed request that fails a business rule is a **422**. So a duplicate, a row still in use, and a state that does not allow the action
all throw `UnprocessableEntityError` with a word `code`. The roles create throws the same
`role_exists` from its lookup and from the unique index (`roleExists` in
`src/modules/roles/service.ts` builds it):

```ts
} catch (error) {
  // Two creates can both pass the lookup; the index refuses the second.
  if (isUniqueViolation(error, "roles_slug_unique"))
    throw roleExists(data.name);
  throw error;
}
```

`isUniqueViolation` and `isForeignKeyViolation` are exported from `src/db/index.ts`. Check the
constraint with them and never read `error.code` yourself: Drizzle wraps the driver error, so the
Postgres code sits on `.cause` (`.claude/rules/database.md`).

## What the error handler also handles

Beyond the six classes, it owns the framework paths — you never write these branches yourself:

- `code === "VALIDATION"` on the path, query or body → 422 with per-field `errors`, code `validation_failed`
- `code === "VALIDATION"` on the response → 500, code `internal_error`: the route broke its own schema, so the bug is ours
- `code === "NOT_FOUND"` → 404 (unmatched route), code `not_found`
- `code === "PARSE"` → 400 with `errors: [{ field: "body", … }]`, code `invalid_body`
- anything else → 500, code `internal_error`, logged server-side and never sent to the client; the message shows only outside production

A message is the string the code throws; the error handler has no catalogue to fall back on, so a thrown error always names its message.

## The mobile exception

**Routes under `/v1/mobile/*` (`src/modules/mobile/index.ts`) keep their `{ code, message }`
bodies and their statuses, 409 included.** Shipped phone builds read these bodies and
lag the API by weeks, so they cannot move in lockstep with the web (ADR-0016). Everything above
applies to every other route.

Every other rule file that mentions this exception points here and does not restate it.

## The integration API

**Routes under `/v1/integrations/*` (`src/modules/integration/employees/`) keep their success shape and their query.** A success is the bare body, with no envelope: the employee, or the page `{ data, page, limit, total }`, and the query is `page`, `limit`, `status` and `q`. The services that read them are not deployed with us and decode these bodies as they are, so the one-envelope rule cannot reach them. ADR-0012 says the same ("Integration API unchanged").

**Its refusals are thrown like every other route's**, with the six classes: `UnauthorizedError` (`unauthenticated`, `token_not_yet_valid`, `token_expired`), `ForbiddenError` (`forbidden`, `ip_not_allowed`), `RateLimitError` (`rate_limited`, with the wait as `Retry-After`) and `NotFoundError` (`not_found`). That only adds `status`, `success` and `data: null` to the error body; the `code`, the `message` and the HTTP status stay as the services read them. The `response` of each route keeps the bare success schema and declares the error envelope for every refusal it can answer. The admin routes (`/v1/integration-clients/*`) are not part of the exception: they take the envelope.

## Rules

- **Never hand-build the envelope.** `{ status: 200, success: true, data }` written by hand is a
  defect — use `ResponseToolkit`. The integration API's bare success body is not an envelope
  written by hand: it is the contract above.
- **Never `set.status = 4xx` and return a payload, and never return `status(4xx, …)`.** Throw
  instead. Status comes from the toolkit on success and the error handler on failure; two mechanisms
  competing ships mismatched bodies.
- **Route handlers never build error responses.** They call the service, which throws. The handler
  has no error branch — see [handlers.md](./handlers.md) and [modules.md](./modules.md).
- **Throw the domain error, not the library's.** Catch a driver or third-party failure and re-throw
  one of the six. Raw `pg` or `bcrypt` messages must not reach a client.
- **A read that finds nothing is not an error in the repository.** It returns `null`, and the
  service throws the `NotFoundError`. See [repositories.md](./repositories.md) and
  [services.md](./services.md).
- **No secrets in `message` or `errors[]`.** Password hashes, raw tokens, stack traces, SQL — none of
  it. The `errors[]` array is rendered inline by clients.
- **Don't catch and swallow.** Either re-throw a translated error or handle the failure.
- **The declared responses must match reality.** The statuses a route declares in `response` have to
  be the ones it can actually produce — 403 only if the `auth` macro runs, 404 only if a param can
  miss, 422 when the service throws `UnprocessableEntityError`. See [openapi.md](./openapi.md).
