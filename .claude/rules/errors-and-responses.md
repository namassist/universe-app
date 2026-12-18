---
paths:
  - "apps/api/**"
---

# Rule: Errors and responses (`ResponseToolkit`, `@errors`, the error handler)

The app speaks **one** success envelope and **one** error vocabulary. Handlers build success
responses with `ResponseToolkit`; failures are _thrown_ and the error handler turns them into HTTP.

**This file is the single source of how a refusal is expressed.** Every other rule file points here
instead of restating it. There is exactly one way: throw one of the six error classes. The one
exception is named once, under "The mobile exception" below.

**Not yet (lands in the refactor, #247).** None of the following exists in the code today: the six
error classes, `ResponseToolkit`, the error-handler plugin, the `@errors` and `@utils` aliases, the
envelope. Today a handler returns its data unwrapped and a refusal as `status(409, { code, message })`
(for example `src/modules/auth/roles.ts`), and `onError` in `src/app.ts` handles only validation, an
unmatched route and the 500. That code is **legacy**: new code follows this file, and the refactor
brings the old code to it. Where a name below is target only, it says so.

- Envelope + toolkit: `ResponseToolkit`, exported via `@utils` (not yet)
- Error classes: exported via `@errors` (not yet; neither alias is in `apps/api/tsconfig.json` today)
- Mapping: one error handler on the root app in `src/app.ts`, replacing today's `onError` (not yet)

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

**Differs from the reference: every error carries a word `code`.** The reference's error body has no
`code`. Ours does, because the web branches on it (`apps/api/docs/rules.md`, rule 7) and the codes
are in use today (`role_exists`, `not_found`, `unauthenticated`, `forbidden`, `validation_failed`,
`internal_error`). A `code` is a short lowercase snake_case word that names the refusal, stays stable,
and is never reused for a different refusal. Clients must keep reading an answer whose code they do
not know, so a code is not a closed enum (`src/libs/openapi-responses.ts` says the same).

**Differs from the reference: the page shape.** Today a list answers `{ rows, total, page, pageSize }`
(`pageOf` in `src/libs/page.ts`, ADR-0012). The target is the reference's `{ data, meta }` above, and
ADR-0012 yields to it on this point; the rest of ADR-0012 (server-side paging, list state in the URL)
stands. The field name for the error detail follows the reference too: `errors`, where today's
validation answer calls it `issues`.

## `ResponseToolkit` — data first

Static methods on a class; the **data argument comes first**, message second, status last:

```ts
ResponseToolkit.success(data, message?, status?)      // status: 200 | 201 | 202, default 200
ResponseToolkit.created(data, message?)               // sugar for success(data, message, 201)
ResponseToolkit.paginated(data, meta, message?)       // meta: { page, limit, totalCount }
```

Call sites in a handler (target; no module has them yet):

```ts
return ResponseToolkit.success(result, "Role list retrieved successfully", 200);
set.status = 201;
return ResponseToolkit.success(null, "Role created successfully", 201);
```

The toolkit only builds the body. A non-200 success needs `set.status` in the handler too, or the
HTTP status stays 200 while the body says 201.

Pass `null` as `data` when there is nothing to return — the envelope still needs the key. The
toolkit builds **success** bodies only: it has no `error`, `notFound`, `conflict` or similar
method (the reference has them, unused; we do not copy them). A refusal is thrown.

## The six error classes

All exported from `@errors` (not yet). The status is whatever the error handler assigns:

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

**Differs from the reference: file names.** The reference lists one file per class
(`bad-request-error.ts` ... `to-many-request-error.ts`). Ours do not exist yet; the file names are
chosen when the classes are written in #247, one file per class.

**Differs from the reference: the constructor takes the `code`.** The reference's classes take
`(message, errors?)` and their numeric `code` is the status. Ours take the word `code` first. The
signature is the target and not final until the classes exist:

```ts
new NotFoundError(code, message);
new UnauthorizedError(code, message);
new BadRequestError(code, message, errors); // errors required, as in the reference
new UnprocessableEntityError(code, message, errors); // errors required, as in the reference
```

`BadRequestError` and `UnprocessableEntityError` require `errors`, so pass `[{ field, message }]`
even for a single field:

```ts
throw new UnprocessableEntityError("role_exists", "Role already exists", [
  { field: "name", message: "Role already exists" },
]);
throw new UnauthorizedError(
  "invalid_credentials",
  "Identifier atau password salah"
);
throw new NotFoundError("role_not_found", "Role not found");
```

The status of each class, the status the error handler sends and the status in the table must agree.
If you add an error class, add its branch to the error handler in the same change.

### A business conflict is a 422

**Differs from our code today.** Our code answers a business
conflict with `status(409, …)` today (`role_exists`, `unit_in_use`, `last_roles_admin`, ...). In the
target there is no 409: a well-formed request that fails a business rule is a **422**, for the
reference's reason. So a duplicate, a row still in use, and a state that does not allow the action
all throw `UnprocessableEntityError` with a word `code`:

```ts
catch (error) {
  if (isUniqueViolation(error, "roles_slug_unique"))
    throw new UnprocessableEntityError("role_exists", `Role "${name}" already exists`, [
      { field: "name", message: `Role "${name}" already exists` },
    ]);
  throw error;
}
```

`isUniqueViolation` and `isForeignKeyViolation` are exported from `src/db/index.ts`. Check the
constraint with them and never read `error.code` yourself: Drizzle wraps the driver error, so the
Postgres code sits on `.cause` (`.claude/rules/database.md`).

## What the error handler also handles

Beyond the six classes, it owns the framework paths — you never write these branches yourself:

- `code === "VALIDATION"` → 422 with per-field `errors`, code `validation_failed` (today's `onError`
  in `src/app.ts` does this, with `issues` for `errors`)
- `code === "NOT_FOUND"` → 404 (unmatched route), code `not_found` (today's `onError` does this)
- `code === "PARSE"` → 400 with `errors: [{ field: "body", … }]` (not handled today; the reference has it)
- anything else → 500, code `internal_error`, logged server-side and never sent to the client
  (today's `onError`: `console.error("[api] unhandled", error)`, and the message shows only outside
  production)

**Differs from the reference: no `@i18n`.** The reference takes default messages from a translation
catalogue (`t("errors.notFound")`) and has a key script. We have no such layer: a message is the
string the code throws, and the error handler has no catalogue to fall back on, so a thrown error
always names its message.

## The mobile exception

**Routes under `/v1/mobile/*` (`src/modules/mobile/index.ts`) keep today's answers: `{ code, message }`
bodies, with the statuses they send today, 409 included.** Shipped phone builds read these bodies and
lag the API by weeks, so they cannot move in lockstep with the web (ADR-0016). Everything above
applies to every other route. How the thrown classes are kept off this subtree is decided in #247.

Every other rule file that mentions this exception points here and does not restate it.

## Rules

- **Never hand-build the envelope.** `{ status: 200, success: true, data }` written by hand is a
  defect — use `ResponseToolkit`.
- **Never `set.status = 4xx` and return a payload, and never return `status(4xx, …)`.** Throw
  instead. Status comes from the toolkit on success and the error handler on failure; two mechanisms
  competing ships mismatched bodies. (Today's `status(404, …)` returns are legacy.)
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

**Differs from the reference: no structured-log rule.** The reference tells you to log
`log.error({ error, userId }, "…")` before re-throwing, through a logger plugin. We have no logger
plugin (the only logging is `console.error` in `src/app.ts`), so the rule is not copied. The same
goes for the reference's exception for enumeration-leaky paths (forgot-password, resend-verification):
we have no such route, so there is no exception to name.
